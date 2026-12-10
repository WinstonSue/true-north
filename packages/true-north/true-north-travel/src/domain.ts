/** Aggregate validation, anchor recalculation and reversible completion decisions. */
import type {
  TravelId,
  ActionStatus,
  ActivityKind,
  ActivityStatus,
  AnchorPoint,
  AnchorType,
  CompletionEffect,
  TripInput,
  DraftAction,
  EffectSnapshot,
  LegMode,
  LegStatus,
  ProcurementStatus,
  PurchaseKind,
  PurchasePostingSnapshot,
  TravelAction,
} from './types.ts'
import {
  ACTIVITY_KINDS,
  ACTIVITY_STATUSES,
  ANCHOR_POINTS,
  ANCHOR_TYPES,
  COMPLETION_EFFECTS,
  LEG_MODES,
  LEG_STATUSES,
  PAYMENT_STATUSES,
  PROCUREMENT_STATUSES,
  PURCHASE_KINDS,
  SCHEDULE_MODES,
  TRAVEL_CURRENCY,
  TRIP_STATUSES,
} from './catalog.ts'
import {
  assertOrdered,
  calendarDay,
  computeDueAt,
  naiveInsideTrip,
  toStoredInstant,
  type InstantAnchor,
  type TripSpan,
} from './schedule.ts'
/** Validated transport draft with an explicit reference key and order. */
export type PreparedLeg = {
  key: string
  origin: string
  destination: string
  mode: LegMode
  departAt: string
  arriveAt: string
  status: LegStatus
  sequence: number
}
/** Validated activity draft with normalized optional fields. */
export type PreparedActivity = {
  key: string
  legKey?: string | undefined
  kind: ActivityKind
  title: string
  startAt?: string | undefined
  endAt?: string | undefined
  location?: string | undefined
  description?: string | undefined
  links: string[]
  status: ActivityStatus
  sequence: number
}
/** Validated CNY procurement draft with estimated payment status. */
export type PreparedPurchase = {
  key: string
  legKey?: string | undefined
  activityKey?: string | undefined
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
  paymentStatus: 'estimated'
}
/** Validated preparation draft with a resolved local due time. */
export type PreparedAction = {
  title: string
  description?: string | undefined
  legKey?: string | undefined
  activityKey?: string | undefined
  purchaseKey?: string | undefined
  scheduleMode: 'absolute' | 'relative'
  absoluteDueAt?: string | undefined
  anchorType?: AnchorType | undefined
  anchorKey?: string | undefined
  anchorPoint?: AnchorPoint | undefined
  offsetMinutes?: number | undefined
  dueAt: string
  completionEffect: CompletionEffect
  templateKey?: string | undefined
}
/** Normalized complete itinerary draft ready for durable ID assignment. */
export type PreparedTrip = {
  title: string
  currency: string
  status: (typeof TRIP_STATUSES)[number]
  notes?: string | undefined
  origin: string
  destination: string
  startAt: string
  endAt: string
  legs: PreparedLeg[]
  activities: PreparedActivity[]
  purchases: PreparedPurchase[]
  actions: PreparedAction[]
}
/** Ordered transport fields from which the itinerary interval is derived. */
export type TripLegSpan = {
  sequence: number
  origin: string
  destination: string
  departAt: string
  arriveAt: string
}
function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback
}
function clean(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}
/**
 * Derive itinerary endpoints from transport sequence order.
 * @param legs - Transport values and their explicit sequence.
 * @returns first departure and last arrival, or null without transport.
 */
export function deriveTripSpan(legs: TripLegSpan[]): {
  origin: string
  destination: string
  startAt: string
  endAt: string
} | null {
  const ordered = [...legs].sort((left, right) => left.sequence - right.sequence)
  const first = ordered[0]
  const last = ordered[ordered.length - 1]
  if (!first || !last)
    return null
  return {
    origin: first.origin,
    destination: last.destination,
    startAt: first.departAt,
    endAt: last.arriveAt,
  }
}
/**
 * Validate and normalize a complete itinerary before assigning durable IDs.
 * @param input - Reviewed draft values with stable cross-draft keys.
 * @returns the complete prepared aggregate or a localized rejection reason.
 */
