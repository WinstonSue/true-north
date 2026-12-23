/** Instance-owned durable travel fact delivery with native Workflow causation. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { TravelDomainEvent, TravelEventId } from '@deepseek-ai/dsh-true-north-travel/types'
import { OutboxRelay } from '@deepseek-ai/dsh-true-north-workflow/relay'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'

/** The authoritative domain and Workflow operations used by one continuing worker. */
export interface RelayPorts {
  pending: () => Promise<TravelDomainEvent[]>
  acknowledge: (id: TravelEventId) => Promise<void>
  origin: (key: W.WorkflowCommandKey) => Promise<Pick<W.WorkflowCommandAttempt, 'id' | 'planId'> | null>
  emit: (input: W.WorkflowEventInput) => Promise<W.WorkflowDomainEvent>
  report: (error: unknown) => void
}

/** One plugin lifetime coalesces change wake-ups and drains admitted deliveries on removal. */
export class TravelWorkflowRelay {
  private readonly relay: OutboxRelay<TravelDomainEvent>

  /**
   * @param ports - Durable owners and independent error reporter.
   * @param retryDelayMs - Validated delay between failed delivery attempts.
   */
  constructor(ports: RelayPorts, retryDelayMs: number) {
    this.relay = new OutboxRelay<TravelDomainEvent>(
      {
        pending: () => ports.pending(),
        eventId: event => event.id,
        deliver: async (event, signal) => {
          const origin = await ports.origin(brandString<W.WorkflowCommandKey>(event.commandId))
          if (signal.aborted) return
          const match = /^tn:\/\/travel\/(trips|legs|activities|purchases|actions)\/([^/?#]+)$/u.exec(event.resource.uri)
          if (!match?.[1] || !match[2]) throw new Error('Travel outbox resource URI is invalid')
          const kind = { trips: 'trip', legs: 'leg', activities: 'activity', purchases: 'purchase', actions: 'action' }[
            match[1]
          ]
          if (!kind) throw new Error('Travel outbox resource collection is invalid')
          const owners: W.WorkflowResourceOwner[] = [
            { namespace: 'travel', kind, id: brandString<W.WorkflowOwnerResourceId>(match[2]) },
          ]
          const tripId = event.payload.tripId
          if (kind !== 'trip' && typeof tripId === 'string') {
            owners.push({ namespace: 'travel', kind: 'trip', id: brandString<W.WorkflowOwnerResourceId>(tripId) })
          }
          await ports.emit({
            id: brandString<W.WorkflowEventId>(`travel:${event.id}`),
            type: brandString<W.WorkflowContributionId>(`travel.${event.kind}`),
            payload: { ...event.payload, resourceUri: event.resource.uri, expectedRevision: String(event.resource.revision) },
            source: { uri: event.resource.uri, revision: String(event.resource.revision) },
            owners,
            occurredAt: event.occurredAt,
            ...(origin ? { causationId: origin.id } : {}),
            ...(origin?.planId ? { correlationId: origin.planId } : {}),
          })
          await ports.acknowledge(event.id)
        },
        report: ports.report,
      },
      { name: 'Travel relay', retryDelayMs },
    )
  }

  /** Recover pending facts before awaiting later committed-change notifications. */
  start(): void {
    this.relay.start()
  }

  /** Coalesce a committed-change wake-up without retaining duplicate notifications. */
  notify(): void {
    this.relay.notify()
  }

  /** Stop admission and retry pacing, then await the current durable acknowledgement. */
  close(): Promise<void> {
    return this.relay.close()
  }
}
