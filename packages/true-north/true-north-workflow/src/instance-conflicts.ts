/** Explicit user conflict resolution actions for paused workflow instances. */
import { randomUUID } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import { assertNever, type JsonValue } from '@deepseek-ai/dsh-util-values'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { nodeCommandKey, workspaceCommandKey } from './identity.ts'
import {
  isWorkflowCommandSuccess,
  loadValidatedPlanNodes,
  refreshWorkflowPlanStatus,
  rejectWorkflowCommand,
} from './instance-state.ts'
import type { WorkflowRuntime } from './runtime.ts'
import { nodeRowKey } from './store.ts'
import type * as T from './types.ts'

/** Continuation hooks back into the owning {@link WorkflowInstances} coordinator. */
export interface ConflictResolutionHooks {
  drive: (planId: T.WorkflowPlanId) => Promise<void>
  recordCommand: (planId: T.WorkflowPlanId, nodeKey: string, result: T.WorkflowCommandResult) => Promise<void>
  rollback: (planId: T.WorkflowPlanId, confirmed: boolean) => Promise<T.WorkflowCommandResult>
}

function normalizeRetryRevision(pinnedSchema: unknown, expectedRevision: string): string | number {
  const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
  const isNumericSchema = (schemaNode: unknown): boolean =>
    isRecord(schemaNode) && (schemaNode.type === 'number' || schemaNode.type === 'integer')
  const properties = isRecord(pinnedSchema) ? pinnedSchema.properties : undefined
  const revProp = isRecord(properties) ? properties.expectedRevision : undefined
  const anyOf = isRecord(revProp) ? revProp.anyOf : undefined
  const expectsNumber = isNumericSchema(revProp) || (Array.isArray(anyOf) && anyOf.some(isNumericSchema))
  return expectsNumber && /^\d+$/.test(expectedRevision) ? Number(expectedRevision) : expectedRevision
}

/**
 * Apply one explicitly chosen conflict-ticket decision without abandoning unconfirmed effects.
 * @param runtime - Owning workflow runtime.
 * @param input - Ticket identity, expected revision, chosen action, and optional reviewed revision.
 * @param hooks - Callbacks to resume driving, record retried command results, or resume rollback.
 * @returns command outcome of the applied decision.
 */
