/** Durable Library facts retain their identity and Workflow ancestry through delivery retries. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { LibraryDomainEvent, LibraryEventId } from '@deepseek-ai/dsh-true-north-library/types'
import { OutboxRelay } from '@deepseek-ai/dsh-true-north-workflow/relay'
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
  pending: (limit: number) => Promise<LibraryDomainEvent[]>
  acknowledge: (id: LibraryEventId) => Promise<boolean>
  origin: (key: W.WorkflowCommandKey) => Promise<Pick<W.WorkflowCommandAttempt, 'id' | 'commandId' | 'planId'> | null>
  emit: (event: W.WorkflowEventInput) => Promise<W.WorkflowDomainEvent>
  report: (error: unknown) => void
}

/** Coalesce committed-change wakeups and drain admitted delivery before provider removal. */
export class LibraryWorkflowRelay {
  private readonly relay: OutboxRelay<LibraryDomainEvent>

  /** @param ports - Owning stores and visible failure reporting. @param config - Validated batch and retry pacing. */
  constructor(ports: RelayPorts, config: RelayConfig) {
    this.relay = new OutboxRelay<LibraryDomainEvent>(
      {
        pending: () => ports.pending(config.eventBatchSize),
        eventId: event => event.id,
        deliver: async (event, signal) => {
          const origin = await ports.origin(brandString<W.WorkflowCommandKey>(event.commandId))
          if (signal.aborted) return
          await ports.emit({
            id: brandString<W.WorkflowEventId>(`library:${event.id}`),
            type: brandString<W.WorkflowContributionId>(`library.${event.localId}`),
            payload:
              event.localId === 'bookmarkDeleted' ? { entityId: event.payload.entityId } : { title: event.payload.title },
            source: { uri: event.source.uri, revision: String(event.source.revision) },
            occurredAt: event.occurredAt,
            owners: [
              {
                namespace: 'library',
                kind: event.localId === 'documentSaved' ? 'document' : 'bookmark',
                id: brandString<W.WorkflowOwnerResourceId>(event.payload.entityId),
              },
              { namespace: 'library', kind: 'library', id: brandString<W.WorkflowOwnerResourceId>('personal') },
            ],
            ...(origin ? { causationId: origin.id } : {}),
            ...(origin?.planId ? { correlationId: origin.planId } : {}),
          })
          await ports.acknowledge(event.id)
        },
        report: ports.report,
      },
      { name: 'Library event delivery', retryDelayMs: config.retryDelayMs },
    )
  }

  /** Start recovery of facts already committed before this provider mounted. */
  start(): void {
    this.relay.start()
  }

  /** Request another authoritative pending-fact read without accumulating a second event queue. */
  notify(): void {
    this.relay.notify()
  }

  /** Stop admission, interrupt retry pacing and await current durable delivery and acknowledgement. */
  close(): Promise<void> {
    return this.relay.close()
  }
}
