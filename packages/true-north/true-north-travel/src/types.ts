/** Durable travel aggregates, schedules and cross-domain command receipts. */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type * as C from './catalog.ts'
/** Opaque travel resource identity. */
export type TravelId = Branded<'TrueNorthTravelId'>
/** Stable identity of one reviewed mutation and every unchanged retry. */
export type TravelCommandId = Branded<'TrueNorthTravelCommandId'>
/** Stable event identity committed with its owning mutation. */
export type TravelEventId = Branded<'TrueNorthTravelEventId'>
/** Committed resource metadata; timestamps are instants, itinerary times are naive local values. */
export interface TravelRecord {
  id: TravelId
  createdAt: string
  updatedAt: string
  revision: number
}
/** Lifecycle of an itinerary independently of its component completion. */
export type TripStatus = (typeof C.TRIP_STATUSES)[number]
/** Transport mode recorded on one ordered route segment. */
export type LegMode = (typeof C.LEG_MODES)[number]
/** Completion state of a transport segment. */
export type LegStatus = (typeof C.LEG_STATUSES)[number]
/** Activity category, including overnight stays. */
export type ActivityKind = (typeof C.ACTIVITY_KINDS)[number]
/** Completion state of an activity or stay. */
export type ActivityStatus = (typeof C.ACTIVITY_STATUSES)[number]
/** Purchase category selecting the available preparation templates. */
export type PurchaseKind = (typeof C.PURCHASE_KINDS)[number]
/** Progress of securing the planned purchase. */
export type ProcurementStatus = (typeof C.PROCUREMENT_STATUSES)[number]
/** Estimated, paid or refunded purchase amount; payment requires explicit review. */
export type PaymentStatus = (typeof C.PAYMENT_STATUSES)[number]
/** Relationship between a purchase and its external ledger entry. */
export type AccountingState = (typeof C.ACCOUNTING_STATES)[number]
/** Completion state of a preparation action. */
export type ActionStatus = (typeof C.ACTION_STATUSES)[number]
/** Absolute local time or a relative itinerary anchor. */
export type ScheduleMode = (typeof C.SCHEDULE_MODES)[number]
/** Kind of itinerary record supplying a relative due-time anchor. */
export type AnchorType = (typeof C.ANCHOR_TYPES)[number]
/** Start or end time selected from a relative anchor. */
export type AnchorPoint = (typeof C.ANCHOR_POINTS)[number]
/** Optional additional travel status changed when an action completes. */
export type CompletionEffect = (typeof C.COMPLETION_EFFECTS)[number]
/** Relationship between an action and its external task. */
export type SyncState = (typeof C.SYNC_STATES)[number]
/** Route endpoints and local calendar times derived from the ordered transport legs. */
export type TripSpan = {
  origin: string
  destination: string
  startAt: string
  endAt: string
}
/** Committed itinerary metadata; its revision also changes when a child changes. */
export type TravelTrip = TravelRecord & TripSpan & {
  title: string
  currency: string
  status: TripStatus
  notes?: string | undefined
  revision: number
}
/** Itinerary metadata with aggregate procurement, completion and linked-amount counts. */
export type TravelTripSummary = TravelTrip & {
  purchaseSecured: number
  purchaseTotal: number
  actionDone: number
  actionTotal: number
  linkedAmount: number
}
/** An independently versioned transport segment within an ordered itinerary. */
export type TravelLeg = TravelRecord & {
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
/** An activity or stay with optional route association and local calendar times. */
export type TravelActivity = TravelRecord & {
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
/** Immutable task fields captured by a dispatch request for one action version. */
export type ActionDispatchSnapshot = {
  title: string
  description?: string | undefined
  dueDate: string
  dueTime: string
  resourceUri: string
}
/** Immutable paid-CNY fields captured by a posting request for one purchase version. */
export type PurchasePostingSnapshot = {
  title: string
  amount: number
  currency: string
  occurredAt: string
  resourceUri: string
}
/** Completion inverse values; persisted affected targets also retain their post-effect revision. */
export type EffectSnapshot = {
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
/** Planned procurement, explicit payment and external ledger linkage for one itinerary. */
export type TravelPurchase = TravelRecord & {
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
/** Preparation task with calculated local due time, completion inverse and external linkage. */
export type TravelAction = TravelRecord & {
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
/** Complete committed itinerary aggregate; every child belongs to this itinerary. */
export type TravelTripDetail = TravelTrip & {
  legs: TravelLeg[]
  activities: TravelActivity[]
  purchases: TravelPurchase[]
  actions: TravelAction[]
}
/** Dependent travel counts and external links displayed before aggregate deletion. */
export type TravelDeletePreview = {
  legCount: number
  activityCount: number
  purchaseCount: number
  actionCount: number
  linkedExternalCount: number
}
/** Transport draft; its stable key identifies references before durable IDs exist. */
export type DraftLeg = {
  key?: string | undefined
  origin: string
  destination: string
  mode?: LegMode | undefined
  departAt: string
  arriveAt: string
  status?: LegStatus | undefined
}
/** Activity draft referencing an optional transport draft key. */
export type DraftActivity = {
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
/** Procurement draft; itinerary creation stores CNY and estimated payment status. */
export type DraftPurchase = {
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
/** Preparation draft with stable cross-draft references and local-time scheduling. */
export type DraftAction = {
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
/** Complete itinerary proposal; creation validates all references before assigning durable IDs. */
export type TripInput = {
  title: string
  currency?: string | undefined
  status?: TripStatus | undefined
  notes?: string | undefined
  legs: DraftLeg[]
  activities?: DraftActivity[] | undefined
  purchases?: DraftPurchase[] | undefined
  actions?: DraftAction[] | undefined
}
/** Explicit itinerary metadata edits; route endpoints remain derived from transport legs. */
export type TripUpdate = Partial<Pick<TravelTrip, 'title' | 'currency' | 'status' | 'notes'>>
/** Reviewed transport fields for creating or replacing one segment. */
export type LegInput = {
  origin: string
  destination: string
  mode: LegMode
  departAt: string
  arriveAt: string
  status?: LegStatus | undefined
}
/** Reviewed activity fields referring only to committed records in the same itinerary. */
export type ActivityInput = {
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
/** Reviewed procurement and payment fields; posting additionally requires paid CNY. */
export type PurchaseInput = {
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
/** Reviewed preparation fields; a purchase may retain its own activity or leg as derived completion context. */
export type ActionInput = {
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
/** Every mutation carries the revision explicitly reviewed by its caller. */
export type TravelCommand = {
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
/** No-write decisions keep both aggregate and retry receipt unchanged. */
export type TravelFailure = {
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
/** Committed resource and JSON-compatible downstream output. */
export interface TravelReceipt {
  status: 'applied' | 'noop'
  resource: {
    uri: string
    revision: number
  }
  output: Record<string, import('@deepseek-ai/dsh-util-values').JsonValue>
}
/** Successful receipt or a no-write domain decision. */
export type TravelCommandResult = TravelReceipt | TravelFailure
/** Full, consistent itinerary aggregates and current UI limits. */
export interface TravelSnapshot {
  trips: TravelTripDetail[]
  limits: {
    maxTripComponents: number
  }
}
/** Immutable travel fact retained until its Workflow consumer acknowledges delivery. */
export interface TravelDomainEvent {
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
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Invalid product-owned database path. */
    'travel/configuration': Record<string, never>
    /** The fresh Travel database uses an unsupported schema generation. */
    'travel/schema-version': Record<string, never>
    /** Travel is stopping and cannot admit work. */
    'travel/closed': Record<string, never>
    /** A stable command identity is required. */
    'travel/invalid-request': Record<string, never>
    /** Storage failed; retain exact input and identity when retrying. */
    'travel/storage': Record<string, never>
  }
}
