/** Persistent notification delivery types; business reply authorization belongs to the automation owner. */
import type { Branded } from '@deepseek-ai/dsh-brand'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Storage path or schema is unsupported. */ 'notification-delivery/configuration': Record<string, never>
    /** Request fields are invalid. */ 'notification-delivery/invalid-request': Record<string, never>
    /** A stable request identity was reused with different fields. */ 'notification-delivery/idempotency-collision': Record<
      string,
      never
    >
    /** A channel or delivery cannot be found. */ 'notification-delivery/not-found': Record<string, never>
    /** An unknown outcome must be reconciled before another send. */ 'notification-delivery/reconciliation-required': Record<
      string,
      never
    >
    /** The reviewed attempt changed before recovery could commit. */ 'notification-delivery/conflict': Record<
      string,
      never
    >
    /** The service is stopping and refuses new operations. */ 'notification-delivery/closed': Record<string, never>
    /** Storage could not confirm the requested mutation. */ 'notification-delivery/storage': Record<string, never>
  }
}

/** Identity of a durable delivery receipt. */
export type DeliveryId = Branded<'TrueNorthDeliveryId'>
/** Immutable caller request identity, distinct from the message subject. */
export type DeliveryRequestId = Branded<'TrueNorthDeliveryRequestId'>
/** Native and HTTP transports supported by the notification delivery service. */
export type DeliveryProviderKind = 'desktop' | 'feishu' | 'dingtalk' | 'wecom' | 'slack' | 'discord'
/** Webhook URLs and bearer tokens are stored in credentials, never returned in a channel snapshot. */
export interface DeliveryChannel {
  id: string
  provider: DeliveryProviderKind
  endpoint: string
  credentialRef: string
  destination: string
  enabled: boolean
}
/** A source supplies only the summary and links allowed for this destination. */
export interface DeliveryInput {
  requestId: DeliveryRequestId
  channelId: string
  subjectKey: string
  title: string
  body: string
  url?: string | undefined
  problemId?: string | undefined
  problemVersion?: number | undefined
  target?: string | null | undefined
  replyUrl?: string | undefined
}
/** Unknown outcomes require reconciliation before another send is admitted. */
export type DeliveryStatus = 'pending' | 'sending' | 'sent' | 'retry' | 'failed' | 'unknown' | 'blocked'
/** Durable state for one immutable source request. */
export interface DeliveryRecord {
  id: DeliveryId
  input: DeliveryInput
  status: DeliveryStatus
  attempt: number
  nextAttemptAt: string | null
  messageId: string | null
  reason: string | null
  createdAt: string
  updatedAt: string
}
/** A provider distinguishes confirmed rejection from an unknown send outcome. */
export type DeliveryOutcome =
  | { status: 'sent'; messageId?: string }
  | { status: 'retry'; reason: string; retryAfterMs?: number }
  | { status: 'failed' | 'unknown'; reason: string }
/** A registered native provider owns its process and UI dependencies until pending requests settle. */
export interface DeliveryProvider {
  /**
   * Send one authorized summary to its frozen destination.
   * @param input - Authorized summary and links.
   * @param channel - Non-secret destination configuration.
   * @param signal - Delivery lifetime.
   * @returns confirmed or unknown transport result.
   */
  send(input: DeliveryInput, channel: DeliveryChannel, signal: AbortSignal): Promise<DeliveryOutcome>
  /**
   * Update an identified message when the destination supports it.
   * @param messageId - Previously confirmed remote message.
   * @param input - Replacement summary.
   * @param channel - Destination configuration.
   * @param signal - Delivery lifetime.
   * @returns update outcome.
   */
  update?(
    messageId: string,
    input: DeliveryInput,
    channel: DeliveryChannel,
    signal: AbortSignal,
  ): Promise<DeliveryOutcome>
}
/** Bounded current history plus destination metadata for native UI consumers. */
export interface DeliverySnapshot {
  items: DeliveryRecord[]
  channels: DeliveryChannel[]
}
/** Operation-scoped history with an opaque continuation independent of the global recent history. */
export interface DeliveryPage {
  items: DeliveryRecord[]
  nextCursor: string | null
  unknownCount: number
}
/** Evidence applies only to the exact unknown attempt the human reviewed. */
export interface DeliveryReconciliation {
  id: DeliveryId
  expectedAttempt: number
  expectedUpdatedAt: string
  outcome: 'sent' | 'not-sent'
  evidence: string
  messageId: string | null
}