export async function resolveWorkflowTicket(
  runtime: WorkflowRuntime,
  input: {
    ticketId: T.WorkflowTicketId
    revision: number
    action: T.ConflictAction
    expectedRevision?: string
  },
  hooks: ConflictResolutionHooks,
): Promise<T.WorkflowCommandResult> {
  const prepared = await runtime.db.transaction(async (tx) => {
    const ticket = await tx.get('ticket', input.ticketId)
    if (!ticket || ticket.status !== 'open') return { result: rejectWorkflowCommand('This conflict is no longer open') }
    if (ticket.revision !== input.revision)
      return {
        result: {
          status: 'conflict',
          expectedRevision: String(input.revision),
          actualRevision: String(ticket.revision),
          reason: 'The conflict evidence changed',
        } satisfies T.WorkflowCommandResult,
      }
    if (!ticket.allowedActions.includes(input.action))
      return { result: rejectWorkflowCommand('This decision is not supported by the selected action') }
    const plan = await tx.get('plan', ticket.planId),
      state = await tx.get('node', nodeRowKey(ticket.planId, ticket.nodeKey))
    if (!plan || !state)
      throw new RemoteError('business-workflow/history-invalid', 'The conflict lost its owning workflow state', {})
    return { ticket, plan, state }
  })
  if ('result' in prepared) return prepared.result
  const { ticket, plan, state } = prepared
  let current: { resource: T.ResourceRef; output: JsonValue } | null = null
  if (input.action === 'acceptCurrent') {
    const uri =
      ticket.result.status === 'conflict' || isWorkflowCommandSuccess(ticket.result)
        ? ticket.result.resource?.uri
        : undefined
    if (!uri) return rejectWorkflowCommand('This conflict has no current resource to inspect')
    current = await runtime.registry.readCurrent(ticket.commandId, uri)
    if (!current) return rejectWorkflowCommand('The current resource is unavailable')
    const reviewed =
      input.expectedRevision ??
      (ticket.result.status === 'conflict'
        ? ticket.result.actualRevision
        : isWorkflowCommandSuccess(ticket.result)
          ? ticket.result.resource?.revision
          : undefined)
    if (!reviewed) return rejectWorkflowCommand('An explicitly reviewed resource revision is required')
    if (current.resource.uri !== uri || current.resource.revision !== reviewed)
      return {
        status: 'conflict',
        reason: 'The current resource changed after review',
        expectedRevision: reviewed,
        actualRevision: current.resource.revision,
        resource: current.resource,
        current: current.output,
      }
    const schema = plan.pins.commands[ticket.commandId]?.outputSchema
    if (schema && runtime.registry.validate(schema, current.output).length)
      return rejectWorkflowCommand('The current resource does not satisfy the downstream output schema')
  }
  const selected = await runtime.db.transaction(async (tx) => {
    const latest = await tx.get('ticket', ticket.id),
      latestPlan = await tx.get('plan', plan.id)
    const latestState = await tx.get('node', nodeRowKey(plan.id, state.nodeKey))
    if (!latest || !latestPlan || !latestState || latest.status !== 'open' || latest.revision !== input.revision)
      return { result: rejectWorkflowCommand('The conflict changed before its decision was applied') }
    const states = await loadValidatedPlanNodes(runtime, tx, latestPlan)
    if (
      states.some(row => ['running', 'unconfirmed', 'compensating'].includes(row.status)) ||
      (await tx.all('workspace')).some(row => row.planId === plan.id && row.status === 'confirming')
    )
      return { result: rejectWorkflowCommand('Settle admitted command outcomes before changing this workflow') }
    await tx.put('ticket', ticket.id, { ...latest, status: 'resolved', revision: latest.revision + 1 })
    switch (input.action) {
      case 'cancelPlan': {
        for (const workspace of (await tx.all('workspace')).filter(
          row => row.planId === plan.id && ['pending', 'open'].includes(row.status),
        ))
          await tx.put('workspace', workspace.id, {
            ...workspace,
            status: 'dismissed',
            revision: workspace.revision + 1,
          })
        for (const other of (await tx.all('ticket')).filter(row => row.planId === plan.id && row.status === 'open'))
          await tx.put('ticket', other.id, { ...other, status: 'resolved', revision: other.revision + 1 })
        await tx.put('plan', plan.id, { ...latestPlan, status: 'cancelled', revision: latestPlan.revision + 1 })
        return {
          result: {
            status: 'applied',
            output: { planId: plan.id, status: 'cancelled' },
          } satisfies T.WorkflowCommandResult,
        }
      }
      case 'skipEdge': {
        const skipped = new Set([state.nodeKey])
        for (;;) {
          const size = skipped.size
          for (const edge of plan.graph.edges) if (skipped.has(edge.from)) skipped.add(edge.to)
          if (skipped.size === size) break
        }
        for (const node of states)
          if (skipped.has(node.nodeKey))
            await tx.put('node', nodeRowKey(plan.id, node.nodeKey), {
              ...node,
              status: node.status === 'applied' ? 'applied' : 'skipped',
              outputIssues: [],
            })
        for (const workspace of (await tx.all('workspace')).filter(
          row => row.planId === plan.id && skipped.has(row.nodeKey) && ['pending', 'open'].includes(row.status),
        ))
          await tx.put('workspace', workspace.id, {
            ...workspace,
            status: 'dismissed',
            revision: workspace.revision + 1,
          })
        for (const other of (await tx.all('ticket')).filter(
          row => row.planId === plan.id && skipped.has(row.nodeKey) && row.status === 'open',
        ))
          await tx.put('ticket', other.id, { ...other, status: 'resolved', revision: other.revision + 1 })
        await tx.put('plan', plan.id, { ...latestPlan, status: 'running', revision: latestPlan.revision + 1 })
        await refreshWorkflowPlanStatus(runtime, tx, plan.id)
        return { drive: true as const }
      }
      case 'acceptCurrent': {
        if (!current) return { result: rejectWorkflowCommand('The current resource was not verified') }
        await tx.put('node', nodeRowKey(plan.id, state.nodeKey), {
          ...latestState,
          status: 'applied',
          resource: current.resource,
          output: current.output,
          outputIssues: [],
        })
        await tx.put('plan', plan.id, { ...latestPlan, status: 'running', revision: latestPlan.revision + 1 })
        await refreshWorkflowPlanStatus(runtime, tx, plan.id)
        return { drive: true as const }
      }
      case 'openInteraction': {
        const [contributionId, spec] =
          Object.entries(plan.pins.workspaces).find(([_id, value]) => value.producesCommand === ticket.commandId) ?? []
        if (!contributionId || !spec)
          return { result: rejectWorkflowCommand('No confirmation editor is registered for this command') }
        const existing = (await tx.all('workspace')).find(
          row => row.planId === plan.id && row.nodeKey === state.nodeKey,
        )
        const workspaceId = existing?.id ?? brandString<T.WorkflowWorkspaceId>(randomUUID())
        const value: T.WorkflowWorkspace = {
          id: workspaceId,
          planId: plan.id,
          nodeKey: state.nodeKey,
          contributionId: contributionId as T.WorkflowContributionId,
          commandId: ticket.commandId,
          revision: (existing?.revision ?? 0) + 1,
          state: latestState.input ?? {},
          status: 'open',
          adoptKey: workspaceCommandKey(workspaceId, ticket.commandId),
          submittedInput: null,
          attemptId: null,
          openedAt: new Date().toISOString(),
          adoptedAt: null,
          lastResult: ticket.result,
        }
        await tx.put('workspace', workspaceId, value)
        await tx.put('node', nodeRowKey(plan.id, state.nodeKey), {
          ...latestState,
          status: 'waiting',
          outputIssues: [],
        })
        await tx.put('plan', plan.id, {
          ...latestPlan,
          status: 'awaiting_interaction',
          revision: latestPlan.revision + 1,
        })
        await refreshWorkflowPlanStatus(runtime, tx, plan.id)
        return { result: { status: 'applied', output: { workspaceId } } satisfies T.WorkflowCommandResult }
      }
      case 'retryWithRevision': {
        const expectedRevision =
          input.expectedRevision ?? (ticket.result.status === 'conflict' ? ticket.result.actualRevision : undefined)
        if (!expectedRevision)
          return { result: rejectWorkflowCommand('An explicitly reviewed resource revision is required') }
        const normalizedRevision = normalizeRetryRevision(
          plan.pins.commands[ticket.commandId]?.inputSchema,
          expectedRevision,
        )
        const fields = {
          ...(ticket.phase === 'compensation' ? latestState.compensationInput : latestState.input),
          expectedRevision: normalizedRevision,
        }
        await tx.put('node', nodeRowKey(plan.id, state.nodeKey), {
          ...latestState,
          ...(ticket.phase === 'compensation'
            ? { compensationInput: fields, status: 'compensating' as const }
            : { input: fields, status: 'running' as const }),
        })
        await tx.put('plan', plan.id, {
          ...latestPlan,
          status: ticket.phase === 'compensation' ? 'rolling_back' : 'running',
          revision: latestPlan.revision + 1,
        })
        return { retry: fields }
      }
      default:
        return assertNever(input.action)
    }
  })
  if ('result' in selected) return selected.result
  if ('retry' in selected) {
    if (ticket.phase === 'compensation') return hooks.rollback(plan.id, true)
    const result = await runtime.attempts.run(
      {
        commandId: ticket.commandId,
        input: selected.retry,
        planId: plan.id,
        nodeKey: state.nodeKey,
        idempotencyKey: nodeCommandKey(plan.id, state.nodeKey),
      },
      plan.pins.commands[ticket.commandId],
    )
    await hooks.recordCommand(plan.id, state.nodeKey, result)
    if (isWorkflowCommandSuccess(result)) await hooks.drive(plan.id)
    return result
  }
  await hooks.drive(plan.id)
  return { status: 'applied', output: { planId: plan.id } }
}
