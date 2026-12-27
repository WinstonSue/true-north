/** Sources register locale-owned inbox text without changing durable notification records. */
import type { NotificationRecord } from '@deepseek-ai/dsh-true-north-notifications/types'

/** Current source presentation; durable read, mute and navigation fields remain unchanged. */
export interface NotificationPresentation {
  title: string
  body: string
  source: string
  /** The source reports a decision or conflict independently of read state. */
  attention?: boolean
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Source-owned localized inbox text, independent of notification storage. */
    trueNorthNotificationPresentation: TrueNorthNotificationPresentation
  }
}

/** The native inbox owns reversible source renderers for its lifetime. */
export class TrueNorthNotificationPresentation {
  private readonly sources = new Map<string, (row: NotificationRecord) => NotificationPresentation>()

  /**
   * Register one source's localized text without granting inbox or domain write authority.
   * @param source - Exact namespace supplied by that source's notification producer.
   * @param present - Synchronous text derived from the durable row and current locale.
   * @returns disposer owned by the source's Cordis effect.
   */
  register(source: string, present: (row: NotificationRecord) => NotificationPresentation): () => void {
    if (this.sources.has(source)) throw new Error(`Inbox presentation already registered: ${source}`)
    this.sources.set(source, present)
    return () => { if (this.sources.get(source) === present) this.sources.delete(source) }
  }

  /**
   * Read current localized source text or retain an unavailable source's stored presentation.
   * @param row - Immutable inbox snapshot selected for rendering.
   * @returns source text and optional attention cue; source keys and navigation remain owned by the record.
   */
  describe(row: NotificationRecord): NotificationPresentation {
    return this.sources.get(row.source)?.(row) ?? { title: row.title, body: row.body, source: row.source }
  }
}
