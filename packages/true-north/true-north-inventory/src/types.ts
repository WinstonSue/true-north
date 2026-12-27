/** Local household inventory and command receipts. */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Identity of a stored physical item. */
export type InventoryItemId = Branded<'TrueNorthInventoryItemId'>
/** Identity of a storage location. */
export type InventoryLocationId = Branded<'TrueNorthInventoryLocationId'>
/** Identity of an immutable stock movement. */
export type InventoryMovementId = Branded<'TrueNorthInventoryMovementId'>
/** Retry identity retained by the caller until its command settles. */
export type InventoryCommandId = Branded<'TrueNorthInventoryCommandId'>
/** Durable identity of a source inventory fact. */
export type InventoryEventId = Branded<'TrueNorthInventoryEventId'>
/** Native orchestration scope supplied only by the owning same-process adapter. */
export type InventoryEffectOwnerId = Branded<'TrueNorthInventoryEffectOwnerId'>
/** Exact native execution node that owns a forward effect and its paired inverse. */
export interface InventoryEffectOwner {
  scope: InventoryEffectOwnerId
  nodeKey: string
}
/** Supported quantity changes. */
export type MovementType = 'inbound' | 'outbound' | 'adjust'

/** Shared fields of editable local records. */
export interface InventoryRecord {
  createdAt: string
  updatedAt: string
  revision: number
}

/** An item and its stock aggregated across active locations. */
export interface InventoryItem extends InventoryRecord {
  id: InventoryItemId
  name: string
  category: string | null
  unit: string
  minStock: number | null
  targetStock: number | null
  note: string | null
  archived: boolean
  totalQuantity: number
  restockQuantity: number
  lowStock: boolean
}

/** Named storage location, optionally nested beneath another location. */
export interface InventoryLocation extends InventoryRecord {
  id: InventoryLocationId
  name: string
  parentId: InventoryLocationId | null
  note: string | null
}

/** Current quantity and concurrency revision at one location. */
export interface InventoryBalance {
  itemId: InventoryItemId
  locationId: InventoryLocationId
  quantity: number
  revision: number
}

/** Immutable before/after receipt of a stock change. */
export interface InventoryMovement {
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
  occurredAt: string
  /** Null identifies a movement committed before receipt ownership was recorded. */
  commandId: InventoryCommandId | null
  reversesMovementId: InventoryMovementId | null
  itemRevision: number | null
  balanceRevision: number | null
}

/** Consistent committed inventory used by the native page. */
export interface InventorySnapshot {
  /** Older servers support only single-location movements. */
  canTransfer?: boolean
  items: InventoryItem[]
  locations: InventoryLocation[]
  balances: InventoryBalance[]
  movements: InventoryMovement[]
}

/** New item fields; omitted initial quantity creates no movement. */
export interface CreateItemInput {
  name: string
  category?: string
  unit?: string
  minStock?: number
  targetStock?: number
  note?: string
  quantity?: number
  locationId?: InventoryLocationId
  locationName?: string
}

/** Changed item fields; null clears an optional value, omission preserves it. */
export interface UpdateItemInput {
  name?: string
  category?: string | null
  unit?: string
  minStock?: number | null
  targetStock?: number | null
  note?: string | null
  archived?: boolean
}

/** New storage location. */
export interface CreateLocationInput {
  name: string
  parentId?: InventoryLocationId
  note?: string
}

/** Changed location fields; null removes the parent or note. */
export interface UpdateLocationInput {
  name?: string
  parentId?: InventoryLocationId | null
  note?: string | null
}

/** Mutations shared by user forms and the business Workflow executor. */
export type InventoryCommand =
  | { kind:'transferStock'; itemId:InventoryItemId; from:InventoryLocationId; to:InventoryLocationId; quantity:number; fromRevision:number; toRevision:number }
  | { kind: 'createItem'; input: CreateItemInput }
  | { kind: 'compensateItem'; id: InventoryItemId; expectedRevision: number }
  | { kind: 'compensateMovement'; id: InventoryMovementId; expectedRevision: number }
  | { kind: 'updateItem'; id: InventoryItemId; expectedRevision: number; input: UpdateItemInput }
  | { kind: 'createLocation'; input: CreateLocationInput }
  | { kind: 'updateLocation'; id: InventoryLocationId; expectedRevision: number; input: UpdateLocationInput }
  | { kind: 'deleteLocation'; id: InventoryLocationId; expectedRevision: number }
  | {
    kind: 'recordMovement'
    itemId: InventoryItemId
    locationId?: InventoryLocationId
    locationName?: string
    type: MovementType
    quantity?: number
    targetQuantity?: number
    note?: string
    /** Omission accepts the latest stock; an absent balance has revision zero. */
    expectedRevision?: number
  }

/** Retryable business rejection; no business changes or receipt are committed. */
export type InventoryFailure =
  | { status: 'notFound'; collection: 'items' | 'locations'; id: string }
  | { status: 'conflict'; expectedRevision: number; actualRevision: number }
  | {
    status: 'rejected'
    code:
        | 'nameRequired'
        | 'invalidQuantity'
        | 'insufficientStock'
        | 'archived'
        | 'locationOccupied'
        | 'locationHasChildren'
        | 'locationCycle'
        | 'idempotencyCollision'
        | 'notCompensatable'
  }

/** Committed mutation or replay, with output usable by downstream Workflow nodes. */
export interface InventoryReceipt {
  status: 'applied' | 'noop'
  resource: { uri: string; revision: number }
  output: { id: string; name?: string; itemId?: InventoryItemId; afterQty?: number }
}

/** Business decisions are separate from transport and database failures. */
export type InventoryCommandResult = InventoryReceipt | InventoryFailure

/** A source fact remains pending until the native Workflow store durably accepts it. */
export interface InventoryDomainEvent {
  id: InventoryEventId
  commandId: InventoryCommandId
  localId: 'itemCreated' | 'itemUpdated' | 'stockInbound' | 'stockOutbound' | 'stockAdjusted'
  occurredAt: string
  itemId: InventoryItemId
  title: string
  quantity: number | null
  source: { uri: string; revision: number }
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Invalid local inventory storage configuration. */
    'inventory/configuration': Record<string, never>
    /** The database belongs to an unsupported schema generation. */
    'inventory/schema-version': Record<string, never>
    /** The inventory plugin is stopping. */
    'inventory/closed': Record<string, never>
    /** The caller omitted the retry identity. */
    'inventory/invalid-request': Record<string, never>
    /** Storage failed; a retry must retain the same command identity. */
    'inventory/storage': Record<string, never>
  }
}