export function prepareTripDraft(input: TripInput): {
  ok: true
  value: PreparedTrip
} | {
  ok: false
  reason: string
} {
  const title = clean(input.title)
  if (!title)
    return { ok: false, reason: 'travel.error.title' }
  if (!input.legs.length)
    return { ok: false, reason: 'travel.error.leg' }
  const legs: PreparedLeg[] = []
  const legKeys = new Set<string>()
  for (const [index, leg] of input.legs.entries()) {
    const origin = clean(leg.origin)
    const destination = clean(leg.destination)
    if (!origin || !destination)
      return { ok: false, reason: 'travel.error.place' }
    const departAt = toStoredInstant(leg.departAt)
    const arriveAt = toStoredInstant(leg.arriveAt)
    if (!departAt || !arriveAt)
      return { ok: false, reason: 'travel.error.date' }
    const rangeError = assertOrdered(departAt, arriveAt)
    if (rangeError)
      return { ok: false, reason: rangeError }
    if (leg.mode && !LEG_MODES.includes(leg.mode))
      return { ok: false, reason: 'travel.error.kind' }
    const key = clean(leg.key) || `leg-${index + 1}`
    if (legKeys.has(key))
      return { ok: false, reason: 'travel.error.duplicate' }
    legKeys.add(key)
    legs.push({
      key,
      origin,
      destination,
      mode: oneOf(leg.mode, LEG_MODES, 'other'),
      departAt,
      arriveAt,
      status: oneOf(leg.status, LEG_STATUSES, 'planned'),
      sequence: index,
    })
  }
  const span = deriveTripSpan(legs)
  if (!span)
    return { ok: false, reason: 'travel.error.leg' }
  const trip: TripSpan = span
  const activities: PreparedActivity[] = []
  const activityKeys = new Set<string>()
  for (const [index, activity] of (input.activities || []).entries()) {
    const activityTitle = clean(activity.title)
    if (!activityTitle)
      return { ok: false, reason: 'travel.error.title' }
    if (!ACTIVITY_KINDS.includes(activity.kind))
      return { ok: false, reason: 'travel.error.kind' }
    if (activity.legKey && !legKeys.has(activity.legKey))
      return { ok: false, reason: 'travel.error.anchor' }
    const startAt = toStoredInstant(activity.startAt)
    const endAt = toStoredInstant(activity.endAt)
    if (activity.startAt && !startAt)
      return { ok: false, reason: 'travel.error.date' }
    if (activity.endAt && !endAt)
      return { ok: false, reason: 'travel.error.date' }
    const startOutside = naiveInsideTrip(startAt, trip)
    if (startOutside)
      return { ok: false, reason: startOutside }
    if (endAt) {
      if (activity.kind === 'stay') {
        const endDay = calendarDay(endAt)
        const startDay = startAt ? calendarDay(startAt) : calendarDay(trip.startAt)
        if (!endDay || !startDay)
          return { ok: false, reason: 'travel.error.date' }
        if (endDay < startDay || endDay < (calendarDay(trip.startAt) || ''))
          return { ok: false, reason: 'travel.error.range' }
      }
      else {
        const outside = naiveInsideTrip(endAt, trip)
        if (outside)
          return { ok: false, reason: outside }
      }
      if (startAt && assertOrdered(startAt, endAt))
        return { ok: false, reason: 'travel.error.range' }
    }
    const key = clean(activity.key) || `activity-${index + 1}`
    if (activityKeys.has(key))
      return { ok: false, reason: 'travel.error.duplicate' }
    activityKeys.add(key)
    activities.push({
      key,
      legKey: clean(activity.legKey),
      kind: activity.kind,
      title: activityTitle,
      startAt,
      endAt,
      location: clean(activity.location),
      description: clean(activity.description),
      links: (activity.links || []).map(link => link.trim()).filter(Boolean),
      status: oneOf(activity.status, ACTIVITY_STATUSES, 'planned'),
      sequence: index,
    })
  }
  const purchases: PreparedPurchase[] = []
  const purchaseKeys = new Set<string>()
  for (const [index, purchase] of (input.purchases || []).entries()) {
    const purchaseTitle = clean(purchase.title)
    if (!purchaseTitle)
      return { ok: false, reason: 'travel.error.title' }
    if (!PURCHASE_KINDS.includes(purchase.kind))
      return { ok: false, reason: 'travel.error.kind' }
    if (purchase.legKey && purchase.activityKey)
      return { ok: false, reason: 'travel.error.exclusive' }
    if (purchase.legKey && !legKeys.has(purchase.legKey))
      return { ok: false, reason: 'travel.error.anchor' }
    if (purchase.activityKey && !activityKeys.has(purchase.activityKey))
      return { ok: false, reason: 'travel.error.anchor' }
    if (purchase.procurementStatus
            && !PROCUREMENT_STATUSES.includes(purchase.procurementStatus))
      return {
        ok: false,
        reason: 'travel.error.kind',
      }
    if (purchase.paymentStatus && !PAYMENT_STATUSES.includes(purchase.paymentStatus))
      return { ok: false, reason: 'travel.error.payment' }
    const amount = purchase.amount
    if (amount != null && (!Number.isFinite(amount) || !(amount > 0)))
      return { ok: false, reason: 'travel.error.amount' }
    const occurredAt = toStoredInstant(purchase.occurredAt)
    const orderBy = toStoredInstant(purchase.orderBy)
    if (purchase.occurredAt && !occurredAt)
      return { ok: false, reason: 'travel.error.date' }
    if (purchase.orderBy && !orderBy)
      return { ok: false, reason: 'travel.error.date' }
    const key = clean(purchase.key) || `purchase-${index + 1}`
    if (purchaseKeys.has(key))
      return { ok: false, reason: 'travel.error.duplicate' }
    purchaseKeys.add(key)
    purchases.push({
      key,
      legKey: clean(purchase.legKey),
      activityKey: clean(purchase.activityKey),
      kind: purchase.kind,
      title: purchaseTitle,
      provider: clean(purchase.provider),
      confirmationNo: clean(purchase.confirmationNo),
      orderBy,
      notes: clean(purchase.notes),
      amount,
      currency: TRAVEL_CURRENCY,
      occurredAt,
      procurementStatus: oneOf(purchase.procurementStatus, PROCUREMENT_STATUSES, 'planned'),
      paymentStatus: 'estimated',
    })
  }
  const actions: PreparedAction[] = []
  for (const action of input.actions || []) {
    const prepared = prepareAction(action, trip, legKeys, activityKeys, purchaseKeys, legs, activities, purchases)
    if ('reason' in prepared)
      return { ok: false, reason: prepared.reason }
    actions.push(prepared)
  }
  return {
    ok: true,
    value: {
      title,
      currency: TRAVEL_CURRENCY,
      status: oneOf(input.status, TRIP_STATUSES, 'planning'),
      notes: clean(input.notes),
      ...span,
      legs,
      activities,
      purchases,
      actions,
    },
  }
}
function prepareAction(
  action: DraftAction,
  trip: TripSpan,
  legKeys: Set<string>,
  activityKeys: Set<string>,
  purchaseKeys: Set<string>,
  legs: PreparedLeg[],
  activities: PreparedActivity[],
  purchases: PreparedPurchase[],
): PreparedAction | {
  reason: string
} {
  const title = clean(action.title)
  if (!title)
    return { reason: 'travel.error.title' }
  if (!SCHEDULE_MODES.includes(action.scheduleMode))
    return { reason: 'travel.error.kind' }
  if (action.legKey && !legKeys.has(action.legKey))
    return { reason: 'travel.error.anchor' }
  if (action.activityKey && !activityKeys.has(action.activityKey))
    return { reason: 'travel.error.anchor' }
  if (action.purchaseKey && !purchaseKeys.has(action.purchaseKey))
    return { reason: 'travel.error.anchor' }
  const anchorType = action.scheduleMode === 'relative' ? action.anchorType || 'trip' : undefined
  if (anchorType && !ANCHOR_TYPES.includes(anchorType))
    return { reason: 'travel.error.anchor' }
  const anchorKey = clean(action.anchorKey)
  if (anchorType === 'leg' && anchorKey && !legKeys.has(anchorKey))
    return { reason: 'travel.error.anchor' }
  if (anchorType === 'activity' && anchorKey && !activityKeys.has(anchorKey))
    return { reason: 'travel.error.anchor' }
  if (anchorType === 'purchase' && anchorKey && !purchaseKeys.has(anchorKey))
    return { reason: 'travel.error.anchor' }
  const anchor = anchorInstant(anchorType, anchorKey
        || action.legKey
        || action.activityKey
        || action.purchaseKey, legs, activities, purchases)
  if (anchorType && anchorType !== 'trip' && !anchor?.startAt)
    return { reason: 'travel.error.anchor' }
  const due = computeDueAt({
    scheduleMode: action.scheduleMode,
    absoluteDueAt: action.absoluteDueAt,
    anchorType,
    anchorPoint: action.anchorPoint && ANCHOR_POINTS.includes(action.anchorPoint) ? action.anchorPoint : 'start',
    offsetMinutes: action.offsetMinutes,
    trip,
    anchor,
  })
  if (!due.dueAt)
    return { reason: due.error || 'travel.error.date' }
  return {
    title,
    description: clean(action.description),
    legKey: clean(action.legKey),
    activityKey: clean(action.activityKey),
    purchaseKey: clean(action.purchaseKey),
    scheduleMode: action.scheduleMode,
    absoluteDueAt: toStoredInstant(action.absoluteDueAt),
    anchorType,
    anchorKey: anchorType === 'trip' ? undefined : anchorKey || action.legKey || action.activityKey || action.purchaseKey,
    anchorPoint: action.anchorPoint && ANCHOR_POINTS.includes(action.anchorPoint) ? action.anchorPoint : 'start',
    offsetMinutes: action.offsetMinutes,
    dueAt: due.dueAt,
    completionEffect: oneOf(action.completionEffect, COMPLETION_EFFECTS, 'action_only'),
    templateKey: clean(action.templateKey),
  }
}
function anchorInstant(
  anchorType: AnchorType | undefined,
  key: string | undefined,
  legs: PreparedLeg[],
  activities: PreparedActivity[],
  purchases: PreparedPurchase[],
): InstantAnchor | undefined {
  if (anchorType === 'leg') {
    const leg = legs.find(item => item.key === key)
    return leg ? { startAt: leg.departAt, endAt: leg.arriveAt } : undefined
  }
  if (anchorType === 'activity') {
    const activity = activities.find(item => item.key === key)
    return activity ? { startAt: activity.startAt, endAt: activity.endAt || activity.startAt } : undefined
  }
  if (anchorType === 'purchase') {
    const purchase = purchases.find(item => item.key === key)
    return purchase ? { startAt: purchase.orderBy || purchase.occurredAt, endAt: purchase.occurredAt || purchase.orderBy } : undefined
  }
  return undefined
}
/**
 * Recalculate a committed action from its current same-itinerary anchor.
 * @param input - Scheduling fields and current linked records.
 * @returns its local due timestamp or localized rejection reason.
 */
