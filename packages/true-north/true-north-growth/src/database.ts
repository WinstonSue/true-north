/** Fresh Growth SQLite records, atomic retry receipts and immutable delivery facts. */
import { EntitySchema } from 'typeorm'
import type { GrowthCollection, GrowthCommandId, GrowthEventId, GrowthId } from './types.ts'

/** One validated JSON record with scalar collection and concurrency metadata. */
export interface GrowthRecordRow {
  id: GrowthId
  collection: GrowthCollection
  revision: number
  payload: string
  deleted: boolean
}
/** A successful command's immutable output, committed with all related records. */
export interface GrowthReceiptRow {
  id: GrowthCommandId
  inputHash: string
  result: string
  resourceUri: string | null
  resourceRevision: number | null
  beforeImages: string | null
}
/** Complete record effects owned by one successful command receipt. */
export interface GrowthUndoEntry {
  id: GrowthId
  collection: GrowthCollection
  before: { payload: string; deleted: boolean; revision: number } | null
  afterRevision: number
  afterDeleted: boolean
}
/** Pending immutable facts are removed only after an adapter acknowledges delivery. */
export interface GrowthEventRow {
  sequence: number
  id: GrowthEventId
  payload: string
}
/** One independent preference document; revision zero means the documented defaults. */
export interface GrowthSettingsRow {
  id: string
  revision: number
  payload: string
}
/** Delivery acknowledgement and user dismissal are distinct from immutable slot identity and payload. */
export interface GrowthNotificationRow {
  id: string
  kind: string
  entityId: string
  slotDate: string
  slotTime: string
  payload: string
  delivered: boolean
  dismissed: boolean
}
/** Reminder defaults have their own CAS revision without changing business entity versions. */
export const growthSettingsSchema = new EntitySchema<GrowthSettingsRow>({
  name: 'TrueNorthGrowthSettings',
  tableName: 'growth_settings',
  columns: { id: { type: 'varchar', primary: true }, revision: { type: 'int' }, payload: { type: 'text' } },
})
/** Stable reminder identities survive acknowledgement so the same calendar slot cannot fire twice. */
export const growthNotificationSchema = new EntitySchema<GrowthNotificationRow>({
  name: 'TrueNorthGrowthNotification',
  tableName: 'growth_notification',
  columns: {
    id: { type: 'varchar', primary: true },
    kind: { type: 'varchar' },
    entityId: { name: 'entity_id', type: 'varchar' },
    slotDate: { name: 'slot_date', type: 'varchar' },
    slotTime: { name: 'slot_time', type: 'varchar' },
    payload: { type: 'text' },
    delivered: { type: 'boolean', default: false },
    dismissed: { type: 'boolean', default: false },
  },
})
/** Stored record rows; the owning decoder validates payloads before use. */
export const growthRecordSchema = new EntitySchema<GrowthRecordRow>({
  name: 'TrueNorthGrowthRecord',
  tableName: 'growth_record',
  columns: {
    id: { type: 'varchar', primary: true },
    collection: { type: 'varchar' },
    revision: { type: 'int' },
    payload: { type: 'text' },
    deleted: { type: 'boolean', default: false },
  },
})
/** Exact successful mutation receipts survive service and process restarts. */
export const growthReceiptSchema = new EntitySchema<GrowthReceiptRow>({
  name: 'TrueNorthGrowthReceipt',
  tableName: 'growth_receipt',
  columns: {
    id: { type: 'varchar', primary: true },
    inputHash: { name: 'input_hash', type: 'varchar' },
    result: { type: 'text' },
    resourceUri: { name: 'resource_uri', type: 'varchar', nullable: true },
    resourceRevision: { name: 'resource_revision', type: 'int', nullable: true },
    beforeImages: { name: 'before_images', type: 'text', nullable: true },
  },
})
/** The outbox retains original payload bytes until acknowledged. */
export const growthEventSchema = new EntitySchema<GrowthEventRow>({
  name: 'TrueNorthGrowthEvent',
  tableName: 'growth_event',
  columns: {
    sequence: { type: 'int', primary: true, generated: 'increment' },
    id: { type: 'varchar', unique: true },
    payload: { type: 'text' },
  },
})
/** Generation one is created only in the independent product database. */
export const GROWTH_SCHEMA_SQL = [
  `CREATE TABLE growth_record (id varchar PRIMARY KEY NOT NULL, collection varchar NOT NULL,
    revision int NOT NULL CHECK(revision > 0), payload text NOT NULL, deleted boolean NOT NULL DEFAULT 0,
    CHECK(collection IN ('goals','tasks','todos','habits','repeats','times')))`,
  'CREATE INDEX growth_record_collection ON growth_record (collection, deleted)',
  'CREATE TABLE growth_receipt (id varchar PRIMARY KEY NOT NULL, input_hash varchar NOT NULL, result text NOT NULL)',
  'CREATE TABLE growth_event (sequence integer PRIMARY KEY AUTOINCREMENT NOT NULL, id varchar UNIQUE NOT NULL, payload text NOT NULL)',
  "CREATE TRIGGER growth_receipt_immutable BEFORE UPDATE ON growth_receipt BEGIN SELECT RAISE(ABORT, 'Growth receipts are immutable'); END",
  "CREATE TRIGGER growth_event_immutable BEFORE UPDATE ON growth_event BEGIN SELECT RAISE(ABORT, 'Growth events are immutable'); END",
] as const

/** Generation two retains receipt-owned before images; generation-one receipts remain retryable without inventing undo history. */
export const GROWTH_UNDO_SCHEMA_SQL = [
  'ALTER TABLE growth_receipt ADD COLUMN resource_uri varchar',
  'ALTER TABLE growth_receipt ADD COLUMN resource_revision int',
  'ALTER TABLE growth_receipt ADD COLUMN before_images text',
  'CREATE INDEX growth_receipt_resource ON growth_receipt (resource_uri, resource_revision)',
] as const

/** Generation three adds preference CAS and a reminder outbox without rewriting existing records or receipts. */
export const GROWTH_REMINDER_SCHEMA_SQL = [
  'CREATE TABLE growth_settings (id varchar PRIMARY KEY NOT NULL, revision int NOT NULL CHECK(revision > 0), payload text NOT NULL)',
  `CREATE TABLE growth_notification (id varchar PRIMARY KEY NOT NULL, kind varchar NOT NULL CHECK(kind IN ('todo','task','habit')), entity_id varchar NOT NULL,
    slot_date varchar NOT NULL, slot_time varchar NOT NULL, payload text NOT NULL, delivered boolean NOT NULL DEFAULT 0, dismissed boolean NOT NULL DEFAULT 0,
    UNIQUE(kind, entity_id, slot_date, slot_time))`,
  'CREATE INDEX growth_notification_pending ON growth_notification (delivered, slot_date, slot_time, id)',
  "CREATE TRIGGER growth_notification_identity BEFORE UPDATE OF id, kind, entity_id, slot_date, slot_time, payload ON growth_notification BEGIN SELECT RAISE(ABORT, 'Growth reminder facts are immutable'); END",
] as const
