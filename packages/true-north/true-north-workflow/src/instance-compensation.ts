/** Rollback preview, reverse-topological compensation, and source detachment for workflow plans. */
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { topologicalNodeKeys } from './graph.ts'
import { nodeCommandKey } from './identity.ts'
import {
  isWorkflowCommandSuccess,
  loadValidatedPlanNodes,
  openWorkflowTicket,
  rejectWorkflowCommand,
} from './instance-state.ts'
import type { WorkflowRuntime } from './runtime.ts'
import { nodeRowKey } from './store.ts'
import type * as T from './types.ts'

/**
 * List executions affected by undoing a business resource.
 * @param runtime - Owning workflow runtime.
 * @param owner - Resource whose source action is being undone.
 * @returns frozen plan revisions requiring explicit compensation or detachment.
 */
export async function previewWorkflowRollback(
  runtime: WorkflowRuntime,
  owner: T.WorkflowResourceOwner,
): Promise<{
  needsConfirm: boolean
  plans: { id: T.WorkflowPlanId; revision: number; status: T.WorkflowPlanStatus; appliedCommands: number }[]
}> {
  return runtime.db.transaction(async (tx) => {
    const associations = (await tx.all('association')).filter(row => deepEqualJson(row.owner, owner))
    const plans = (await tx.all('plan')).filter((row) => {
      const origin = row.origin
      return (
        origin.kind === 'event' &&
        associations.some(association => association.id === origin.associationId) &&
        !row.sourceDetachedAt &&
        !['rolled_back', 'cancelled'].includes(row.status)
      )
    })
    const states = await tx.all('node')
    return {
      needsConfirm: plans.length > 0,
      plans: plans.map(row => ({
        id: row.id,
        revision: row.revision,
        status: row.status,
        appliedCommands: states.filter(
          state => state.planId === row.id && state.status === 'applied' && state.resource,
        ).length,
      })),
    }
  })
}

/**
 * Compensate committed writes in reverse topological order after explicit user confirmation.
 * @param runtime - Owning workflow runtime.
 * @param planId - Reviewed execution identifier.
 * @param confirmed - Explicit user compensation decision.
 * @param revision - Required on initial user admission; recovery resumes an already admitted rollback.
 * @returns reverse-topological, idempotent compensation outcome or a visible conflict.
 */
