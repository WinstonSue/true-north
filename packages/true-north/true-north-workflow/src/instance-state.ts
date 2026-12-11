/** Shared transactional state, status rollup, and conflict-ticket helpers for workflow instances. */
import { randomUUID } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { validateExecutionGraph } from './composition-graph.ts'
import { redactWorkflowDiagnostic } from './diagnostic.ts'
import type { WorkflowRuntime } from './runtime.ts'
import type { WorkflowTransaction } from './store.ts'
import type * as T from './types.ts'

/**
 * Check whether a workflow command settled as applied or idempotent noop.
 * @param result - Command outcome to inspect.
 * @returns `true` when the command succeeded without error.
 */
export const isWorkflowCommandSuccess = (
  result: T.WorkflowCommandResult,
): result is Extract<T.WorkflowCommandResult, { status: 'applied' | 'noop' }> =>
  result.status === 'applied' || result.status === 'noop'

/**
 * Check whether a workflow plan is still in a non-terminal active state.
 * @param status - Plan status to test.
 * @returns `true` for active or paused plan states.
 */
export const isWorkflowPlanActive = (status: T.WorkflowPlanStatus): boolean =>
  ['running', 'awaiting_interaction', 'waiting_external', 'blocked_plugin', 'result_unknown'].includes(status)

/**
 * Construct a standard precondition rejection result.
 * @param reason - User-facing rejection explanation.
 * @returns rejected command result.
 */
export const rejectWorkflowCommand = (reason: string): T.WorkflowCommandResult => ({
  status: 'rejected',
  code: 'precondition',
  reason,
})

/**
 * Validate a plan's frozen graph and load every node state belonging to it.
 * @param runtime - Owning workflow runtime.
 * @param tx - Active SQLite transaction.
 * @param plan - Plan whose nodes must be loaded.
 * @returns complete list of node states for `plan`.
 */
export async function loadValidatedPlanNodes(
  runtime: WorkflowRuntime,
  tx: WorkflowTransaction,
  plan: T.WorkflowPlan,
): Promise<T.WorkflowNodeState[]> {
  if (validateExecutionGraph(plan, runtime.registry.catalog(plan.pins)).length)
    throw new RemoteError('business-workflow/history-invalid', 'The frozen workflow graph failed validation', {})
  const states = (await tx.all('node')).filter(row => row.planId === plan.id)
  if (
    states.length !== plan.graph.nodes.length ||
    plan.graph.nodes.some(node => !states.some(state => state.nodeKey === node.key))
  )
    throw new RemoteError(
      'business-workflow/history-invalid',
      'A workflow plan is missing its complete node state',
      {},
    )
  return states
}

/**
 * Resolve the frozen command node and confirmation pin paired with a workspace.
 * @param plan - Owning plan snapshot.
 * @param workspace - Workspace record being confirmed.
 * @returns paired command node and pinned workspace specification.
 */
export function commandForWorkspace(
  plan: T.WorkflowPlan,
  workspace: T.WorkflowWorkspace,
): { command: T.WorkflowDefinitionNode; confirmation: T.WorkflowWorkspaceContribution } {
  const anchor = plan.graph.nodes.find(node => node.key === workspace.nodeKey)
  const command =
    anchor?.kind === 'workspace'
      ? plan.graph.nodes.find(node => node.key === plan.graph.edges.find(edge => edge.from === anchor.key)?.to)
      : anchor
  const spec = plan.pins.workspaces[workspace.contributionId]
  if (
    !spec ||
    command?.kind !== 'command' ||
    command.contributionId !== workspace.commandId ||
    spec.producesCommand !== command.contributionId
  )
    throw new RemoteError(
      'business-workflow/history-invalid',
      'A confirmation does not match its frozen workflow action',
      {},
    )
  return { command, confirmation: spec }
}

/**
 * Recompute and persist a plan's rolled-up status from its committed node, ticket, and workspace rows.
 * @param runtime - Owning workflow runtime.
 * @param tx - Active SQLite transaction.
 * @param planId - Target plan identifier.
 */
