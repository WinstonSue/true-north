/** Durable Inventory facts retain their identity and Workflow ancestry through delivery retries. */
import { setTimeout as delay } from 'node:timers/promises'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { InventoryDomainEvent, InventoryEventId } from '@deepseek-ai/dsh-true-north-inventory/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'

/** Explicit pacing and bounded reads for a continuing delivery worker. */
export interface RelayConfig {
  /** Maximum pending facts considered per ordered batch. */
  eventBatchSize: number
  /** Delay after a failed durable delivery, in milliseconds. */
  retryDelayMs: number
}
/** Domain storage and Workflow retain authoritative retry and origin state. */
export interface RelayPorts {
  pending: (limit: number) => Promise<InventoryDomainEvent[]>
  acknowledge: (id: InventoryEventId) => Promise<boolean>
  origin: (key: W.WorkflowCommandKey) => Promise<Pick<W.WorkflowCommandAttempt, 'id' | 'commandId' | 'planId'> | null>
  emit: (event: W.WorkflowEventInput) => Promise<W.WorkflowDomainEvent>
  report: (error: unknown) => void
}

/** Coalesce committed-change wakeups and drain admitted delivery before provider removal. */
export class InventoryWorkflowRelay {
  private readonly lifetime = new AbortController()
  private requested = true
  private wakeup = Promise.withResolvers<void>()
  private running: Promise<void> | null = null
  /** @param ports - Owning stores and visible failure reporting. @param config - Validated batch and retry pacing. */
  constructor(
    private readonly ports: RelayPorts,
    private readonly config: RelayConfig,
  ) {}
  /** Start recovery of facts already committed before this provider mounted. */
  start(): void {
    if (this.running) throw new Error('Inventory event delivery is already running')
    this.running = this.loop().catch((error: unknown) => {
      this.ports.report(error)
    })
  }
  /** Request another authoritative pending-fact read without accumulating a second event queue. */
  notify(): void {
    this.requested = true
    this.wakeup.resolve()
  }
  /** Stop admission, interrupt retry pacing and await current durable delivery and acknowledgement. */
  async close(): Promise<void> {
    this.lifetime.abort()
    this.notify()
    await this.running
  }
  private stopping(): boolean {
    return this.lifetime.signal.aborted
  }
  private needsDelivery(): boolean {
    return this.requested
  }
  private async loop(): Promise<void> {
    let reported = false
    while (!this.stopping()) {
      if (!this.needsDelivery()) await this.wakeup.promise
      if (this.stopping()) return
      this.requested = false
      this.wakeup = Promise.withResolvers<void>()
      try {
        await this.drain()
        reported = false
      } catch (error) {
        if (this.stopping()) return
        if (!reported) this.ports.report(error)
        reported = true
        try {
          await delay(this.config.retryDelayMs, undefined, { signal: this.lifetime.signal })
        } catch (failure) {
          if (!this.stopping()) throw failure
        }
        this.requested = true
      }
    }
  }
  private async drain(): Promise<void> {
    while (!this.stopping()) {
      const batch = await this.ports.pending(this.config.eventBatchSize)
      if (!batch.length) return
      for (const event of batch) {
        if (this.stopping()) return
        const origin = await this.ports.origin(brandString<W.WorkflowCommandKey>(event.commandId))
        if (this.stopping()) return
        await this.ports.emit({
          id: brandString<W.WorkflowEventId>(`inventory:${event.id}`),
          type: brandString<W.WorkflowContributionId>(`inventory.${event.localId}`),
          payload: event.quantity === null ? { title: event.title } : { title: event.title, quantity: event.quantity },
          source: { uri: event.source.uri, revision: String(event.source.revision) },
          occurredAt: event.occurredAt,
          owners: [{ namespace: 'inventory', kind: 'item', id: brandString<W.WorkflowOwnerResourceId>(event.itemId) }],
          ...(origin ? { causationId: origin.id } : {}),
          ...(origin?.planId ? { correlationId: origin.planId } : {}),
        })
        await this.ports.acknowledge(event.id)
      }
    }
  }
}
