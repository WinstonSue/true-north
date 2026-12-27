# Personal inventory

English | [中文](true-north-inventory.zh.md)

Item, location, balance, movement and command types. The [package reference](../../packages/true-north/true-north-inventory/README.md) owns transactional updates and durable retry receipts.

Declarations retain their original JSDoc; [`verify-type-equiv`](../development.md#documenting-types-verbatim-ts-type-equiv) checks them against source.

- [Types](#types)
- [Cordis API](#cordis-surface)

<a id="types"></a>
## Types

### `InventoryItemId`

```ts type-equiv
/** Identity of a stored physical item. */
type InventoryItemId = Branded<'TrueNorthInventoryItemId'>
```

### `InventoryLocationId`

```ts type-equiv
/** Identity of a storage location. */
type InventoryLocationId = Branded<'TrueNorthInventoryLocationId'>
```

### `InventoryMovementId`

```ts type-equiv
/** Identity of an immutable stock movement. */
type InventoryMovementId = Branded<'TrueNorthInventoryMovementId'>
```

### `InventoryCommandId`

```ts type-equiv
/** Retry identity retained by the caller until its command settles. */
type InventoryCommandId = Branded<'TrueNorthInventoryCommandId'>
```

### `InventoryEventId`

```ts type-equiv
/** Durable identity of a source inventory fact. */
type InventoryEventId = Branded<'TrueNorthInventoryEventId'>
```

### `InventoryEffectOwnerId`

```ts type-equiv
/** Native orchestration scope supplied only by the owning same-process adapter. */
type InventoryEffectOwnerId = Branded<'TrueNorthInventoryEffectOwnerId'>
```

### `InventoryEffectOwner`

```ts type-equiv
/** Exact native execution node that owns a forward effect and its paired inverse. */
interface InventoryEffectOwner {
  scope: InventoryEffectOwnerId
  nodeKey: string
}
```

### `MovementType`

```ts type-equiv
/** Supported quantity changes. */
type MovementType = 'inbound' | 'outbound' | 'adjust'
```

### `InventoryRecord`

```ts type-equiv
/** Shared fields of editable local records. */
interface InventoryRecord {
  createdAt: string
  updatedAt: string
  revision: number
}
```

### `InventoryItem`

```ts type-equiv
/** An item and its stock aggregated across active locations. */
interface InventoryItem extends InventoryRecord {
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
```

### `InventoryLocation`

```ts type-equiv
/** Named storage location, optionally nested beneath another location. */
interface InventoryLocation extends InventoryRecord {
  id: InventoryLocationId
  name: string
  parentId: InventoryLocationId | null
  note: string | null
}
```

### `InventoryBalance`

```ts type-equiv
/** Current quantity and concurrency revision at one location. */
interface InventoryBalance {
  itemId: InventoryItemId
  locationId: InventoryLocationId
  quantity: number
  revision: number
}
```

### `InventoryMovement`

```ts type-equiv
/** Immutable before/after receipt of a stock change. */
interface InventoryMovement {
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
```

### `InventorySnapshot`

```ts type-equiv
/** Consistent committed inventory used by the native page. */
interface InventorySnapshot {
  /** Older servers support only single-location movements. */
  canTransfer?: boolean
  items: InventoryItem[]
  locations: InventoryLocation[]
  balances: InventoryBalance[]
  movements: InventoryMovement[]
}
```

### `CreateItemInput`

```ts type-equiv
/** New item fields; omitted initial quantity creates no movement. */
interface CreateItemInput {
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
```

### `UpdateItemInput`

```ts type-equiv
/** Changed item fields; null clears an optional value, omission preserves it. */
interface UpdateItemInput {
  name?: string
  category?: string | null
  unit?: string
  minStock?: number | null
  targetStock?: number | null
  note?: string | null
  archived?: boolean
}
```

### `CreateLocationInput`

```ts type-equiv
/** New storage location. */
interface CreateLocationInput {
  name: string
  parentId?: InventoryLocationId
  note?: string
}
```

### `UpdateLocationInput`

```ts type-equiv
/** Changed location fields; null removes the parent or note. */
interface UpdateLocationInput {
  name?: string
  parentId?: InventoryLocationId | null
  note?: string | null
}
```

### `InventoryCommand`

```ts type-equiv
/** Mutations shared by user forms and the business Workflow executor. */
type InventoryCommand =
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
```

### `InventoryFailure`

```ts type-equiv
/** Retryable business rejection; no business changes or receipt are committed. */
type InventoryFailure =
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
```

### `InventoryReceipt`

```ts type-equiv
/** Committed mutation or replay, with output usable by downstream Workflow nodes. */
interface InventoryReceipt {
  status: 'applied' | 'noop'
  resource: { uri: string; revision: number }
  output: { id: string; name?: string; itemId?: InventoryItemId; afterQty?: number }
}
```

### `InventoryCommandResult`

```ts type-equiv
/** Business decisions are separate from transport and database failures. */
type InventoryCommandResult = InventoryReceipt | InventoryFailure
```

### `InventoryDomainEvent`

```ts type-equiv
/** A source fact remains pending until the native Workflow store durably accepts it. */
interface InventoryDomainEvent {
  id: InventoryEventId
  commandId: InventoryCommandId
  localId: 'itemCreated' | 'itemUpdated' | 'stockInbound' | 'stockOutbound' | 'stockAdjusted'
  occurredAt: string
  itemId: InventoryItemId
  title: string
  quantity: number | null
  source: { uri: string; revision: number }
}
```

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxtruenorthinventory--truenorthinventory"></a>

### `ctx.trueNorthInventory` — `TrueNorthInventory`

Inventory mutations and summary streams inside the native DSH runtime.

```ts cordis-catalog
/**
 * Read committed items, locations, current balances and immutable movement history.
 * @returns a consistent inventory snapshot, including archived items.
 */
@Remote async snapshot(): Promise<InventorySnapshot>

/**
 * Follow committed inventory without exposing intermediate transaction state.
 * @param signal - Caller-owned stream cancellation.
 * @returns initial snapshot followed by successful mutations, until cancellation or unload.
 */
@Remote({ mode: 'stream' }) async *watch(signal: AbortSignal): AsyncIterable<InventorySnapshot>

/**
 * Apply an explicitly confirmed mutation with its durable retry identity.
 * @param command - Requested item, location or stock change.
 * @param commandId - Nonempty identity reused for retries of exactly this command.
 * @returns an atomic receipt, idempotent replay, or business rejection with no committed changes.
 */
@Remote async execute(command: InventoryCommand, commandId: InventoryCommandId): Promise<InventoryCommandResult>

/**
 * Apply a code-owned Workflow effect without exposing plan authority over the wire.
 * @param command - Validated forward or paired inverse mutation.
 * @param commandId - Stable native action retry identity.
 * @param owner - Actual native Workflow plan and authored node, or null for an ordinary action.
 * @returns the atomic domain receipt or a no-write business decision.
 */
executeOwned( command: InventoryCommand, commandId: InventoryCommandId, owner: InventoryEffectOwner | null, ): Promise<InventoryCommandResult>

/**
 * Observe committed changes to wake a source-outbox consumer.
 * @param listener - Coalesced consumer wakeup after commit.
 * @returns disposer to release before draining the consumer.
 */
observeChanges(listener: () => void): () => void

/**
 * Read committed source facts in durable insertion order.
 * @param limit - Positive bounded batch size chosen by the native consumer.
 * @returns pending facts that retain their original identities and occurrence times.
 */
pendingEvents(limit: number): Promise<InventoryDomainEvent[]>

/**
 * Mark a source fact delivered after durable Workflow acceptance.
 * @param id - Fact accepted durably by Workflow.
 * @returns whether this acknowledgement changed a pending fact.
 */
acknowledgeEvent(id: InventoryEventId): Promise<boolean>
```

Source: [`packages/true-north/true-north-inventory/src/index.ts`](../../packages/true-north/true-north-inventory/src/index.ts)
<!-- END GENERATED cordis-surface -->
