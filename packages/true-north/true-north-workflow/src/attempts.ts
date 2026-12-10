/** Persist exact command authority before effects and settle receipts with their event deliveries. */
import { randomUUID } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import { deepEqualJson, snapshotJsonValue } from '@deepseek-ai/dsh-util-values'
import { hashWorkflowValue, nodeCommandKey } from './identity.ts'
import { resultSchema } from './schemas.ts'
import { validateExecutionGraph } from './composition-graph.ts'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { nodeRowKey, type WorkflowDatabase, type WorkflowTransaction } from './store.ts'
import type { WorkflowRegistry } from './registry.ts'
import type * as T from './types.ts'

interface EventAdmission {
  enqueue: (tx: WorkflowTransaction, input: T.WorkflowEventInput) => Promise<T.WorkflowDomainEvent>
  schedule: () => void
}
const collision = (): T.WorkflowCommandResult => ({
  status: 'rejected',
  code: 'idempotencyCollision',
  reason: 'This command identity belongs to a different input or workflow action',
})
const success = (
  result: T.WorkflowCommandResult,
): result is Extract<T.WorkflowCommandResult, { status: 'applied' | 'noop' }> =>
  result.status === 'applied' || result.status === 'noop'

/** One workflow instance owns in-flight deduplication; SQLite remains authoritative after restart. */
export class WorkflowAttempts {
  private readonly inflight = new Map<
    T.WorkflowCommandKey,
    { signature: string; promise: Promise<T.WorkflowCommandResult> }
  >()
  constructor(
    private readonly db: WorkflowDatabase,
    private readonly registry: WorkflowRegistry,
    private readonly events: EventAdmission,
    private readonly signal: AbortSignal,
    private readonly report: (error: unknown) => void,
  ) {}

  /**
   * Run or replay an exact admitted action; providers execute outside SQLite transactions.
   * @param request - Stable scope, command identity and reviewed JSON input.
   * @param pinned - Immutable executable metadata selected by a plan.
   * @returns committed receipt, known no-write decision or an unknown outcome that retains the same key and input.
   */
  run(request: T.WorkflowCommandRequest, pinned?: T.WorkflowCommandContribution): Promise<T.WorkflowCommandResult> {
    const input = snapshotJsonValue(request.input)
    if (!input)
      return Promise.resolve({ status: 'rejected', code: 'validation', reason: 'Workflow input must be lossless JSON' })
    const exact = { ...request, input }
    const signature = hashWorkflowValue({
      commandId: request.commandId,
      input,
      planId: request.planId ?? null,
      nodeKey: request.nodeKey ?? null,
      workspaceId: request.workspaceId ?? null,
    })
    const pending = this.inflight.get(request.idempotencyKey)
    if (pending) return pending.signature === signature ? pending.promise : Promise.resolve(collision())
    const promise = this.execute(exact, pinned).finally(() => {
      this.inflight.delete(request.idempotencyKey)
    })
    this.inflight.set(request.idempotencyKey, { signature, promise })
    return promise
  }

  private async authorized(tx: WorkflowTransaction, request: T.WorkflowCommandRequest): Promise<boolean> {
    if (!request.planId && !request.nodeKey && !request.workspaceId) return true
    if (!request.planId || !request.nodeKey) return false
    const plan = await tx.get('plan', request.planId),
      state = await tx.get('node', nodeRowKey(request.planId, request.nodeKey))
    if (plan && validateExecutionGraph(plan, this.registry.catalog(plan.pins)).length)
      throw new RemoteError(
        'business-workflow/history-invalid',
        'The execution no longer matches its approved workflow intent',
        {},
      )
    const node = plan?.graph.nodes.find(row => row.key === request.nodeKey)
    if (!plan || !state || node?.kind !== 'command' || ['cancelled', 'rolled_back'].includes(plan.status)) return false
    if (request.workspaceId) {
      const workspace = await tx.get('workspace', request.workspaceId)
      if (
        !workspace ||
        workspace.status !== 'confirming' ||
        workspace.planId !== plan.id ||
        workspace.commandId !== node.contributionId ||
        workspace.commandId !== request.commandId ||
        workspace.adoptKey !== request.idempotencyKey ||
        !deepEqualJson(workspace.submittedInput, request.input) ||
        plan.rollbackStartedAt
      )
        return false
      const spec = plan.pins.workspaces[workspace.contributionId]
      return (
        spec?.producesCommand === request.commandId &&
        (workspace.nodeKey === node.key ||
          plan.graph.edges.some(edge => edge.from === workspace.nodeKey && edge.to === node.key))
      )
    }
    if (plan.rollbackStartedAt)
      return (
        state.status === 'compensating' &&
        plan.pins.commands[node.contributionId]?.compensate === request.commandId &&
        request.idempotencyKey === nodeCommandKey(plan.id, node.key, true) &&
        deepEqualJson(state.compensationInput, request.input)
      )
    return (
      ['running', 'blocked', 'unconfirmed'].includes(state.status) &&
      node.contributionId === request.commandId &&
      request.idempotencyKey === nodeCommandKey(plan.id, node.key) &&
      deepEqualJson(state.input, request.input)
    )
  }

