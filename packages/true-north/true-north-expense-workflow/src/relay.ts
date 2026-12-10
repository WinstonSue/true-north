/** Lifecycle-owned delivery of ledger facts with exact identities and Workflow ancestry. */
import { setTimeout as delay } from 'node:timers/promises'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ExpenseDomainEvent, ExpenseEventId } from '@deepseek-ai/dsh-true-north-expense/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'

/** Deployment pacing for a continuing durable delivery worker. */
export interface RelayConfig {
  /** Maximum pending facts read in one ordered batch. */
  eventBatchSize: number
  /** Delay between failed durable delivery attempts in milliseconds. */
  retryDelayMs: number
}
/** Native services remain authoritative for pending facts, origins and acknowledgements. */
export interface RelayPorts {
  pending: (limit: number) => Promise<ExpenseDomainEvent[]>
  acknowledge: (id: ExpenseEventId) => Promise<boolean>
  origin: (key: W.WorkflowCommandKey) => Promise<Pick<W.WorkflowCommandAttempt, 'id' | 'commandId' | 'planId'> | null>
  emit: (event: W.WorkflowEventInput) => Promise<W.WorkflowDomainEvent>
  report: (error: unknown) => void
}

/** One plugin instance coalesces wake-ups, retries durable facts and drains on removal. */
export class ExpenseWorkflowRelay {
  private readonly lifetime = new AbortController()
  private requested = true
  private wakeup = Promise.withResolvers<void>()
  private running: Promise<void> | null = null

  constructor(
    private readonly ports: RelayPorts,
    private readonly config: RelayConfig,
  ) {}

  /** Start initial recovery before waiting for future ledger changes. */
  start(): void {
    if (this.running) throw new Error('Expense event relay is already running')
    this.running = this.loop().catch((error: unknown) => {
      this.ports.report(error)
    })
  }

  /** Coalesce a committed-change notification without retaining a queue of duplicate wake-ups. */
  notify(): void {
    this.requested = true
    this.wakeup.resolve()
  }

  /** Stop admission, interrupt retry pacing and await the current delivery's durable acknowledgement. */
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
        } catch (error) {
          if (!this.stopping()) throw error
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
          id: brandString<W.WorkflowEventId>(`expense:${event.id}`),
          type: brandString<W.WorkflowContributionId>(`expense.${event.kind}`),
          payload: event.kind === 'transactionDeleted' ? { entityId: event.transactionId } : { title: event.title },
          source: { uri: `tn://expense/transactions/${event.transactionId}`, revision: String(event.revision) },
          owners: [
            {
              namespace: 'expense',
              kind: 'transaction',
              id: brandString<W.WorkflowOwnerResourceId>(event.transactionId),
            },
            { namespace: 'expense', kind: 'ledger', id: brandString<W.WorkflowOwnerResourceId>('personal') },
          ],
          occurredAt: event.occurredAt,
          ...(origin ? { causationId: origin.id } : {}),
          ...(origin?.planId ? { correlationId: origin.planId } : {}),
        })
        await this.ports.acknowledge(event.id)
      }
    }
  }
}
