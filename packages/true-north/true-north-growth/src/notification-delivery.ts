/** The shared inbox accepts immutable due identities before Growth acknowledges delivery. */
import type { NotificationInput, NotificationUpsertResult } from '@deepseek-ai/dsh-true-north-notifications/types'
import type { GrowthNotification, GrowthNotificationId } from './types.ts'

/** The domain owns due admission; the shared inbox owns user read and mute state. */
export interface GrowthNotificationPorts {
  pending: () => Promise<GrowthNotification[]>
  acknowledge: (ids: readonly GrowthNotificationId[]) => Promise<void>
  upsert: (input: NotificationInput, kind: GrowthNotification['kind']) => Promise<NotificationUpsertResult>
  report: (error: unknown) => void
}

const MAX_NOTIFICATION_TITLE = 240

/** One source-scoped worker freezes uncertain delivery and drains before either service unloads. */
export class GrowthNotificationDelivery {
  private timer: ReturnType<typeof setTimeout> | null = null
  private running: Promise<void> | null = null
  private stopping = false
  private requested = false
  private pending: GrowthNotification | null = null
  private reported = false

  constructor(
    private readonly ports: GrowthNotificationPorts,
    private readonly retryDelayMs: number,
  ) {}

  /** Recover pending facts immediately, including facts created before inbox availability. */
  notify(): void {
    this.requested = true
    if (!this.stopping && !this.running && !this.timer) this.schedule(0)
  }

  /** Stop new sends and wait for the admitted send and its delivery acknowledgement. */
  async close(): Promise<void> {
    this.stopping = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    await this.running
  }

  private schedule(delayMs: number): void {
    this.timer = setTimeout(() => {
      this.timer = null
      this.running = this.drain()
        .then(
          () => {
            this.reported = false
          },
          (error: unknown) => {
            if (!this.reported) this.ports.report(error)
            this.reported = true
            this.requested = true
          },
        )
        .finally(() => {
          this.running = null
          if (!this.stopping && this.requested) this.schedule(this.reported ? this.retryDelayMs : 0)
        })
    }, delayMs)
  }

  private async drain(): Promise<void> {
    this.requested = false
    while (!this.stopping) {
      this.pending ??= (await this.ports.pending())[0] ?? null
      if (!this.pending || this.isStopping()) return
      const fact = this.pending
      try {
        const muteKey = fact.entityId.startsWith('digest-')
          ? `${fact.kind}:${fact.entityId}:${fact.slotDate}`
          : `${fact.kind}:${fact.entityId}`
        await this.ports.upsert({
          source: 'growth',
          dedupeKey: fact.id,
          muteKey,
          title: fact.title.length <= MAX_NOTIFICATION_TITLE ? fact.title : fact.title.slice(0, MAX_NOTIFICATION_TITLE),
          body: `${fact.slotDate} ${fact.slotTime}`,
          target: { kind: 'entity', uri: fact.resource.uri },
        }, fact.kind)
      } catch (error) {
        // Release the cached fact so updated or removed records can re-read on retry instead of pinning forever.
        this.pending = null
        throw error
      }
      await this.ports.acknowledge([fact.id])
      this.pending = null
    }
  }

  private isStopping(): boolean {
    return this.stopping
  }
}
