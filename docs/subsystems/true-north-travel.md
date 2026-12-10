# Travel

English | [中文](true-north-travel.zh.md)

Public itinerary, route, activity, purchase and preparation-action data. The [package reference](../../packages/true-north/true-north-travel/README.md) owns configuration, transactions, time semantics and retry requirements; the [Workflow consumer](../../packages/true-north/true-north-travel-workflow/README.md) owns cross-domain delivery.

Declarations retain their original JSDoc; [`verify-type-equiv`](../development.md#documenting-types-verbatim-ts-type-equiv) checks them against source.

- [Types](#types)
- [Cordis API](#cordis-surface)

<a id="types"></a>
## Types

### `TravelId`

```ts type-equiv
/** Opaque travel resource identity. */
type TravelId = Branded<'TrueNorthTravelId'>
```

### `TravelCommandId`

```ts type-equiv
/** Stable identity of one reviewed mutation and every unchanged retry. */
type TravelCommandId = Branded<'TrueNorthTravelCommandId'>
```

### `TravelEventId`

```ts type-equiv
/** Stable event identity committed with its owning mutation. */
type TravelEventId = Branded<'TrueNorthTravelEventId'>
```

### `TravelRecord`

```ts type-equiv
/** Committed resource metadata; timestamps are instants, itinerary times are naive local values. */
interface TravelRecord {
  id: TravelId
  createdAt: string
  updatedAt: string
  revision: number
}
```

### `TripStatus`

```ts type-equiv
/** Lifecycle of an itinerary independently of its component completion. */
type TripStatus = (typeof C.TRIP_STATUSES)[number]
```

### `LegMode`

```ts type-equiv
/** Transport mode recorded on one ordered route segment. */
type LegMode = (typeof C.LEG_MODES)[number]
```

### `LegStatus`

```ts type-equiv
/** Completion state of a transport segment. */
type LegStatus = (typeof C.LEG_STATUSES)[number]
```

### `ActivityKind`

```ts type-equiv
/** Activity category, including overnight stays. */
type ActivityKind = (typeof C.ACTIVITY_KINDS)[number]
```

### `ActivityStatus`

```ts type-equiv
/** Completion state of an activity or stay. */
type ActivityStatus = (typeof C.ACTIVITY_STATUSES)[number]
```

### `PurchaseKind`

```ts type-equiv
/** Purchase category selecting the available preparation templates. */
type PurchaseKind = (typeof C.PURCHASE_KINDS)[number]
```

### `ProcurementStatus`

```ts type-equiv
/** Progress of securing the planned purchase. */
type ProcurementStatus = (typeof C.PROCUREMENT_STATUSES)[number]
```

### `PaymentStatus`

```ts type-equiv
/** Estimated, paid or refunded purchase amount; payment requires explicit review. */
type PaymentStatus = (typeof C.PAYMENT_STATUSES)[number]
```

### `AccountingState`

```ts type-equiv
/** Relationship between a purchase and its external ledger entry. */
type AccountingState = (typeof C.ACCOUNTING_STATES)[number]
```

### `ActionStatus`

```ts type-equiv
/** Completion state of a preparation action. */
type ActionStatus = (typeof C.ACTION_STATUSES)[number]
```

### `ScheduleMode`

```ts type-equiv
/** Absolute local time or a relative itinerary anchor. */
type ScheduleMode = (typeof C.SCHEDULE_MODES)[number]
```

### `AnchorType`

```ts type-equiv
/** Kind of itinerary record supplying a relative due-time anchor. */
type AnchorType = (typeof C.ANCHOR_TYPES)[number]
```

### `AnchorPoint`

```ts type-equiv
/** Start or end time selected from a relative anchor. */
type AnchorPoint = (typeof C.ANCHOR_POINTS)[number]
```

### `CompletionEffect`

```ts type-equiv
/** Optional additional travel status changed when an action completes. */
type CompletionEffect = (typeof C.COMPLETION_EFFECTS)[number]
```

### `SyncState`

```ts type-equiv
/** Relationship between an action and its external task. */
type SyncState = (typeof C.SYNC_STATES)[number]
```

### `TripSpan`

```ts type-equiv
/** Route endpoints and local calendar times derived from the ordered transport legs. */
type TripSpan = {
  origin: string
  destination: string
  startAt: string
  endAt: string
}
```

### `TravelTrip`

```ts type-equiv
/** Committed itinerary metadata; its revision also changes when a child changes. */
type TravelTrip = TravelRecord & TripSpan & {
  title: string
  currency: string
  status: TripStatus
  notes?: string | undefined
  revision: number
}
```

### `TravelTripSummary`

```ts type-equiv
/** Itinerary metadata with aggregate procurement, completion and linked-amount counts. */
type TravelTripSummary = TravelTrip & {
  purchaseSecured: number
  purchaseTotal: number
  actionDone: number
  actionTotal: number
  linkedAmount: number
}
```

### `TravelLeg`

```ts type-equiv
/** An independently versioned transport segment within an ordered itinerary. */
type TravelLeg = TravelRecord & {
  tripId: TravelId
  sequence: number
  origin: string
  destination: string
  mode: LegMode
  departAt: string
  arriveAt: string
  status: LegStatus
  revision: number
}
```

### `TravelActivity`

```ts type-equiv
/** An activity or stay with optional route association and local calendar times. */
type TravelActivity = TravelRecord & {
  tripId: TravelId
  legId?: TravelId | undefined
  kind: ActivityKind
  title: string
  startAt?: string | undefined
  endAt?: string | undefined
  location?: string | undefined
  description?: string | undefined
  links: string[]
  sequence: number
  status: ActivityStatus
  revision: number
}
```

### `ActionDispatchSnapshot`

```ts type-equiv
/** Immutable task fields captured by a dispatch request for one action version. */
type ActionDispatchSnapshot = {
  title: string
  description?: string | undefined
  dueDate: string
  dueTime: string
  resourceUri: string
}
```

### `PurchasePostingSnapshot`

```ts type-equiv
/** Immutable paid-CNY fields captured by a posting request for one purchase version. */
type PurchasePostingSnapshot = {
  title: string
  amount: number
  currency: string
  occurredAt: string
  resourceUri: string
}
```

### `EffectSnapshot`

```ts type-equiv
/** Completion inverse values; persisted affected targets also retain their post-effect revision. */
type EffectSnapshot = {
  actionStatus: ActionStatus
  completedAt?: string | null | undefined
  activity?: {
    id: TravelId
    status: ActivityStatus
    revision?: number | undefined
  } | undefined
  leg?: {
    id: TravelId
    status: LegStatus
    revision?: number | undefined
  } | undefined
  purchase?: {
    id: TravelId
    procurementStatus: ProcurementStatus
    revision?: number | undefined
  } | undefined
}
```

### `TravelPurchase`

```ts type-equiv
/** Planned procurement, explicit payment and external ledger linkage for one itinerary. */
type TravelPurchase = TravelRecord & {
  tripId: TravelId
  legId?: TravelId | undefined
  activityId?: TravelId | undefined
  kind: PurchaseKind
  title: string
  provider?: string | undefined
  confirmationNo?: string | undefined
  orderBy?: string | undefined
  notes?: string | undefined
  amount?: number | undefined
  currency: string
  occurredAt?: string | undefined
  procurementStatus: ProcurementStatus
  paymentStatus: PaymentStatus
  accountingState: AccountingState
  externalUri?: string | undefined
  externalRevision?: string | undefined
  postingKey?: string | undefined
  postingSnapshot?: PurchasePostingSnapshot | undefined
  lastSyncError?: string | undefined
  revision: number
}
```

### `TravelAction`

```ts type-equiv
/** Preparation task with calculated local due time, completion inverse and external linkage. */
type TravelAction = TravelRecord & {
  tripId: TravelId
  legId?: TravelId | undefined
  activityId?: TravelId | undefined
  purchaseId?: TravelId | undefined
  title: string
  description?: string | undefined
  status: ActionStatus
  completedAt?: string | undefined
  scheduleMode: ScheduleMode
  absoluteDueAt?: string | undefined
  anchorType?: AnchorType | undefined
  anchorId?: TravelId | undefined
  anchorPoint?: AnchorPoint | undefined
  offsetMinutes?: number | undefined
  dueAt?: string | undefined
  completionEffect: CompletionEffect
  templateKey?: string | undefined
  externalUri?: string | undefined
  externalRevision?: string | undefined
  dispatchKey?: string | undefined
  dispatchSnapshot?: ActionDispatchSnapshot | undefined
  syncState: SyncState
  lastSyncError?: string | undefined
  effectSnapshot?: EffectSnapshot | undefined
  revision: number
}
```

### `TravelTripDetail`

```ts type-equiv
/** Complete committed itinerary aggregate; every child belongs to this itinerary. */
type TravelTripDetail = TravelTrip & {
  legs: TravelLeg[]
  activities: TravelActivity[]
  purchases: TravelPurchase[]
  actions: TravelAction[]
}
```

### `TravelDeletePreview`

```ts type-equiv
/** Dependent travel counts and external links displayed before aggregate deletion. */
type TravelDeletePreview = {
  legCount: number
  activityCount: number
  purchaseCount: number
  actionCount: number
  linkedExternalCount: number
}
```

### `DraftLeg`

```ts type-equiv
/** Transport draft; its stable key identifies references before durable IDs exist. */
type DraftLeg = {
  key?: string | undefined
  origin: string
  destination: string
  mode?: LegMode | undefined
  departAt: string
  arriveAt: string
  status?: LegStatus | undefined
}
```

### `DraftActivity`

```ts type-equiv
/** Activity draft referencing an optional transport draft key. */
type DraftActivity = {
  key?: string | undefined
  legKey?: string | undefined
  kind: ActivityKind
  title: string
  startAt?: string | undefined
  endAt?: string | undefined
  location?: string | undefined
  description?: string | undefined
  links?: string[] | undefined
  status?: ActivityStatus | undefined
}
```

### `DraftPurchase`

```ts type-equiv
/** Procurement draft; itinerary creation stores CNY and estimated payment status. */
type DraftPurchase = {
  key?: string | undefined
  legKey?: string | undefined
  activityKey?: string | undefined
  kind: PurchaseKind
  title: string
  provider?: string | undefined
  confirmationNo?: string | undefined
  orderBy?: string | undefined
  notes?: string | undefined
  amount?: number | undefined
  currency?: string | undefined
  occurredAt?: string | undefined
  procurementStatus?: ProcurementStatus | undefined
  paymentStatus?: PaymentStatus | undefined
}
```

### `DraftAction`

```ts type-equiv
/** Preparation draft with stable cross-draft references and local-time scheduling. */
type DraftAction = {
  key?: string | undefined
  legKey?: string | undefined
  activityKey?: string | undefined
  purchaseKey?: string | undefined
  title: string
  description?: string | undefined
  scheduleMode: ScheduleMode
  absoluteDueAt?: string | undefined
  anchorType?: AnchorType | undefined
  anchorKey?: string | undefined
  anchorPoint?: AnchorPoint | undefined
  offsetMinutes?: number | undefined
  completionEffect?: CompletionEffect | undefined
  templateKey?: string | undefined
}
```

### `TripInput`

```ts type-equiv
/** Complete itinerary proposal; creation validates all references before assigning durable IDs. */
type TripInput = {
  title: string
  currency?: string | undefined
  status?: TripStatus | undefined
  notes?: string | undefined
  legs: DraftLeg[]
  activities?: DraftActivity[] | undefined
  purchases?: DraftPurchase[] | undefined
  actions?: DraftAction[] | undefined
}
```

### `TripUpdate`

```ts type-equiv
/** Explicit itinerary metadata edits; route endpoints remain derived from transport legs. */
type TripUpdate = Partial<Pick<TravelTrip, 'title' | 'currency' | 'status' | 'notes'>>
```

### `LegInput`

```ts type-equiv
/** Reviewed transport fields for creating or replacing one segment. */
type LegInput = {
  origin: string
  destination: string
  mode: LegMode
  departAt: string
  arriveAt: string
  status?: LegStatus | undefined
}
```

### `ActivityInput`

```ts type-equiv
/** Reviewed activity fields referring only to committed records in the same itinerary. */
type ActivityInput = {
  legId?: TravelId | undefined
  kind: ActivityKind
  title: string
  startAt?: string | undefined
  endAt?: string | undefined
  location?: string | undefined
  description?: string | undefined
  links?: string[] | undefined
  status?: ActivityStatus | undefined
}
```

### `PurchaseInput`

```ts type-equiv
/** Reviewed procurement and payment fields; posting additionally requires paid CNY. */
type PurchaseInput = {
  legId?: TravelId | undefined
  activityId?: TravelId | undefined
  kind: PurchaseKind
  title: string
  provider?: string | undefined
  confirmationNo?: string | undefined
  orderBy?: string | undefined
  notes?: string | undefined
  amount?: number | undefined
  currency?: string | undefined
  occurredAt?: string | undefined
  procurementStatus?: ProcurementStatus | undefined
  paymentStatus?: PaymentStatus | undefined
}
```

### `ActionInput`

```ts type-equiv
/** Reviewed preparation fields; a purchase may retain its own activity or leg as derived completion context. */
type ActionInput = {
  legId?: TravelId | undefined
  activityId?: TravelId | undefined
  purchaseId?: TravelId | undefined
  title: string
  description?: string | undefined
  scheduleMode: ScheduleMode
  absoluteDueAt?: string | undefined
  anchorType?: AnchorType | undefined
  anchorId?: TravelId | undefined
  anchorPoint?: AnchorPoint | undefined
  offsetMinutes?: number | undefined
  completionEffect?: CompletionEffect | undefined
  templateKey?: string | undefined
}
```

### `TravelCommand`

```ts type-equiv
/** Every mutation carries the revision explicitly reviewed by its caller. */
type TravelCommand = {
  kind: 'createTrip'
  input: TripInput
} | {
  kind: 'updateTrip'
  id: TravelId
  expectedRevision: number
  input: TripUpdate
} | {
  kind: 'deleteTrip'
  id: TravelId
  expectedRevision: number
} | {
  kind: 'createLeg'
  tripId: TravelId
  expectedTripRevision: number
  input: LegInput
} | {
  kind: 'updateLeg'
  id: TravelId
  expectedRevision: number
  input: LegInput
} | {
  kind: 'moveLeg'
  id: TravelId
  expectedRevision: number
  direction: 'up' | 'down'
} | {
  kind: 'deleteLeg'
  id: TravelId
  expectedRevision: number
} | {
  kind: 'createActivity'
  tripId: TravelId
  expectedTripRevision: number
  input: ActivityInput
} | {
  kind: 'updateActivity'
  id: TravelId
  expectedRevision: number
  input: ActivityInput
} | {
  kind: 'moveActivity'
  id: TravelId
  expectedRevision: number
  direction: 'up' | 'down'
} | {
  kind: 'deleteActivity'
  id: TravelId
  expectedRevision: number
} | {
  kind: 'createPurchase'
  tripId: TravelId
  expectedTripRevision: number
  input: PurchaseInput
} | {
  kind: 'updatePurchase'
  id: TravelId
  expectedRevision: number
  input: PurchaseInput
} | {
  kind: 'deletePurchase'
  id: TravelId
  expectedRevision: number
} | {
  kind: 'applyPurchaseTemplates'
  id: TravelId
  expectedRevision: number
} | {
  kind: 'createAction'
  tripId: TravelId
  expectedTripRevision: number
  input: ActionInput
} | {
  kind: 'updateAction'
  id: TravelId
  expectedRevision: number
  input: ActionInput
} | {
  kind: 'deleteAction'
  id: TravelId
  expectedRevision: number
} | {
  kind: 'completeAction'
  id: TravelId
  expectedRevision: number
} | {
  kind: 'completeActionFromExternal'
  id: TravelId
  expectedRevision: number
  externalUri: string
  completedAt: string
} | {
  kind: 'restoreAction'
  id: TravelId
  expectedRevision: number
} | {
  kind: 'requestActionDispatch'
  id: TravelId
  expectedRevision: number
} | {
  kind: 'requestPurchasePosting'
  id: TravelId
  expectedRevision: number
} | {
  kind: 'recordExternalLink'
  target: 'actions' | 'purchases'
  id: TravelId
  expectedRevision: number
  externalUri: string
  externalRevision?: string
} | {
  kind: 'clearExternalLink'
  target: 'actions' | 'purchases'
  id: TravelId
  expectedRevision: number
}
```

### `TravelFailure`

```ts type-equiv
/** No-write decisions keep both aggregate and retry receipt unchanged. */
type TravelFailure = {
  status: 'rejected'
  code: 'validation' | 'idempotencyCollision' | 'linked' | 'anchor' | 'status' | 'limit'
  reason: string
} | {
  status: 'notFound'
  uri: string
} | {
  status: 'conflict'
  expectedRevision: number
  actualRevision: number
  resource: {
    uri: string
    revision: number
  }
}
```

### `TravelReceipt`

```ts type-equiv
/** Committed resource and JSON-compatible downstream output. */
interface TravelReceipt {
  status: 'applied' | 'noop'
  resource: {
    uri: string
    revision: number
  }
  output: Record<string, import('@deepseek-ai/dsh-util-values').JsonValue>
}
```

### `TravelCommandResult`

```ts type-equiv
/** Successful receipt or a no-write domain decision. */
type TravelCommandResult = TravelReceipt | TravelFailure
```

### `TravelSnapshot`

```ts type-equiv
/** Full, consistent itinerary aggregates and current UI limits. */
interface TravelSnapshot {
  trips: TravelTripDetail[]
  limits: {
    maxTripComponents: number
  }
}
```

### `TravelDomainEvent`

```ts type-equiv
/** Immutable travel fact retained until its Workflow consumer acknowledges delivery. */
interface TravelDomainEvent {
  id: TravelEventId
  commandId: TravelCommandId

  kind: 'tripCreated' | 'tripUpdated' | 'tripDeleted' | 'actionDispatchRequested' | 'purchasePostingRequested' | 'actionCompleted' | 'actionRestored' | 'externalLinkRecorded' | 'externalLinkCleared'
  resource: {
    uri: string
    revision: number
  }
  payload: Record<string, import('@deepseek-ai/dsh-util-values').JsonValue>
  occurredAt: string
}
```

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxtruenorthtravel--truenorthtravel"></a>

### `ctx.trueNorthTravel` — `TrueNorthTravel`

One lifecycle owner for travel data, queued transactions and change followers.

```ts cordis-catalog
/**
 * Read a consistent committed Travel view.
 * @returns complete committed itineraries with current component limits.
 */
@Remote snapshot(): Promise<T.TravelSnapshot>

/**
 * Read travel deletion counts without changing any resource.
 * @param id - Existing itinerary identity.
 * @returns dependent-resource and external-link counts before deletion, or absence.
 */
@Remote deletePreview(id: T.TravelId): Promise<T.TravelDeletePreview | null>

/**
 * Observe committed Travel replacements until cancellation or removal.
 * @param signal - Caller-owned cancellation.
 * @returns an initial committed snapshot and later replacements until cancellation or service removal.
 */
@Remote({ mode: 'stream' }) async *watch(signal: AbortSignal): AsyncIterable<T.TravelSnapshot>

/**
 * Apply one explicit decision; unchanged retries replay the committed receipt.
 * @param command - Human-confirmed form or Workflow command with exact reviewed versions.
 * @param commandId - Stable identity reused only with this exact command.
 * @returns an atomic receipt or a no-write rejection, missing resource or version conflict.
 */
@Remote execute(command: T.TravelCommand, commandId: T.TravelCommandId): Promise<T.TravelCommandResult>

/**
 * Observe committed changes without duplicating aggregate state.
 * @param listener - Coalescing wake-up callback; it must not throw or perform synchronous domain work.
 * @returns a disposer to remove before its consumer releases delivery resources.
 */
observeChanges(listener: () => void): () => void

/**
 * Read the oldest facts awaiting durable Workflow acceptance.
 * @returns the oldest unacknowledged domain facts, bounded by deployment policy.
 */
pendingEvents(): Promise<T.TravelDomainEvent[]>

/**
 * Mark an immutable fact delivered without deleting its history.
 * @param id - Immutable fact already accepted durably by its Workflow consumer.
 */
acknowledgeEvent(id: T.TravelEventId): Promise<void>
```

Source: [`packages/true-north/true-north-travel/src/index.ts`](../../packages/true-north/true-north-travel/src/index.ts)
<!-- END GENERATED cordis-surface -->