export function dueForStoredAction(input: {

  action: Pick<TravelAction, 'scheduleMode' | 'absoluteDueAt' | 'anchorType' | 'anchorId' | 'anchorPoint' | 'offsetMinutes' | 'legId' | 'activityId' | 'purchaseId'>
  trip: TripSpan
  legs: Array<{
    id: TravelId
    departAt: string
    arriveAt: string
  }>
  activities: Array<{
    id: TravelId
    startAt?: string | undefined
    endAt?: string | undefined
  }>
  purchases: Array<{
    id: TravelId
    orderBy?: string | undefined
    occurredAt?: string | undefined
  }>
}): {
  dueAt?: string | undefined
  error?: string | undefined
} {
  const anchorId = input.action.anchorId
        || (input.action.anchorType === 'leg' ? input.action.legId : undefined)
        || (input.action.anchorType === 'activity' ? input.action.activityId : undefined)
        || (input.action.anchorType === 'purchase' ? input.action.purchaseId : undefined)
  let anchor: InstantAnchor | undefined
  if (input.action.anchorType === 'leg') {
    const leg = input.legs.find(item => item.id === anchorId)
    anchor = leg ? { startAt: leg.departAt, endAt: leg.arriveAt } : undefined
  }
  else if (input.action.anchorType === 'activity') {
    const activity = input.activities.find(item => item.id === anchorId)
    anchor = activity ? { startAt: activity.startAt, endAt: activity.endAt || activity.startAt } : undefined
  }
  else if (input.action.anchorType === 'purchase') {
    const purchase = input.purchases.find(item => item.id === anchorId)
    anchor = purchase ? { startAt: purchase.orderBy || purchase.occurredAt, endAt: purchase.occurredAt || purchase.orderBy } : undefined
  }
  return computeDueAt({
    scheduleMode: input.action.scheduleMode,
    absoluteDueAt: input.action.absoluteDueAt,
    anchorType: input.action.anchorType,
    anchorPoint: input.action.anchorPoint,
    offsetMinutes: input.action.offsetMinutes,
    trip: input.trip,
    anchor,
  })
}
/**
 * Capture prior statuses and plan only the selected completion effect.
 * @param input - Current action and optional linked target states.
 * @returns inverse values and target status updates; the mutation owner adds target revisions.
 */
