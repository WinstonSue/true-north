/** Closed JSON decoders for fresh Travel storage and model-authored trip drafts. */
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type * as T from './types.ts'
import * as C from './catalog.ts'
import { prepareTripDraft } from './domain.ts'
const id = z.string().min(1).transform(brandString<T.TravelId>)
const optionalText = z.string().optional()
const record = { id, createdAt: z.string(), updatedAt: z.string(), revision: z.number().int().positive() }
const span = { origin: z.string(), destination: z.string(), startAt: z.string(), endAt: z.string() }
const draftLeg = z.object({
  key: optionalText,
  origin: z.string(),
  destination: z.string(),
  mode: z.enum(C.LEG_MODES).optional(),
  departAt: z.string(),
  arriveAt: z.string(),
  status: z.enum(C.LEG_STATUSES).optional(),
}).strict()
const draftActivity = z.object({
  key: optionalText,
  legKey: optionalText,
  kind: z.enum(C.ACTIVITY_KINDS),
  title: z.string(),
  startAt: optionalText,
  endAt: optionalText,
  location: optionalText,
  description: optionalText,
  links: z.array(z.string()).optional(),
  status: z.enum(C.ACTIVITY_STATUSES).optional(),
}).strict()
const draftPurchase = z.object({
  key: optionalText,
  legKey: optionalText,
  activityKey: optionalText,
  kind: z.enum(C.PURCHASE_KINDS),
  title: z.string(),
  provider: optionalText,
  confirmationNo: optionalText,
  orderBy: optionalText,
  notes: optionalText,
  amount: z.number().optional(),
  currency: optionalText,
  occurredAt: optionalText,
  procurementStatus: z.enum(C.PROCUREMENT_STATUSES).optional(),
  paymentStatus: z.enum(C.PAYMENT_STATUSES).optional(),
}).strict()
const draftAction = z.object({
  key: optionalText,
  legKey: optionalText,
  activityKey: optionalText,
  purchaseKey: optionalText,
  title: z.string(),
  description: optionalText,
  scheduleMode: z.enum(C.SCHEDULE_MODES),
  absoluteDueAt: optionalText,
  anchorType: z.enum(C.ANCHOR_TYPES).optional(),
  anchorKey: optionalText,
  anchorPoint: z.enum(C.ANCHOR_POINTS).optional(),
  offsetMinutes: z.number().int().optional(),
  completionEffect: z.enum(C.COMPLETION_EFFECTS).optional(),
  templateKey: optionalText,
}).strict()
/** Validate one complete model-authored trip; domain validation resolves anchors and local dates. */
export const tripInputSchema: z.ZodType<T.TripInput> = z.object({
  title: z.string(),
  currency: optionalText,
  status: z.enum(C.TRIP_STATUSES).optional(),
  notes: optionalText,
  legs: z.array(draftLeg),
  activities: z.array(draftActivity).optional(),
  purchases: z.array(draftPurchase).optional(),
  actions: z.array(draftAction).optional(),
}).strict().superRefine((input, context) => {
  const prepared = prepareTripDraft(input)
  if (!prepared.ok)
    context.addIssue({
      code: 'custom',
      message: prepared.reason,
    })
})
const leg = z.object({
  ...record,
  tripId: id,
  sequence: z.number().int().nonnegative(),
  origin: z.string(),
  destination: z.string(),
  mode: z.enum(C.LEG_MODES),
  departAt: z.string(),
  arriveAt: z.string(),
  status: z.enum(C.LEG_STATUSES),
}).strict()
const activity = z.object({
  ...record,
  tripId: id,
  legId: id.optional(),
  kind: z.enum(C.ACTIVITY_KINDS),
  title: z.string(),
  startAt: optionalText,
  endAt: optionalText,
  location: optionalText,
  description: optionalText,
  links: z.array(z.string()),
  sequence: z.number().int().nonnegative(),
  status: z.enum(C.ACTIVITY_STATUSES),
}).strict()
const dispatch = z.object({
  title: z.string(),
  description: optionalText,
  dueDate: z.string(),
  dueTime: z.string(),
  resourceUri: z.string(),
}).strict()
const posting = z.object({
  title: z.string(),
  amount: z.number().positive(),
  currency: z.literal(C.TRAVEL_CURRENCY),
  occurredAt: z.string(),
  resourceUri: z.string(),
}).strict()
const effect = z.object({
  actionStatus: z.enum(C.ACTION_STATUSES),
  completedAt: z.string().nullable().optional(),
  activity: z.object({
    id,
    status: z.enum(C.ACTIVITY_STATUSES),
    revision: z.number().int().positive(),
  }).strict().optional(),
  leg: z.object({
    id,
    status: z.enum(C.LEG_STATUSES),
    revision: z.number().int().positive(),
  }).strict().optional(),
  purchase: z.object({
    id,
    procurementStatus: z.enum(C.PROCUREMENT_STATUSES),
    revision: z.number().int().positive(),
  }).strict().optional(),
}).strict()
const purchase = z.object({
  ...record,
  tripId: id,
  legId: id.optional(),
  activityId: id.optional(),
  kind: z.enum(C.PURCHASE_KINDS),
  title: z.string(),
  provider: optionalText,
  confirmationNo: optionalText,
  orderBy: optionalText,
  notes: optionalText,
  amount: z.number().positive().optional(),
  currency: z.literal(C.TRAVEL_CURRENCY),
  occurredAt: optionalText,
  procurementStatus: z.enum(C.PROCUREMENT_STATUSES),
  paymentStatus: z.enum(C.PAYMENT_STATUSES),
  accountingState: z.enum(C.ACCOUNTING_STATES),
  externalUri: optionalText,
  externalRevision: optionalText,
  postingKey: optionalText,
  postingSnapshot: posting.optional(),
  lastSyncError: optionalText,
}).strict()
const action = z.object({
  ...record,
  tripId: id,
  legId: id.optional(),
  activityId: id.optional(),
  purchaseId: id.optional(),
  title: z.string(),
  description: optionalText,
  status: z.enum(C.ACTION_STATUSES),
  completedAt: optionalText,
  scheduleMode: z.enum(C.SCHEDULE_MODES),
  absoluteDueAt: optionalText,
  anchorType: z.enum(C.ANCHOR_TYPES).optional(),
  anchorId: id.optional(),
  anchorPoint: z.enum(C.ANCHOR_POINTS).optional(),
  offsetMinutes: z.number().int().optional(),
  dueAt: optionalText,
  completionEffect: z.enum(C.COMPLETION_EFFECTS),
  templateKey: optionalText,
  externalUri: optionalText,
  externalRevision: optionalText,
  dispatchKey: optionalText,
  dispatchSnapshot: dispatch.optional(),
  syncState: z.enum(C.SYNC_STATES),
  lastSyncError: optionalText,
  effectSnapshot: effect.optional(),
}).strict()
/** Validate a complete aggregate before exposing it or storing it. */
export const tripSchema: z.ZodType<T.TravelTripDetail> = z.object({
  ...record,
  ...span,
  title: z.string(),
  currency: z.literal(C.TRAVEL_CURRENCY),
  status: z.enum(C.TRIP_STATUSES),
  notes: optionalText,
  legs: z.array(leg),
  activities: z.array(activity),
  purchases: z.array(purchase),
  actions: z.array(action),
}).strict().superRefine((trip, context) => {
  const ids = new Set<T.TravelId>([trip.id])
  for (const child of [...trip.legs, ...trip.activities, ...trip.purchases, ...trip.actions]) {
    if (child.tripId !== trip.id || ids.has(child.id)) {
      context.addIssue({ code: 'custom', message: 'Travel aggregate identity or ownership is inconsistent' })
    }
    ids.add(child.id)
  }
  for (const row of trip.actions) {
    if (row.dispatchSnapshot && row.dispatchSnapshot.resourceUri !== `tn://travel/actions/${encodeURIComponent(row.id)}`)
      context.addIssue({ code: 'custom', message: 'Dispatch snapshot names a different travel action' })
  }
  for (const row of trip.purchases) {
    if (row.postingSnapshot && row.postingSnapshot.resourceUri !== `tn://travel/purchases/${encodeURIComponent(row.id)}`)
      context.addIssue({ code: 'custom', message: 'Posting snapshot names a different travel purchase' })
  }
  const checked = prepareTripDraft({
    ...trip,
    legs: trip.legs.map(row => ({ ...row, key: row.id })),
    activities: trip.activities.map(row => ({ ...row, key: row.id, legKey: row.legId })),
    purchases: trip.purchases.map(row => ({ ...row, key: row.id, legKey: row.legId, activityKey: row.activityId })),
    actions: trip.actions.map(row => ({
      ...row, legKey: row.legId, activityKey: row.activityId, purchaseKey: row.purchaseId, anchorKey: row.anchorId,
    })),
  })
  if (!checked.ok) context.addIssue({ code: 'custom', message: checked.reason })
})
const jsonObject = z.record(z.string(), z.json())
const resource = z.object({ uri: z.string(), revision: z.number().int().positive() }).strict()
/** Successful transaction receipt; unsuccessful decisions never enter receipt storage. */
export const receiptSchema: z.ZodType<T.TravelReceipt> = z.object({
  status: z.enum([
    'applied',
    'noop',
  ]),
  resource,
  output: jsonObject,
}).strict()
/** Immutable fact for durable Workflow delivery. */
export const eventSchema: z.ZodType<T.TravelDomainEvent> = z.object({
  id: z.string().min(1).transform(brandString<T.TravelEventId>),
  commandId: z.string().min(1).transform(brandString<T.TravelCommandId>),
  kind: z.enum([
    'tripCreated',
    'tripUpdated',
    'tripDeleted',
    'actionDispatchRequested',
    'purchasePostingRequested',
    'actionCompleted',
    'actionRestored',
    'externalLinkRecorded',
    'externalLinkCleared',
  ]),
  resource,
  payload: jsonObject,
  occurredAt: z.string(),
}).strict()
