/** Instance-owned dispatch of durable registered executions, serialized with reminder management. */
import { createHash, randomUUID } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { Context } from '@deepseek-ai/cordis'
import { storedExecutionRule, executionOccurrence } from './execution-rule.ts'
import { executionTaskSchema, type ExecutionTask } from './execution-storage.ts'
import type { ScheduleExecution, ScheduleExecutor, ScheduleExecutionEntry, ScheduleInvocationId, ScheduleRequestId } from './execution-types.ts'
import type { DeliveryRetentionBounds, ScheduleId } from './types.ts'
import { MAX_TIMER_DELAY_MS, MIN_DELIVERY_INTERVAL_MS } from './runtime.ts'

interface Provider {
  executor: ScheduleExecutor
  lifetime: AbortController
  active: Set<Promise<unknown>>
}

/** Generic registered executions own no business steps, Agents, or Session destinations. */
export class ScheduleExecutions {
  private readonly providers = new Map<string, Provider>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private running: Promise<void> | undefined
  private stopped = false

  private isStopped(): boolean { return this.stopped }
  private driveRequested(): boolean { return this.requested }
  private requested = false

  constructor(
    private readonly ctx: Context,
    private readonly rows: () => readonly ExecutionTask[],
    private readonly put: (task: ExecutionTask) => Promise<void>,
    private readonly serialize: <T>(work: () => Promise<T>) => Promise<T>,
    private readonly retention: DeliveryRetentionBounds,
  ) {}

  /**
   * Register one executor; its owner must dispose it before releasing its dependencies.
   * @param kind - Unique code-owned execution name.
   * @param executor - Validation and durable admission callbacks.
   * @returns Disposer that closes admission, aborts and drains accepted callbacks.
   */
  register(kind: string, executor: ScheduleExecutor): () => Promise<void> {
    if (this.stopped || !kind || this.providers.has(kind))
      throw new RemoteError('schedule/executor-unavailable', 'Execution kind is unavailable or already registered', { kind })
    const provider: Provider = { executor, lifetime: new AbortController(), active: new Set() }
    this.providers.set(kind, provider)
    this.requestDrive()
    return async () => {
      if (this.providers.get(kind) === provider) this.providers.delete(kind)
      provider.lifetime.abort()
      await Promise.allSettled([...provider.active])
    }
  }