export function completionPlan(input: {
  actionStatus: ActionStatus
  effect: CompletionEffect
  completedAt: string
  activity?: {
    id: TravelId
    status: ActivityStatus
  } | null | undefined
  leg?: {
    id: TravelId
    status: LegStatus
  } | null | undefined
  purchase?: {
    id: TravelId
    procurementStatus: ProcurementStatus
  } | null | undefined
}): {
  snapshot: EffectSnapshot
  activityStatus?: ActivityStatus | undefined
  legStatus?: LegStatus | undefined
  procurementStatus?: ProcurementStatus | undefined
} {
  const snapshot: EffectSnapshot = { actionStatus: input.actionStatus, completedAt: null }
  let activityStatus: ActivityStatus | undefined
  let legStatus: LegStatus | undefined
  let procurementStatus: ProcurementStatus | undefined
  if (input.effect === 'complete_activity' && input.activity && input.activity.status === 'planned') {
    snapshot.activity = { id: input.activity.id, status: input.activity.status }
    activityStatus = 'done'
  }
  if (input.effect === 'complete_leg' && input.leg && input.leg.status === 'planned') {
    snapshot.leg = { id: input.leg.id, status: input.leg.status }
    legStatus = 'done'
  }
  if (input.effect === 'mark_purchase_secured'
        && input.purchase
        && input.purchase.procurementStatus !== 'cancelled'
        && input.purchase.procurementStatus !== 'secured') {
    snapshot.purchase = { id: input.purchase.id, procurementStatus: input.purchase.procurementStatus }
    procurementStatus = 'secured'
  }
  return { snapshot, activityStatus, legStatus, procurementStatus }
}
/**
 * Select status values eligible for inverse completion.
 * @param input - Captured inverse and current matching targets; revision checks belong to the mutation owner.
 * @returns statuses to restore for matching completed targets.
 */
