/** Native inventory SQLite generations; former True North databases are never opened. */
import { EntitySchema } from 'typeorm'
import type {
  InventoryBalance,
  InventoryCommandId,
  InventoryItemId,
  InventoryLocationId,
  InventoryMovementId,
  MovementType,
  InventoryEffectOwnerId,
  InventoryEventId,
  InventoryDomainEvent,
} from './types.ts'

/** Monotonic native schema generation; generation one retains unowned movement history. */
export const INVENTORY_SCHEMA_VERSION = 2

interface RecordFields {
  id: string
  createdAt: Date
  updatedAt: Date
  revision: number
}
/** Persisted item fields without derived stock totals. */
export interface ItemRow extends RecordFields {
  id: InventoryItemId
  name: string
  category: string | null
  unit: string
  minStock: number | null
  targetStock: number | null
  note: string | null
  archived: boolean
}
/** A soft-deleted location retains its historical movement label. */
export interface LocationRow extends RecordFields {
  id: InventoryLocationId
  name: string
  parentId: InventoryLocationId | null
  note: string | null
  deletedAt: Date | null
}
/** Stored stock change; labels are captured when the movement commits. */
export interface MovementRow {
  id: InventoryMovementId
  itemId: InventoryItemId
  itemName: string
  locationId: InventoryLocationId
  locationName: string
  type: MovementType
  quantity: number
  beforeQty: number
  afterQty: number
  note: string | null
  occurredAt: Date
  commandId: InventoryCommandId | null
  reversesMovementId: InventoryMovementId | null
  itemRevision: number | null
  balanceRevision: number | null
}
/** Successful command receipt, committed in the same transaction as business data. */
export interface ReceiptRow {
  id: InventoryCommandId
  inputHash: string
  uri: string
  revision: number
  outputId: string
  name: string | null
  itemId: InventoryItemId | null
  afterQty: number | null
}

const recordColumns = {
  id: { type: 'varchar', primary: true },
  createdAt: { name: 'created_at', type: 'datetime', createDate: true },
  updatedAt: { name: 'updated_at', type: 'datetime', updateDate: true },
  revision: { type: 'int', default: 1 },
} as const

/** Item mapping with explicit optional stock thresholds. */
export const itemSchema = new EntitySchema<ItemRow>({
  name: 'TrueNorthInventoryItem',
  tableName: 'inventory_item',
  columns: {
    ...recordColumns,
    name: { type: 'varchar' },
    category: { type: 'varchar', nullable: true },
    unit: { type: 'varchar' },
    minStock: { name: 'min_stock', type: 'real', nullable: true },
    targetStock: { name: 'target_stock', type: 'real', nullable: true },
    note: { type: 'text', nullable: true },
    archived: { type: 'boolean', default: false },
  },
})
/** Location mapping retaining deleted locations for historical references. */
export const locationSchema = new EntitySchema<LocationRow>({
  name: 'TrueNorthInventoryLocation',
  tableName: 'inventory_location',
  columns: {
    ...recordColumns,
    name: { type: 'varchar' },
    parentId: { name: 'parent_id', type: 'varchar', nullable: true },
    note: { type: 'text', nullable: true },
    deletedAt: { name: 'deleted_at', type: 'datetime', nullable: true, deleteDate: true },
  },
})
/** Unique item/location balance, also enforcing nonnegative stock in SQLite. */
export const balanceSchema = new EntitySchema<InventoryBalance>({
  name: 'TrueNorthInventoryBalance',
  tableName: 'inventory_balance',
  columns: {
    itemId: { name: 'item_id', type: 'varchar', primary: true },
    locationId: { name: 'location_id', type: 'varchar', primary: true },
    quantity: { type: 'real' },
    revision: { type: 'int' },
  },
})
/** Immutable movement history. */
export const movementSchema = new EntitySchema<MovementRow>({
  name: 'TrueNorthInventoryMovement',
  tableName: 'inventory_movement',
  columns: {
    id: { type: 'varchar', primary: true },
    itemId: { name: 'item_id', type: 'varchar' },
    itemName: { name: 'item_name', type: 'varchar' },
    locationId: { name: 'location_id', type: 'varchar' },
    locationName: { name: 'location_name', type: 'varchar' },
    type: { type: 'varchar' },
    quantity: { type: 'real' },
    beforeQty: { name: 'before_qty', type: 'real' },
    afterQty: { name: 'after_qty', type: 'real' },
    note: { type: 'text', nullable: true },
    occurredAt: { name: 'occurred_at', type: 'datetime' },
    commandId: { name: 'command_id', type: 'varchar', nullable: true },
    reversesMovementId: { name: 'reverses_movement_id', type: 'varchar', nullable: true },
    itemRevision: { name: 'item_revision', type: 'int', nullable: true },
    balanceRevision: { name: 'balance_revision', type: 'int', nullable: true },
  },
})
/** Scalar receipt columns avoid unvalidated persisted JSON. */
export const receiptSchema = new EntitySchema<ReceiptRow>({
  name: 'TrueNorthInventoryReceipt',
  tableName: 'inventory_receipt',
  columns: {
    id: { type: 'varchar', primary: true },
    inputHash: { name: 'input_hash', type: 'varchar' },
    uri: { type: 'varchar' },
    revision: { type: 'int' },
    outputId: { name: 'output_id', type: 'varchar' },
    name: { type: 'varchar', nullable: true },
    itemId: { name: 'item_id', type: 'varchar', nullable: true },
    afterQty: { name: 'after_qty', type: 'real', nullable: true },
  },
})

