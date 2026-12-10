/** Shared durable outbox relay with coalesced wakeups, exponential backoff and poison-event quarantine. */
import { setTimeout as delay } from 'node:timers/promises'

/** Maximum exponential backoff delay between failed drain attempts (30 seconds). */
const MAX_RETRY_DELAY_MS = 30_000
/** Default consecutive per-event failures before quarantining a poison event to prevent HoL blocking. */
const DEFAULT_MAX_EVENT_FAILURES = 10

/** Lifecycle-owned operations supplied by one domain outbox consumer. */
export interface OutboxRelayPorts<TEvent> {
  /** Read oldest pending domain events. */
  pending: () => Promise<readonly TEvent[]>
  /** Extract a stable unique identifier for per-event failure tracking. */
  eventId: (event: TEvent) => string
  /** Deliver one event to its durable downstream owner and acknowledge it; check `signal.aborted` between async stages. */
  deliver: (event: TEvent, signal: AbortSignal) => Promise<void>
  /** Report the first failure in a streak or a poison-event quarantine visibly. */
  report: (error: unknown) => void
}

/** Pacing and poison-event quarantine bounds for an {@link OutboxRelay}. */
export interface OutboxRelayOptions {
  /** Human-readable relay name for duplicate-start diagnostics. */
  name: string
  /** Initial delay after a failed drain attempt, in milliseconds. */
  retryDelayMs: number
  /** Upper bound for exponential backoff, in milliseconds. */
  maxRetryDelayMs?: number
  /** Consecutive failures for a single event before skipping it to unblock later facts. */
  maxEventFailures?: number
}

/**
 * Coalesce committed-change notifications, drain durable outbox events in order,
 * apply bounded exponential backoff on transient failures, and quarantine repeated
 * poison events so one corrupt row cannot halt an entire domain indefinitely.
 */
export class OutboxRelay<TEvent> {
  private readonly lifetime = new AbortController()
  private requested = true
  private wakeup = Promise.withResolvers<void>()
  private running: Promise<void> | null = null
  private readonly eventFailures = new Map<string, number>()
  private readonly quarantined = new Set<string>()
  private readonly maxRetryDelayMs: number
  private readonly maxEventFailures: number

  /**
   * @param ports - Domain outbox reads, delivery handler and error reporter.
   * @param options - Pacing and poison-event quarantine bounds.
   */
  constructor(
    private readonly ports: OutboxRelayPorts<TEvent>,
    private readonly options: OutboxRelayOptions,
  ) {
    this.maxRetryDelayMs = options.maxRetryDelayMs ?? Math.max(options.retryDelayMs, MAX_RETRY_DELAY_MS)
    this.maxEventFailures = options.maxEventFailures ?? DEFAULT_MAX_EVENT_FAILURES
  }

  /** Start recovery of facts committed before this consumer mounted. */
  start(): void {
    if (this.running) throw new Error(`${this.options.name} is already running`)
    this.running = this.loop().catch((error: unknown) => {
      if (!this.stopping()) this.ports.report(error)
    })
  }

  /** Coalesce a committed-change wake-up without accumulating duplicate notifications. */
  notify(): void {
    this.requested = true
    this.wakeup.resolve()
  }

  /** Stop admission, interrupt retry pacing and await the active delivery settlement. */
  async close(): Promise<void> {
    this.lifetime.abort()
    this.notify()
    await this.running
  }

  /**
   * Read the set of event IDs quarantined during this process lifetime after exceeding retry bounds.
   * @returns readonly set of quarantined event identities.
   */
  quarantinedEventIds(): ReadonlySet<string> {
    return this.quarantined
  }

  private stopping(): boolean {
    return this.lifetime.signal.aborted
  }

  private backoffMs(consecutiveFailures: number): number {
    const exponent = Math.min(Math.max(0, consecutiveFailures - 1), 5)
    return Math.min(this.options.retryDelayMs * 2 ** exponent, this.maxRetryDelayMs)
  }

  private async loop(): Promise<void> {
    let reported = false
    let consecutiveFailures = 0
    while (!this.stopping()) {
      if (!this.requested) await this.wakeup.promise
      if (this.stopping()) return
      this.requested = false
      this.wakeup = Promise.withResolvers<void>()
      try {
        await this.drain()
        reported = false
        consecutiveFailures = 0
      } catch (error) {
        if (this.stopping()) return
        consecutiveFailures++
        if (!reported) this.ports.report(error)
        reported = true
        try {
          await delay(this.backoffMs(consecutiveFailures), undefined, { signal: this.lifetime.signal })
        } catch (failure) {
          if (!this.stopping()) throw failure
        }
        this.requested = true
      }
    }
  }

  private async drain(): Promise<void> {
    while (!this.stopping()) {
      const batch = (await this.ports.pending()).filter(event => !this.quarantined.has(this.ports.eventId(event)))
      if (!batch.length) return
      let deliveredAny = false
      for (const event of batch) {
        if (this.stopping()) return
        const id = this.ports.eventId(event)
        try {
          await this.ports.deliver(event, this.lifetime.signal)
          this.eventFailures.delete(id)
          deliveredAny = true
        } catch (error) {
          if (this.stopping()) return
          const failures = (this.eventFailures.get(id) ?? 0) + 1
          this.eventFailures.set(id, failures)
          if (failures >= this.maxEventFailures) {
            this.quarantined.add(id)
            this.eventFailures.delete(id)
            this.ports.report(error)
            continue
          }
          throw error
        }
      }
      if (!deliveredAny) return
    }
  }
}