export async function rollbackWorkflowPlan(
  runtime: WorkflowRuntime,
  planId: T.WorkflowPlanId,
  confirmed: boolean,
  revision?: number,
): Promise<T.WorkflowCommandResult> {
  if (!confirmed) return { status: 'rejected', code: 'policy', reason: 'Rollback requires explicit confirmation' }
  const start = await runtime.db.transaction(async (tx) => {
    const plan = await tx.get('plan', planId)
    if (!plan) return { result: { status: 'notFound' } satisfies T.WorkflowCommandResult }
    if (plan.status === 'rolled_back')
      return { result: { status: 'noop', reason: 'alreadyApplied' } satisfies T.WorkflowCommandResult }
    const openTickets = (await tx.all('ticket')).filter(row => row.planId === planId && row.status === 'open')
    if (openTickets.some(row => row.phase === 'compensation'))
      return { result: rejectWorkflowCommand('Resolve the compensation conflict before resuming rollback') }
    const states = await loadValidatedPlanNodes(runtime, tx, plan)
    if (
      states.some(
        state =>
          state.status === 'applied' &&
          !state.resource &&
          plan.graph.nodes.some(
            node =>
              node.key === state.nodeKey &&
              node.kind === 'command' &&
              !plan.pins.commands[node.contributionId]?.readOnly,
          ),
      )
    )
      return { result: rejectWorkflowCommand('A committed write has no verified resource to compensate') }
    if (!plan.rollbackStartedAt || plan.status === 'cancelled') {
      if (plan.revision !== revision)
        return {
          result: {
            status: 'conflict',
            expectedRevision: String(revision),
            actualRevision: String(plan.revision),
            reason: 'The rollback preview changed',
          } satisfies T.WorkflowCommandResult,
        }
      if (
        (await loadValidatedPlanNodes(runtime, tx, plan)).some(
          row =>
            ['running', 'unconfirmed'].includes(row.status) ||
            ((row.status === 'waiting' || (row.status === 'blocked' && row.externalReference !== undefined)) &&
              plan.graph.nodes.some(node => node.key === row.nodeKey && node.kind === 'external')),
        ) ||
        (await tx.all('workspace')).some(row => row.planId === planId && row.status === 'confirming')
      )
        return { result: rejectWorkflowCommand('Settle admitted outcomes before compensation') }
      for (const ticket of openTickets)
        await tx.put('ticket', ticket.id, { ...ticket, status: 'resolved', revision: ticket.revision + 1 })
      if (plan.rollbackStartedAt)
        for (const state of states) {
          if (state.status === 'conflict' && state.compensationInput)
            await tx.put('node', nodeRowKey(planId, state.nodeKey), { ...state, status: 'compensating' })
        }
    }
    const value: T.WorkflowPlan = {
      ...plan,
      status: 'rolling_back',
      revision: plan.revision + 1,
      rollbackStartedAt: plan.rollbackStartedAt ?? new Date().toISOString(),
    }
    await tx.put('plan', planId, value)
    return { plan: value }
  })
  if ('result' in start) return start.result
  const plan = start.plan
  for (const key of topologicalNodeKeys(plan.graph).reverse()) {
    if (runtime.lifetime.signal.aborted) return { status: 'unconfirmed', reason: 'execution' }
    const action = await runtime.db.transaction(async (tx) => {
      const state = await tx.get('node', nodeRowKey(planId, key)),
        node = plan.graph.nodes.find(row => row.key === key)
      if (
        !state ||
        node?.kind !== 'command' ||
        !state.resource ||
        !['applied', 'compensating'].includes(state.status)
      )
        return null
      const command = plan.pins.commands[node.contributionId]
      if (command?.readOnly) return null
      if (!command?.compensate)
        throw new RemoteError('business-workflow/history-invalid', 'A frozen write has no compensation command', {})
      const input = state.compensationInput ?? { uri: state.resource.uri, expectedRevision: state.resource.revision }
      await tx.put('node', nodeRowKey(planId, key), { ...state, status: 'compensating', compensationInput: input })
      return { commandId: command.compensate, input }
    })
    if (!action) continue
    const result = await runtime.attempts.run(
      {
        commandId: action.commandId,
        input: action.input,
        idempotencyKey: nodeCommandKey(planId, key, true),
        planId,
        nodeKey: key,
      },
      plan.pins.commands[action.commandId],
    )
    await runtime.db.transaction(async (tx) => {
      const state = await tx.get('node', nodeRowKey(planId, key)),
        current = await tx.get('plan', planId)
      if (!state || !current)
        throw new RemoteError('business-workflow/history-invalid', 'Compensation lost its owning node', {})
      if (isWorkflowCommandSuccess(result))
        await tx.put('node', nodeRowKey(planId, key), { ...state, status: 'compensated', lastResult: result })
      else {
        await tx.put('node', nodeRowKey(planId, key), {
          ...state,
          status: result.status === 'unconfirmed' || result.status === 'unavailable' ? 'compensating' : 'conflict',
          lastResult: result,
        })
        await tx.put('plan', planId, {
          ...current,
          status:
            result.status === 'unconfirmed'
              ? 'result_unknown'
              : result.status === 'unavailable'
                ? 'blocked_plugin'
                : 'conflict',
          revision: current.revision + 1,
        })
        if (result.status !== 'unconfirmed' && result.status !== 'unavailable') {
          const attempt = await tx.get('attempt', nodeCommandKey(planId, key, true))
          await openWorkflowTicket(runtime, tx, current, key, action.commandId, result, attempt?.id ?? null, 'compensation')
        }
      }
    })
    if (!isWorkflowCommandSuccess(result)) return result
  }
  await runtime.db.transaction(async (tx) => {
    const current = await tx.get('plan', planId)
    if (!current) return
    const pending = (await loadValidatedPlanNodes(runtime, tx, current)).some(
      state =>
        state.resource &&
        ['applied', 'compensating', 'conflict'].includes(state.status) &&
        current.graph.nodes.some(
          node =>
            node.key === state.nodeKey &&
            node.kind === 'command' &&
            !current.pins.commands[node.contributionId]?.readOnly,
        ),
    )
    if (pending)
      throw new RemoteError(
        'business-workflow/history-invalid',
        'Compensation cannot finish while a committed write remains unsettled',
        {},
      )
    for (const workspace of (await tx.all('workspace')).filter(
      row => row.planId === planId && ['pending', 'open'].includes(row.status),
    ))
      await tx.put('workspace', workspace.id, { ...workspace, status: 'dismissed', revision: workspace.revision + 1 })
    await tx.put('plan', planId, {
      ...current,
      status: 'rolled_back',
      rollbackCompletedAt: new Date().toISOString(),
      revision: current.revision + 1,
    })
  })
  return { status: 'applied', output: { planId, status: 'rolled_back' } }
}

/**
 * Detach a reviewed execution from its source resource without running compensation.
 * @param runtime - Owning workflow runtime.
 * @param planId - Reviewed execution identifier.
 * @param revision - Exact plan revision selected by the user.
 * @returns detachment outcome; already detached plans accept earlier reviewed revisions.
 */
export async function detachWorkflowPlan(
  runtime: WorkflowRuntime,
  planId: T.WorkflowPlanId,
  revision: number,
): Promise<T.WorkflowCommandResult> {
  return runtime.db.transaction(async (tx) => {
    const plan = await tx.get('plan', planId)
    if (!plan) return { status: 'notFound' }
    if (plan.origin.kind === 'schedule' || plan.origin.kind === 'automation')
      return { status: 'rejected', code: 'policy', reason: 'This run has no associated business source to detach' }
    if (plan.sourceDetachedAt && revision <= plan.revision) return { status: 'noop', reason: 'alreadyApplied' }
    if (plan.revision !== revision)
      return {
        status: 'conflict',
        expectedRevision: String(revision),
        actualRevision: String(plan.revision),
        reason: 'The workflow changed before detachment',
      }
    await tx.put('plan', planId, { ...plan, sourceDetachedAt: new Date().toISOString(), revision: plan.revision + 1 })
    return { status: 'applied', output: { planId, status: 'detached' } }
  })
}