  private async execute(
    request: T.WorkflowCommandRequest,
    pinned?: T.WorkflowCommandContribution,
  ): Promise<T.WorkflowCommandResult> {
    const inputHash = hashWorkflowValue(request.input)
    const spec = pinned ?? this.registry.snapshot().commands[request.commandId]
    const admission = await this.db.transaction(async (tx) => {
      const existing = await tx.get('attempt', request.idempotencyKey)
      if (existing) {
        if (
          existing.commandId !== request.commandId ||
          existing.planId !== (request.planId ?? null) ||
          existing.nodeKey !== (request.nodeKey ?? null) ||
          existing.workspaceId !== (request.workspaceId ?? null)
        )
          return { result: collision() }
        if (existing.status === 'running' || (existing.result && success(existing.result))) {
          if (existing.inputHash !== inputHash) return { result: collision() }
          if (existing.result && success(existing.result))
            return {
              result: {
                ...existing.result,
                status: 'noop',
                reason: 'idempotentReplay',
              } satisfies T.WorkflowCommandResult,
            }
        }
      }
      if (!(await this.authorized(tx, request)))
        return {
          result: {
            status: 'rejected',
            code: 'policy',
            reason: 'The command is not authorized by this workflow action',
          } satisfies T.WorkflowCommandResult,
        }
      const effective = existing?.status === 'running' ? existing.spec : spec
      if (effective) {
        const issues = this.registry.validate(effective.inputSchema, request.input)
        if (issues.length)
          return {
            result:
              existing?.status === 'running'
                ? ({ status: 'unconfirmed', reason: 'invalid-result' } satisfies T.WorkflowCommandResult)
                : ({
                  status: 'rejected',
                  code: 'validation',
                  reason: issues.join('\n'),
                } satisfies T.WorkflowCommandResult),
          }
      }
      const attempt: T.WorkflowCommandAttempt = {
        id: existing?.id ?? brandString<T.WorkflowAttemptId>(randomUUID()),
        commandId: request.commandId,
        idempotencyKey: request.idempotencyKey,
        inputHash,
        input: request.input,
        status: 'running',
        result: null,
        planId: request.planId ?? null,
        nodeKey: request.nodeKey ?? null,
        workspaceId: request.workspaceId ?? null,
        createdAt: existing?.createdAt ?? new Date().toISOString(),
        spec: effective ?? null,
      }
      await tx.put('attempt', request.idempotencyKey, attempt)
      return { attempt, wasUncertain: existing?.status === 'running' }
    })
    if ('result' in admission) return admission.result
    const attempt = admission.attempt
    const raw = await this.registry.invoke(
      request.commandId,
      attempt.input,
      {
        attemptId: attempt.id,
        occurredAt: attempt.createdAt,
        idempotencyKey: attempt.idempotencyKey,
        signal: this.signal,
        ...(request.planId ? { planId: request.planId } : {}),
        ...(request.nodeKey ? { nodeKey: request.nodeKey } : {}),
        ...(request.workspaceId ? { workspaceId: request.workspaceId } : {}),
      },
      attempt.spec ?? undefined,
    )
    const decoded = resultSchema.safeParse(raw)
    if (!decoded.success) return { status: 'unconfirmed', reason: 'invalid-result' }
    const result = decoded.data as T.WorkflowCommandResult
    if (result.status === 'unconfirmed') return result
    if (
      admission.wasUncertain &&
      (result.status === 'unavailable' || (result.status === 'rejected' && result.code === 'idempotencyCollision'))
    )
      return { status: 'unconfirmed', reason: 'execution' }
    try {
      await this.db.transaction(async (tx) => {
        await tx.put('attempt', attempt.idempotencyKey, { ...attempt, status: 'completed', result })
        if (success(result))
          for (const [index, event] of (result.events ?? []).entries())
            await this.events.enqueue(tx, {
              id: brandString<T.WorkflowEventId>(`${attempt.id}:${index}`),
              type: this.registry.key(request.commandId.slice(0, request.commandId.indexOf('.')), event.localId),
              payload: event.payload ?? {},
              ...(event.source ? { source: event.source } : {}),
              owners: event.owners ?? [],
              occurredAt: attempt.createdAt,
              causationId: attempt.id,
              ...(attempt.planId ? { correlationId: attempt.planId } : {}),
            })
      })
    } catch (error) {
      this.report(error)
      return { status: 'unconfirmed', reason: 'persistence' }
    }
    if (success(result) && result.events?.length) this.events.schedule()
    return result
  }
}