export function restoreTargets(input: {
  snapshot?: EffectSnapshot | null | undefined
  activity?: {
    id: TravelId
    status: ActivityStatus
  } | null | undefined
  leg?: {
    id: TravelId
    status: LegStatus
  } | null | undefined
  purchase?: {
    id: TravelId
    procurementStatus: ProcurementStatus
  } | null | undefined
}): {
  actionStatus: ActionStatus | undefined
  completedAt: string | undefined
  activityStatus: ActivityStatus | undefined
  legStatus: LegStatus | undefined
  procurementStatus: ProcurementStatus | undefined
} {
  const snapshot = input.snapshot
  return {
    actionStatus: snapshot?.actionStatus,
    completedAt: snapshot?.completedAt || undefined,
    activityStatus: snapshot?.activity
            && input.activity?.id === snapshot.activity.id
            && input.activity.status === 'done'
      ? snapshot.activity.status
      : undefined,
    legStatus: snapshot?.leg && input.leg?.id === snapshot.leg.id && input.leg.status === 'done' ? snapshot.leg.status : undefined,
    procurementStatus: snapshot?.purchase && input.purchase?.id === snapshot.purchase.id && input.purchase.procurementStatus === 'secured'
      ? snapshot.purchase.procurementStatus
      : undefined,
  }
}
/**
 * Find preparation actions that refer to a deletion candidate.
 * @param actions - Current itinerary actions.
 * @param target - Candidate transport, activity or purchase identity.
 * @returns referring action identities.
 */
