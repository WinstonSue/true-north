/** Shared notification values contain no domain-owned business actions. */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Stable identity derived from a source and its deduplication key. */
export type NotificationId = Branded<'TrueNorthNotificationId'>
/** Retry identity for one unchanged, explicitly requested inbox operation. */
export type NotificationCommandId = Branded<'TrueNorthNotificationCommandId'>
/** Native main-panel registration identity, verified again by the Client. */
export type NotificationPanelId = Branded<'TrueNorthNotificationPanelId'>
/** Opening a notification changes the view without executing a business command. */
export type NotificationTarget = { kind: 'entity'; uri: string } | { kind: 'panel'; panelId: NotificationPanelId }
/** Sources own their key namespace and the current presentation of a durable notification. */
export interface NotificationInput {
  source: string
  dedupeKey: string
  muteKey?: string
  title: string
  body: string
  target: NotificationTarget | null
}
/** Read state and original creation time survive subsequent source updates. */
export interface NotificationRecord extends NotificationInput {
  muteKey: string
  id: NotificationId
  createdAt: string
  updatedAt: string
  readAt: string | null
}
/** A bounded inbox page and the unread count across all retained notifications. */
export interface InboxSnapshot {
  items: NotificationRecord[]
  unreadCount: number
  offset: number
  pageSize: number
  total: number
  hasMore: boolean
}
/** Muted keys count as accepted delivery and cannot be resurrected by their source. */
export interface NotificationUpsertResult { status: 'stored' | 'muted'; id: NotificationId }
/** A mutation receipt is stable across unknown transport outcomes and service restarts. */
export interface NotificationReceipt { status: 'applied' | 'notFound'; affected: number }
/** A bulk read selects its rows once in the first successful receipt transaction. */
export type NotificationCommand =
  | { kind: 'markRead'; id: NotificationId }
  | { kind: 'markAllRead' }
  | { kind: 'ignore'; id: NotificationId }
  | { kind: 'mute'; source: string; muteKey: string }

/** Device-independent controls and ephemeral pairing information, excluding private keys. */
export interface PhoneStatus {
  enabled: boolean
  address: string
  certificate: string
  fingerprint: string
  expires: string
  calendar: string
  calendarQr: string
  pairQr: string
  code: string
  pending: boolean
  paired: boolean
  disabled: string[]
  failed: boolean
}