/** Initial schema statements applied atomically at user_version zero. */
export const INVENTORY_SCHEMA_SQL = [
  `CREATE TABLE inventory_item (id varchar PRIMARY KEY NOT NULL, name varchar NOT NULL,
    category varchar, unit varchar NOT NULL, min_stock real CHECK(min_stock >= 0), target_stock real CHECK(target_stock >= 0),
    note text, archived boolean NOT NULL DEFAULT 0, revision int NOT NULL DEFAULT 1,
    created_at datetime NOT NULL DEFAULT (datetime('now')), updated_at datetime NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE inventory_location (id varchar PRIMARY KEY NOT NULL, name varchar NOT NULL, parent_id varchar,
    note text, deleted_at datetime, revision int NOT NULL DEFAULT 1,
    created_at datetime NOT NULL DEFAULT (datetime('now')), updated_at datetime NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE inventory_balance (item_id varchar NOT NULL REFERENCES inventory_item(id),
    location_id varchar NOT NULL REFERENCES inventory_location(id), quantity real NOT NULL CHECK(quantity >= 0),
    revision int NOT NULL, PRIMARY KEY(item_id, location_id))`,
  `CREATE TABLE inventory_movement (id varchar PRIMARY KEY NOT NULL, item_id varchar NOT NULL REFERENCES inventory_item(id),
    item_name varchar NOT NULL, location_id varchar NOT NULL REFERENCES inventory_location(id), location_name varchar NOT NULL,
    type varchar NOT NULL, quantity real NOT NULL, before_qty real NOT NULL, after_qty real NOT NULL CHECK(after_qty >= 0),
    note text, occurred_at datetime NOT NULL)`,
  'CREATE INDEX inventory_movement_time ON inventory_movement(occurred_at)',
  `CREATE TABLE inventory_receipt (id varchar PRIMARY KEY NOT NULL, input_hash varchar NOT NULL, uri varchar NOT NULL,
    revision int NOT NULL, output_id varchar NOT NULL, name varchar, item_id varchar, after_qty real)`,
] as const

