/** Continuing due admission owns its timer and retains exact command identity after storage uncertainty. */
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { brandString } from '@deepseek-ai/dsh-brand'
import type * as G from './types.ts'

/** Admitted domain operations and independent failure reporting owned by the consumer. */
export interface GrowthMaintenancePorts {
  execute: (command: G.GrowthCommand, id: G.GrowthCommandId) => Promise<G.GrowthCommandResult>
  now: () => string
  refused: (result: G.GrowthFailure) => void
  failed: (error: unknown) => void
}

/** One worker settles bounded overdue cycles and queues due facts before waiting for the next admission. */
export class GrowthMaintenanceWorker {
  private readonly lifetime = new AbortController()
  private reported = false
  private running: Promise<void> | null = null

  constructor(
    private readonly ports: GrowthMaintenancePorts,
    private readonly timeZone: string,
    private readonly intervalMs: number,
    private readonly retryDelayMs: number,
  ) {}

  /** Start recovery immediately before admitting later calendar ticks. */
  start(): void {
    if (this.running) throw new Error('Growth maintenance is already running.')
    this.running = this.loop().catch((error: unknown) => {
      if (!this.lifetime.signal.aborted) this.ports.failed(error)
    })
  }

  /** Interrupt timer pacing and await any admitted transaction before releasing the domain service. */
  async close(): Promise<void> {
    this.lifetime.abort()
    await this.running
  }

  private reportOnce(report: () => void): void {
    if (!this.reported) report()
    this.reported = true
  }

  private async loop(): Promise<void> {
    let pending: { command: G.GrowthCommand; id: G.GrowthCommandId } | null = null
    while (!this.lifetime.signal.aborted) {
      pending ??= {
        command: { kind: 'syncDue', now: this.ports.now(), timeZone: this.timeZone },
        id: brandString<G.GrowthCommandId>(randomUUID()),
      }
      let wait = this.intervalMs
      try {
        const result = await this.ports.execute(pending.command, pending.id)
        if (!('output' in result)) {
          this.reportOnce(() => {
            this.ports.refused(result)
          })
        } else this.reported = false
        pending = null
      } catch (error) {
        this.reportOnce(() => {
          this.ports.failed(error)
        })
        wait = this.retryDelayMs
      }
      await delay(wait, undefined, { signal: this.lifetime.signal })
    }
  }
}