export async function refreshWorkflowPlanStatus(
  runtime: WorkflowRuntime,
  tx: WorkflowTransaction,
  planId: T.WorkflowPlanId,
): Promise<void> {
  const plan = await tx.get('plan', planId)
  if (!plan || ['completed', 'cancelled', 'rolled_back'].includes(plan.status) || plan.rollbackStartedAt) return
  const states = await loadValidatedPlanNodes(runtime, tx, plan)
  const tickets = (await tx.all('ticket')).filter(row => row.planId === planId && row.status === 'open')
  const confirming = (await tx.all('workspace')).some(row => row.planId === planId && row.status === 'confirming')
  const status: T.WorkflowPlanStatus =
    states.some(row => row.status === 'unconfirmed') || confirming
      ? 'result_unknown'
      : states.some(row => row.status === 'conflict') || tickets.some(row => row.result.status === 'conflict')
        ? 'conflict'
        : tickets.length || states.some(row => row.status === 'failed' || row.outputIssues.length)
          ? 'partial'
          : states.some(row => row.status === 'blocked')
            ? 'blocked_plugin'
            : states.some(row => row.status === 'running')
              ? 'running'
              : states.some(
                row =>
                  row.status === 'waiting' &&
                  !plan.graph.nodes.some(node => node.key === row.nodeKey && node.kind === 'external'),
              )
                ? 'awaiting_interaction'
                : states.some(row => row.status === 'waiting')
                  ? 'waiting_external'
                  : states.every(row => row.status === 'applied')
                    ? 'completed'
                    : states.some(row => row.status === 'pending')
                      ? 'running'
                      : 'partial'
  if (plan.status !== status)
    await tx.put('plan', planId, {
      ...plan,
      status,
      revision: plan.revision + 1,
      completedAt: status === 'completed' ? new Date().toISOString() : plan.completedAt,
    })
}

/**
 * Open or bump the conflict ticket for one node and execution phase.
 * @param runtime - Owning workflow runtime.
 * @param tx - Active SQLite transaction.
 * @param plan - Owning workflow plan.
 * @param nodeKey - Graph node key where the failure or conflict occurred.
 * @param commandId - Pinned command contribution identifier.
 * @param result - Settled failure or conflict result.
 * @param attemptId - Associated command attempt identifier, if any.
 * @param phase - Whether the ticket belongs to forward command execution or compensation.
 */
export async function openWorkflowTicket(
  runtime: WorkflowRuntime,
  tx: WorkflowTransaction,
  plan: T.WorkflowPlan,
  nodeKey: string,
  commandId: T.WorkflowContributionId,
  result: T.WorkflowCommandResult,
  attemptId: T.WorkflowAttemptId | null,
  phase: 'command' | 'compensation',
): Promise<void> {
  const previous = (await tx.all('ticket')).find(
    row => row.planId === plan.id && row.nodeKey === nodeKey && row.status === 'open',
  )
  if (previous && previous.phase !== phase)
    await tx.put('ticket', previous.id, { ...previous, status: 'resolved', revision: previous.revision + 1 })
  const allowedActions: T.ConflictAction[] = ['cancelPlan']
  if (result.status === 'conflict' && result.actualRevision) allowedActions.push('retryWithRevision')
  if (phase === 'command') {
    if (!isWorkflowCommandSuccess(result) || result.resource || plan.pins.commands[commandId]?.readOnly)
      allowedActions.push('skipEdge')
    if (!isWorkflowCommandSuccess(result) && Object.values(plan.pins.workspaces).some(spec => spec.producesCommand === commandId))
      allowedActions.push('openInteraction')
    if (runtime.registry.canReadCurrent(commandId)) allowedActions.push('acceptCurrent')
  }
  const same = previous?.phase === phase ? previous : undefined
  const value: T.WorkflowConflictTicket = {
    id: same?.id ?? brandString<T.WorkflowTicketId>(randomUUID()),
    revision: (same?.revision ?? 0) + 1,
    planId: plan.id,
    nodeKey,
    commandId,
    attemptId,
    phase,
    result,
    diagnostic: redactWorkflowDiagnostic(JSON.parse(JSON.stringify(result)) as JsonValue, runtime.config),
    allowedActions,
    status: 'open',
    openedAt: null,
  }
  await tx.put('ticket', value.id, value)
}
