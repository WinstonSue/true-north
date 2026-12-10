/** Instance-owned durable travel fact delivery with native Workflow causation. */
import { setTimeout as delay } from 'node:timers/promises'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { TravelDomainEvent, TravelEventId } from '@deepseek-ai/dsh-true-north-travel/types'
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
  private readonly lifetime = new AbortController()
  private requested = true
  private wakeup = Promise.withResolvers<void>()
  private running: Promise<void> | null = null
  /**
   * @param ports - Durable owners and independent error reporter.
   * @param retryDelayMs - Validated delay between failed delivery attempts.
   */
  constructor(private readonly ports: RelayPorts, private readonly retryDelayMs: number) { }
  /** Recover pending facts before awaiting later committed-change notifications. */
  start(): void {
    if (this.running)
      throw new Error('Travel relay is already running')
    this.running = this.loop().catch((error: unknown) => {
      this.ports.report(error)
    })
  }
  /** Coalesce a committed-change wake-up without retaining duplicate notifications. */
  notify(): void { this.requested = true; this.wakeup.resolve() }
  /** Stop admission and retry pacing, then await the current durable acknowledgement. */
  async close(): Promise<void> { this.lifetime.abort(); this.notify(); await this.running }
  private stopped(): boolean { return this.lifetime.signal.aborted }
  private async loop(): Promise<void> {
    let reported = false
    while (!this.stopped()) {
      if (!this.requested)
        await this.wakeup.promise
      if (this.stopped())
        return
      this.requested = false
      this.wakeup = Promise.withResolvers<void>()
      try {
        await this.drain()
        reported = false
      }
      catch (error) {
        if (this.stopped())
          return
        if (!reported)
          this.ports.report(error)
        reported = true
        try {
          await delay(this.retryDelayMs, undefined, { signal: this.lifetime.signal })
        }
        catch (failure) {
          if (!this.stopped())
            throw failure
        }
        this.requested = true
      }
    }
  }
  private async drain(): Promise<void> {
    while (!this.stopped()) {
      const batch = await this.ports.pending()
      if (!batch.length)
        return
      for (const event of batch) {
        if (this.stopped())
          return
        const origin = await this.ports.origin(brandString<W.WorkflowCommandKey>(event.commandId))
        if (this.stopped())
          return
        const match = /^tn:\/\/travel\/(trips|legs|activities|purchases|actions)\/([^/?#]+)$/u.exec(event.resource.uri)
        if (!match?.[1] || !match[2])
          throw new Error('Travel outbox resource URI is invalid')
        const kind = { trips: 'trip', legs: 'leg', activities: 'activity', purchases: 'purchase', actions: 'action' }[match[1]]
        if (!kind)
          throw new Error('Travel outbox resource collection is invalid')
        const owners: W.WorkflowResourceOwner[] = [{ namespace: 'travel', kind, id: brandString<W.WorkflowOwnerResourceId>(match[2]) }]
        const tripId = event.payload.tripId
        if (kind !== 'trip'
                    && typeof tripId === 'string')
          owners.push({
            namespace: 'travel',
            kind: 'trip',
            id: brandString<W.WorkflowOwnerResourceId>(tripId),
          })
        await this.ports.emit({
          id: brandString<W.WorkflowEventId>(`travel:${event.id}`),
          type: brandString<W.WorkflowContributionId>(`travel.${event.kind}`),
          payload: { ...event.payload, resourceUri: event.resource.uri, expectedRevision: String(event.resource.revision) },
          source: {
            uri: event.resource.uri,
            revision: String(event.resource.revision),
          },
          owners,
          occurredAt: event.occurredAt,
          ...(origin
            ? {
              causationId: origin.id,
            }
            : {}),
          ...(origin?.planId
            ? {
              correlationId: origin.planId,
            }
            : {}),
        })
        await this.ports.acknowledge(event.id)
      }
    }
  }
}