export function blockingActionIds(
  actions: Array<Pick<TravelAction, 'id' | 'scheduleMode' | 'anchorType' | 'anchorId' | 'legId' | 'activityId' | 'purchaseId'>>,
  target: {
    legId?: string | undefined
    activityId?: string | undefined
    purchaseId?: string | undefined
  }): TravelId[] {
  return actions.filter((action) => {
    if (target.legId && (action.legId === target.legId || (action.anchorType === 'leg' && action.anchorId === target.legId)))
      return true
    if (target.activityId
            && (action.activityId === target.activityId
                || (action.anchorType === 'activity'
                    && action.anchorId === target.activityId)))
      return true
    if (target.purchaseId
            && (action.purchaseId === target.purchaseId
                || (action.anchorType === 'purchase'
                    && action.anchorId === target.purchaseId)))
      return true
    return false
  }).map(action => action.id)
}
/**
 * Validate a paid CNY purchase before capturing posting fields.
 * @param purchase - Reviewed payment fields.
 * @returns normalized ledger input or a localized rejection reason.
 */
export function postingCommandBody(purchase: {
  title: string
  amount?: number | undefined
  currency: string
  occurredAt?: string | undefined
  paymentStatus: string
}): Omit<PurchasePostingSnapshot, 'resourceUri'> | {
  reason: string
} {
  if (purchase.paymentStatus !== 'paid')
    return { reason: 'travel.error.payment' }
  if (!(Number(purchase.amount) > 0))
    return { reason: 'travel.error.amount' }
  if (purchase.currency !== TRAVEL_CURRENCY)
    return { reason: 'travel.error.currency' }
  const occurredAt = toStoredInstant(purchase.occurredAt)
  if (!occurredAt)
    return { reason: 'travel.error.date' }
  return {
    title: purchase.title.trim(),
    amount: Number(purchase.amount),
    currency: TRAVEL_CURRENCY,
    occurredAt,
  }
}
/**
 * Prepare an itinerary suggestion with estimated CNY purchases.
 * @param input - JSON proposal already decoded by the owning schema.
 * @returns the normalized draft or a localized validation rejection.
 */
export function normalizeSuggestTrip(input: TripInput): ReturnType<typeof prepareTripDraft> {
  const body = input
  return prepareTripDraft({
    ...body,
    currency: TRAVEL_CURRENCY,
    legs: body.legs,
    purchases: (body.purchases || []).map(purchase => ({ ...purchase, paymentStatus: 'estimated' })),
  })
}
