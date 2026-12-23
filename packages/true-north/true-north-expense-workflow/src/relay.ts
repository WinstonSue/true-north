/** Lifecycle-owned delivery of ledger facts with exact identities and Workflow ancestry. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ExpenseDomainEvent, ExpenseEventId } from '@deepseek-ai/dsh-true-north-expense/types'
import { OutboxRelay } from '@deepseek-ai/dsh-true-north-workflow/relay'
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
  private readonly relay: OutboxRelay<ExpenseDomainEvent>

  constructor(ports: RelayPorts, config: RelayConfig) {
    this.relay = new OutboxRelay<ExpenseDomainEvent>(
      {
        pending: () => ports.pending(config.eventBatchSize),
        eventId: event => event.id,
        deliver: async (event, signal) => {
          const origin = await ports.origin(brandString<W.WorkflowCommandKey>(event.commandId))
          if (signal.aborted) return
          await ports.emit({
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
          await ports.acknowledge(event.id)
        },
        report: ports.report,
      },
      { name: 'Expense event relay', retryDelayMs: config.retryDelayMs },
    )
  }

  /** Start initial recovery before waiting for future ledger changes. */
  start(): void {
    this.relay.start()
  }

  /** Coalesce a committed-change notification without retaining a queue of duplicate wake-ups. */
  notify(): void {
    this.relay.notify()
  }

  /** Stop admission, interrupt retry pacing and await the current delivery's durable acknowledgement. */
  close(): Promise<void> {
    return this.relay.close()
  }
}