/** The exact committed source receipt and native node remain the authority for compensation. */
export interface EffectRow {
  commandId: InventoryCommandId
  kind: 'createItem' | 'recordMovement'
  resourceUri: string
  resourceRevision: number
  itemId: InventoryItemId
  itemRevision: number
  movementId: InventoryMovementId | null
  locationId: InventoryLocationId | null
  balanceRevision: number | null
  beforeQty: number | null
  afterQty: number | null
  ownerScope: InventoryEffectOwnerId | null
  ownerNodeKey: string | null
  inverseCommandId: InventoryCommandId | null
}
/** Scalar source facts avoid a second durable JSON payload format. */
export interface EventRow {
  id: InventoryEventId
  commandId: InventoryCommandId
  localId: InventoryDomainEvent['localId']
  itemId: InventoryItemId
  title: string
  quantity: number | null
  sourceUri: string
  sourceRevision: number
  occurredAt: Date
  delivered: boolean
}
/** Compensation ownership committed with the original receipt. */
export const effectSchema = new EntitySchema<EffectRow>({
  name: 'TrueNorthInventoryEffect',
  tableName: 'inventory_effect',
  columns: {
    commandId: { name: 'command_id', type: 'varchar', primary: true },
    kind: { type: 'varchar' },
    resourceUri: { name: 'resource_uri', type: 'varchar', unique: true },
    resourceRevision: { name: 'resource_revision', type: 'int' },
    itemId: { name: 'item_id', type: 'varchar' },
    itemRevision: { name: 'item_revision', type: 'int' },
    movementId: { name: 'movement_id', type: 'varchar', nullable: true },
    locationId: { name: 'location_id', type: 'varchar', nullable: true },
    balanceRevision: { name: 'balance_revision', type: 'int', nullable: true },
    beforeQty: { name: 'before_qty', type: 'real', nullable: true },
    afterQty: { name: 'after_qty', type: 'real', nullable: true },
    ownerScope: { name: 'owner_scope', type: 'varchar', nullable: true },
    ownerNodeKey: { name: 'owner_node_key', type: 'varchar', nullable: true },
    inverseCommandId: { name: 'inverse_command_id', type: 'varchar', nullable: true },
  },
})
/** Ordered Workflow outbox delivered only after the enclosing domain transaction commits. */
export const eventSchema = new EntitySchema<EventRow>({
  name: 'TrueNorthInventoryEvent',
  tableName: 'inventory_event',
  columns: {
    id: { type: 'varchar', primary: true },
    commandId: { name: 'command_id', type: 'varchar' },
    localId: { name: 'local_id', type: 'varchar' },
    itemId: { name: 'item_id', type: 'varchar' },
    title: { type: 'varchar' },
    quantity: { type: 'real', nullable: true },
    sourceUri: { name: 'source_uri', type: 'varchar' },
    sourceRevision: { name: 'source_revision', type: 'int' },
    occurredAt: { name: 'occurred_at', type: 'datetime' },
    delivered: { type: 'boolean', default: false },
  },
})
/** Additive generation two retains every generation-one movement and receipt without inventing ownership. */
export const INVENTORY_SCHEMA_V2_SQL = [
  'ALTER TABLE inventory_movement ADD COLUMN command_id varchar',
  'ALTER TABLE inventory_movement ADD COLUMN reverses_movement_id varchar',
  'ALTER TABLE inventory_movement ADD COLUMN item_revision int',
  'ALTER TABLE inventory_movement ADD COLUMN balance_revision int',
  'CREATE INDEX inventory_movement_command ON inventory_movement(command_id)',
  'CREATE INDEX inventory_movement_item_revision ON inventory_movement(item_id, item_revision)',
  `CREATE TABLE inventory_effect (command_id varchar PRIMARY KEY NOT NULL, kind varchar NOT NULL,
    resource_uri varchar NOT NULL UNIQUE, resource_revision int NOT NULL, item_id varchar NOT NULL, item_revision int NOT NULL,
    movement_id varchar, location_id varchar, balance_revision int, before_qty real, after_qty real,
    owner_scope varchar, owner_node_key varchar, inverse_command_id varchar)`,
  `CREATE TABLE inventory_event (id varchar PRIMARY KEY NOT NULL, command_id varchar NOT NULL, local_id varchar NOT NULL,
    item_id varchar NOT NULL, title varchar NOT NULL, quantity real, source_uri varchar NOT NULL, source_revision int NOT NULL,
    occurred_at datetime NOT NULL, delivered boolean NOT NULL DEFAULT 0)`,
] as const
