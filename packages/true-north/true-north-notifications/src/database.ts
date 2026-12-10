/** Independent SQLite tables retain inbox state after every source unloads. */
import { EntitySchema } from 'typeorm'

/** Validated JSON presentation and scalar query fields for one source key. */
export interface NotificationRow {
  id: string
  source: string
  dedupeKey: string
  muteKey: string
  payload: string
  createdAt: string
  updatedAt: string
  readAt: string | null
}
/** Muting remains durable even when no inbox row exists for this key. */
export interface MuteRow { id: string; source: string; muteKey: string; mutedAt: string }
/** Successful and absent-target outcomes both retain their original operation identity. */
export interface ReceiptRow { id: string; hash: string; result: string }
/** One row per source-owned key. */
export const notificationSchema = new EntitySchema<NotificationRow>({ name: 'TrueNorthNotification', tableName: 'notification', columns: {
  id: { type: 'varchar', primary: true }, source: { type: 'varchar' }, dedupeKey: { name: 'dedupe_key', type: 'varchar' }, muteKey: { name: 'mute_key', type: 'varchar' }, payload: { type: 'text' },
  createdAt: { name: 'created_at', type: 'varchar' }, updatedAt: { name: 'updated_at', type: 'varchar' }, readAt: { name: 'read_at', type: 'varchar', nullable: true },
} })
/** Source-scoped suppression is independent of source availability. */
export const muteSchema = new EntitySchema<MuteRow>({ name: 'TrueNorthNotificationMute', tableName: 'notification_mute', columns: {
  id: { type: 'varchar', primary: true }, source: { type: 'varchar' }, muteKey: { name: 'mute_key', type: 'varchar' }, mutedAt: { name: 'muted_at', type: 'varchar' },
} })
/** Immutable retry receipts share the same transaction as read and mute state. */
export const receiptSchema = new EntitySchema<ReceiptRow>({ name: 'TrueNorthNotificationReceipt', tableName: 'notification_receipt', columns: {
  id: { type: 'varchar', primary: true }, hash: { type: 'varchar' }, result: { type: 'text' },
} })
/** Schema generation one belongs only to a fresh notification database. */
export const NOTIFICATION_SCHEMA_SQL = [
  'CREATE TABLE notification (id varchar PRIMARY KEY NOT NULL, source varchar NOT NULL, dedupe_key varchar NOT NULL, mute_key varchar NOT NULL, payload text NOT NULL, created_at varchar NOT NULL, updated_at varchar NOT NULL, read_at varchar NULL, UNIQUE(source, dedupe_key))',
  'CREATE INDEX notification_inbox ON notification (read_at, created_at)',
  'CREATE TABLE notification_mute (id varchar PRIMARY KEY NOT NULL, source varchar NOT NULL, mute_key varchar NOT NULL, muted_at varchar NOT NULL, UNIQUE(source, mute_key))',
  'CREATE TABLE notification_receipt (id varchar PRIMARY KEY NOT NULL, hash varchar NOT NULL, result text NOT NULL)',
  "CREATE TRIGGER notification_receipt_immutable BEFORE UPDATE ON notification_receipt BEGIN SELECT RAISE(ABORT, 'Notification receipts are immutable'); END",
] as const
