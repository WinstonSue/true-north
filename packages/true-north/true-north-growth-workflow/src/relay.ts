/** Recoverable delivery of committed Growth facts through the native Workflow event log. */
import { setTimeout as delay } from 'node:timers/promises'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { GrowthCollection, GrowthDomainEvent, GrowthEventId } from '@deepseek-ai/dsh-true-north-growth/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'

/** Lifecycle-owned access to the two durable event owners. */
export interface GrowthRelayPorts {
  pending: () => Promise<GrowthDomainEvent[]>
  acknowledge: (ids: readonly GrowthEventId[]) => Promise<void>
  origin: (key: W.WorkflowCommandKey) => Promise<Pick<W.WorkflowCommandAttempt, 'id' | 'commandId' | 'planId'> | null>
  emit: (event: W.WorkflowEventInput) => Promise<W.WorkflowDomainEvent>
  report: (error: unknown) => void
}

/**
 * Map persisted collections to registered resource-picker kinds.
 * @param collection - Owning Growth collection.
 * @returns the singular registered Workflow resource kind.
 */
export function resourceKind(collection: GrowthCollection): string {
  const kinds: Record<GrowthCollection, string> = {
    goals: 'goal',
    tasks: 'task',
    todos: 'todo',
    habits: 'habit',
    repeats: 'repeat',
    times: 'time',
  }
  return kinds[collection]
}

/**
 * Retain exact event identities and expose the original todo completion fields.
 * @param event - Fact committed atomically with its Growth receipt.
 * @returns payload and explicit owning resources, including its direct parent where present.
 */
export function workflowFact(event: GrowthDomainEvent): Pick<W.WorkflowEventInput, 'payload' | 'owners'> {
  const owners: W.WorkflowResourceOwner[] = [
    {
      namespace: 'growth',
      kind: resourceKind(event.collection),
      id: brandString<W.WorkflowOwnerResourceId>(event.recordId),
    },
  ]
  const add = (kind: string, id: string) => {
    owners.push({ namespace: 'growth', kind, id: brandString<W.WorkflowOwnerResourceId>(id) })
  }
  if (typeof event.values.parentId === 'string') add(resourceKind(event.collection), event.values.parentId)
  if (typeof event.values.goalId === 'string') add('goal', event.values.goalId)
  if (Array.isArray(event.values.goalIds))
    for (const id of event.values.goalIds) if (typeof id === 'string') add('goal', id)
  const source = event.values.source
  let repeatId: string | undefined
  if (
    source !== null &&
    typeof source === 'object' &&
    !Array.isArray(source) &&
    typeof source.id === 'string' &&
    typeof source.kind === 'string'
  ) {
    add(source.kind, source.id)
    if (source.kind === 'repeat') repeatId = source.id
  }
  return {
    payload:
      event.kind === 'todoDeleted'
        ? { entityId: event.recordId }
        : {
          entityId: event.recordId,
          title: event.title,
          occurredAt: event.occurredAt,
          ...(event.collection === 'todos' ? { todoId: event.recordId } : {}),
          ...(repeatId ? { templateId: repeatId, repeatId } : {}),
        },
    owners,
  }
}

/** One instance coalesces change signals, retries unacknowledged facts and drains admitted delivery. */
export class GrowthWorkflowRelay {
  private readonly lifetime = new AbortController()
  private reported = false
  private requested = true
  private wakeup = Promise.withResolvers<void>()
  private running: Promise<void> | null = null

  constructor(
    private readonly ports: GrowthRelayPorts,
    private readonly retryDelayMs: number,
  ) {}

  /** Start recovery of facts committed before this consumer was loaded. */
  start(): void {
    if (this.running) throw new Error('Growth Workflow relay is already running.')
    this.running = this.loop().catch((error: unknown) => {
      if (!this.lifetime.signal.aborted) this.ports.report(error)
    })
  }

  /** Request a new drain without accumulating duplicate notifications. */
  notify(): void {
    this.requested = true
    this.wakeup.resolve()
  }

  /** Stop new emission, interrupt pacing and await any admitted durable emission and acknowledgement. */
  async close(): Promise<void> {
    this.lifetime.abort()
    this.notify()
    await this.running
  }

  private async loop(): Promise<void> {
    while (!this.lifetime.signal.aborted) {
      if (!this.requested) await this.wakeup.promise
      this.lifetime.signal.throwIfAborted()
      this.requested = false
      this.wakeup = Promise.withResolvers<void>()
      try {
        await this.drain()
        this.reported = false
      } catch (error) {
        this.lifetime.signal.throwIfAborted()
        this.reportFailure(error)
        await delay(this.retryDelayMs, undefined, { signal: this.lifetime.signal })
        this.requested = true
      }
    }
  }

  private reportFailure(error: unknown): void {
    if (!this.reported) this.ports.report(error)
    this.reported = true
  }

  private async drain(): Promise<void> {
    while (!this.lifetime.signal.aborted) {
      const batch = await this.ports.pending()
      if (!batch.length) return
      for (const fact of batch) {
        this.lifetime.signal.throwIfAborted()
        const origin = await this.ports.origin(brandString<W.WorkflowCommandKey>(fact.commandId))
        this.lifetime.signal.throwIfAborted()
        await this.ports.emit({
          id: brandString<W.WorkflowEventId>(`growth:${fact.id}`),
          type: brandString<W.WorkflowContributionId>(`growth.${fact.kind}`),
          ...workflowFact(fact),
          source: fact.resource,
          occurredAt: fact.occurredAt,
          ...(origin ? { causationId: origin.id } : {}),
          ...(origin?.planId ? { correlationId: origin.planId } : {}),
        })
        await this.ports.acknowledge([fact.id])
      }
    }
  }
}