  private call<T>(kind: string, work: (executor: ScheduleExecutor, signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const provider = this.providers.get(kind)
    if (!provider || this.stopped) return Promise.reject(new RemoteError('schedule/executor-unavailable', 'Execution provider is unavailable', { kind }))
    const combined = signal ? AbortSignal.any([signal, provider.lifetime.signal]) : provider.lifetime.signal
    const operation = Promise.resolve().then(() => { combined.throwIfAborted(); return work(provider.executor, combined) })
    provider.active.add(operation)
    void operation.then(() => provider.active.delete(operation), () => provider.active.delete(operation))
    return operation
  }

  /**
   * Validate a selected provider's parameters before committing an armed task.
   * @param execution - Untrusted execution selection.
   * @param signal - Caller cancellation.
   * @returns Detached, normalized JSON parameters.
   */
  async resolve(execution: ScheduleExecution, signal?: AbortSignal): Promise<ScheduleExecution> {
    const payload: JsonValue = await this.call(execution.kind, (executor, abort) => executor.resolve(execution.payload, abort), signal)
    return { kind: execution.kind, payload: structuredClone(payload) }
  }

  /**
   * Derive the shared catalog presentation without changing a committed occurrence.
   * @param task - Current domain row.
   * @returns Content-free rule and registered-execution metadata.
   */
  entry(task: ExecutionTask): ScheduleExecutionEntry {
    const rule = storedExecutionRule(task)
    const lastDelivery = task.receipts.at(-1)
    return { ...rule, scheduledAt: task.scheduledAt, execution: task.execution, status: task.status,
      createdAt: task.createdAt, updatedAt: task.updatedAt,
      ...(lastDelivery ? { lastDelivery } : {}), ...(task.problem ? { problem: task.problem } : {}),
      ...(task.pending ? { pending: true, pendingInvocationId: task.pending.id,
        ...(task.pending.requestId ? { pendingRequestId: task.pending.requestId } : {}) } : {}) }
  }

  /** Recompute timers after startup, registration, or a committed management change. */
  requestDrive(): void {
    if (this.stopped) return
    this.requested = true
    if (this.timer) clearTimeout(this.timer)
    if (this.running) return
    this.running = this.serialize(async () => {
      do {
        this.requested = false
        const failed = new Set<ScheduleId>()
        for (const task of this.rows()) {
          if (this.stopped) return
          if (task.pending || task.status === 'active' && Date.parse(task.scheduledAt) <= Date.now()) {
            try { await this.dispatch(task) }
            catch (error) {
              failed.add(task.id)
              this.ctx.logger.warn(`schedule: registered execution ${task.id} was not acknowledged: ${String(error)}`)
            }
          }
        }
        const next = this.rows().filter(task => task.status === 'active' && !failed.has(task.id) && !task.problem)
          .map(task => Math.max(Date.parse(task.scheduledAt), this.admissionAt(task)))
        if (next.length && !this.stopped) {
          this.timer = setTimeout(() => { this.timer = undefined; this.requestDrive() },
            Math.max(0, Math.min(next.reduce((a, b) => Math.min(a, b), Number.POSITIVE_INFINITY) - Date.now(), MAX_TIMER_DELAY_MS)))
          this.timer.unref()
        }
      } while (this.driveRequested() && !this.isStopped())
    })
    void this.running.catch((error: unknown) => { this.ctx.logger.warn(`schedule: registered dispatch stopped: ${String(error)}`) })
      .finally(() => { this.running = undefined; if (this.requested && !this.isStopped()) this.requestDrive() })
  }

  /**
   * Run or retry one explicit invocation without advancing its regular schedule.
   * @param task - Row selected inside the management FIFO.
   * @param requestId - Client-retained retry identity.
   * @returns The committed task, or undefined while a different invocation owns its slot.
   */
  async runNow(task: ExecutionTask, requestId: ScheduleRequestId): Promise<ExecutionTask | undefined> {
    if (task.receipts.some(receipt => receipt.requestId === requestId)) return task
    if (task.pending && task.pending.requestId !== requestId) return undefined
    if (!task.pending && this.admissionAt(task) > Date.now()) return undefined
    return this.dispatch(task, requestId)
  }

  /**
   * Retry the exact already persisted occurrence without admitting a new immediate run.
   * @param task - Current task inside the management FIFO.
   * @param id - Invocation identity reviewed by the caller.
   * @returns Its acknowledged row, or undefined when another occurrence has replaced it.
   */
  async retry(task: ExecutionTask, id: ScheduleInvocationId): Promise<ExecutionTask | undefined> {
    return task.pending?.id === id ? this.dispatch(task) : undefined
  }

  private admissionAt(task: ExecutionTask): number {
    const last = task.receipts.at(-1)
    if (!last) return Number.NEGATIVE_INFINITY
    const occurrence = Date.parse(last.scheduledAt)
    const floor = Date.parse(task.scheduledAt) - occurrence >= MIN_DELIVERY_INTERVAL_MS ? occurrence : Date.parse(last.deliveredAt)
    return floor + MIN_DELIVERY_INTERVAL_MS
  }

  private async dispatch(task: ExecutionTask, requestId?: ScheduleRequestId): Promise<ExecutionTask> {
    if (!task.pending && this.admissionAt(task) > Date.now()) return task
    const occurrence = task.pending ? { occurrenceAt: task.pending.scheduledAt } : requestId ? { occurrenceAt: new Date().toISOString() }
      : executionOccurrence(this.entry(task), Date.now())
    const pending = task.pending ?? {
      id: brandString<ScheduleInvocationId>(`invocation-${requestId
        ? createHash('sha256').update(JSON.stringify([task.id, requestId])).digest('hex') : randomUUID()}`), scheduledAt: occurrence.occurrenceAt,
      source: requestId ? 'manual' as const : 'scheduled' as const,
      execution: structuredClone(task.execution), expectedScheduledAt: task.scheduledAt,
      ...(occurrence.nextScheduledAt ? { nextScheduledAt: occurrence.nextScheduledAt } : {}),
      ...(requestId ? { requestId } : {}),
    }
    const claimed = executionTaskSchema.parse({ ...task, pending })
    if (!task.pending) await this.put(claimed)
    try {
      const receipt = await this.call(pending.execution.kind, (executor, signal) => executor.execute({
        id: pending.id, taskId: task.id, scheduledAt: pending.scheduledAt, execution: pending.execution,
      }, signal))
      const deliveredAt = new Date().toISOString()
      const appended = [...task.receipts, { id: pending.id, scheduledAt: pending.scheduledAt, deliveredAt,
        reference: receipt.reference, ...(pending.requestId ? { requestId: pending.requestId } : {}) }]
      const receipts = appended.filter(row => Date.parse(row.deliveredAt) >= Date.parse(deliveredAt) - this.retention.days * 86_400_000)
        .slice(-this.retention.records)
      const { pending: _pending, problem: _problem, ...kept } = task
      const advance = pending.source === 'scheduled' && task.scheduledAt === pending.expectedScheduledAt
      const completed = executionTaskSchema.parse({ ...kept, receipts,
        earlierRecordsPruned: task.earlierRecordsPruned || receipts.length < appended.length,
        ...(advance ? { scheduledAt: pending.nextScheduledAt ?? pending.scheduledAt,
          status: pending.nextScheduledAt || task.status !== 'active' ? task.status : 'ended' } : {}),
      })
      await this.put(completed)
      return completed
    } catch (error) {
      await this.put(executionTaskSchema.parse({ ...claimed, problem: error instanceof Error ? error.message : String(error) }))
      throw error
    }
  }

  /** Stop timers, drain dispatch, then release executor callbacks. */
  async dispose(): Promise<void> {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    for (const provider of this.providers.values()) provider.lifetime.abort()
    await this.running?.catch(() => undefined)
    await Promise.allSettled([...this.providers.values()].flatMap(provider => [...provider.active]))
    this.providers.clear()
  }
}
