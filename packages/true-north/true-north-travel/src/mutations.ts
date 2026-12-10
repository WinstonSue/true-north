/** Pure, revision-checked itinerary mutations; the service commits their result atomically. */
import { randomUUID } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import { assertNever, type JsonValue } from '@deepseek-ai/dsh-util-values'
import { blockingActionIds, completionPlan, deriveTripSpan, dueForStoredAction, postingCommandBody, prepareTripDraft } from './domain.ts'
import { dispatchBody } from './schedule.ts'
import { actionDispatchKey, purchasePostingKey } from './keys.ts'
import { PURCHASE_ACTION_TEMPLATES, templateKeyFor } from './templates.ts'
import * as C from './catalog.ts'
import type * as T from './types.ts'
/** A validated mutation candidate; the caller alone writes its aggregate and outbox event. */
export interface TravelMutation {
  trip: T.TravelTripDetail
  remove: boolean
  receipt: T.TravelReceipt
  event: T.TravelDomainEvent['kind']
}
function required<Value>(value: Value | undefined): Value {
  if (value === undefined)
    throw new Error('A checked Travel resource is missing from its aggregate')
  return value
}
const clean = (value: string | undefined): string | undefined => value?.trim() || undefined
const uri = (collection: string, id: T.TravelId): string => `tn://travel/${collection}/${id}`
const rejected = (reason: string, code: Extract<T.TravelFailure, {
  status: 'rejected'
}>['code'] = 'validation'): Extract<T.TravelFailure, {
  status: 'rejected'
}> => ({
  status: 'rejected',
  code,
  reason,
})
function base(now: string): T.TravelRecord {
  return { id: brandString<T.TravelId>(randomUUID()), createdAt: now, updatedAt: now, revision: 1 }
}
function bump(record: T.TravelRecord, now: string): void { record.revision++; record.updatedAt = now }
function version(record: T.TravelRecord, expected: number, collection: string): T.TravelFailure | null {
  return record.revision === expected
    ? null
    : {
      status: 'conflict',
      expectedRevision: expected,
      actualRevision: record.revision,
      resource: {
        uri: uri(collection, record.id),
        revision: record.revision,
      },
    }
}
function receipt(record: T.TravelRecord, collection: string, output: Record<string, JsonValue> = {}): T.TravelReceipt {
  return {
    status: 'applied',
    resource: {
      uri: uri(collection, record.id),
      revision: record.revision,
    },
    output: {
      id: record.id,
      ...output,
    },
  }
}
function size(trip: T.TravelTripDetail): number {
  return trip.legs.length + trip.activities.length + trip.purchases.length + trip.actions.length
}
function anchorId(
  type: T.AnchorType | undefined,
  key: string | undefined,
  trip: T.TravelTripDetail,
  maps: Record<'leg' | 'activity' | 'purchase', Map<string, T.TravelId>>,
): T.TravelId | undefined {
  return type === 'trip' ? trip.id : type ? maps[type].get(key ?? '') : undefined
}
function fromDraft(input: T.TripInput, now: string): T.TravelTripDetail | T.TravelFailure {
  const prepared = prepareTripDraft(input)
  if (!prepared.ok)
    return rejected(prepared.reason)
  const value = prepared.value
  const trip: T.TravelTripDetail = {
    ...base(now),
    title: value.title,
    currency: C.TRAVEL_CURRENCY,
    status: value.status,
    notes: value.notes,
    origin: value.origin,
    destination: value.destination,
    startAt: value.startAt,
    endAt: value.endAt,
    legs: [],
    activities: [],
    purchases: [],
    actions: [],
  }
  const maps = { leg: new Map<string, T.TravelId>(), activity: new Map<string, T.TravelId>(), purchase: new Map<string, T.TravelId>() }
  trip.legs = value.legs.map(({ key, ...item }) => {
    const record = {
      ...base(now),
      ...item,
      tripId: trip.id,
    }
    maps.leg.set(key, record.id)
    return record
  })
  trip.activities = value.activities.map(({ key, legKey, ...item }) => {
    const record = {
      ...base(now),
      ...item,
      tripId: trip.id,
      legId: legKey
        ? maps.leg.get(legKey)
        : undefined,
    }
    maps.activity.set(key, record.id)
    return record
  })
  trip.purchases = value.purchases.map(({ key, legKey, activityKey, ...item }) => {
    const record: T.TravelPurchase = {
      ...base(now),
      ...item,
      tripId: trip.id,
      legId: legKey
        ? maps.leg.get(legKey)
        : undefined,
      activityId: activityKey
        ? maps.activity.get(activityKey)
        : undefined,
      accountingState: 'unlinked',
    }
    maps.purchase.set(key, record.id)
    return record
  })
  trip.actions = value.actions.map(({ legKey, activityKey, purchaseKey, anchorKey, ...item }) => ({
    ...base(now),
    ...item,
    tripId: trip.id,
    legId: legKey
      ? maps.leg.get(legKey)
      : undefined,
    activityId: activityKey
      ? maps.activity.get(activityKey)
      : undefined,
    purchaseId: purchaseKey
      ? maps.purchase.get(purchaseKey)
      : undefined,
    anchorId: anchorId(item.anchorType, anchorKey, trip, maps),
    status: 'pending',
    syncState: 'local',
  }))
  return trip
}
function draftOf(trip: T.TravelTripDetail): T.TripInput {
  return { title: trip.title, notes: trip.notes, status: trip.status,
    legs: trip.legs.map(item => ({ ...item, key: item.id })),
    activities: trip.activities.map(item => ({ ...item, key: item.id, legKey: item.legId })),
    purchases: trip.purchases.map(item => ({ ...item, key: item.id, legKey: item.legId, activityKey: item.activityId })),
    actions: trip.actions.map(item => ({
      ...item,
      legKey: item.legId,
      activityKey: item.activityId,
      purchaseKey: item.purchaseId,
      anchorKey: item.anchorId,
    })),
  }
}
function refresh(trip: T.TravelTripDetail, now: string): T.TravelFailure | null {
  const span = deriveTripSpan(trip.legs)
  if (!span)
    return rejected('travel.error.leg')
  Object.assign(trip, span)
  const checked = prepareTripDraft(draftOf(trip))
  if (!checked.ok)
    return rejected(checked.reason)
  for (const { key, sequence: _sequence, ...leg } of checked.value.legs)
    Object.assign(required(trip.legs.find(row => row.id === key)), leg)
  for (const { key, legKey: _legKey, sequence: _sequence, ...activity } of checked.value.activities)
    Object.assign(required(trip.activities.find(row => row.id === key)), activity)
  for (const { key, legKey: _legKey, activityKey: _activityKey, paymentStatus: _paymentStatus, ...purchase } of checked.value.purchases)
    Object.assign(required(trip.purchases.find(row => row.id === key)), purchase)
  for (const action of trip.actions) {
    const due = dueForStoredAction({ action, trip, legs: trip.legs, activities: trip.activities, purchases: trip.purchases })
    if (!due.dueAt)
      return rejected(due.error ?? 'travel.error.anchor', 'anchor')
    if (action.dueAt !== due.dueAt) {
      action.dueAt = due.dueAt
      bump(action, now)
      if (action.externalUri) {
        action.syncState = 'error'
        action.lastSyncError = 'travel.sync.stale'
      }
    }
  }
  return null
}
function legValues(input: T.LegInput): T.LegInput & { status: T.LegStatus } {
  return {
    origin: input.origin.trim(), destination: input.destination.trim(), mode: input.mode,
    departAt: input.departAt, arriveAt: input.arriveAt, status: input.status ?? 'planned',
  }
}
function activityValues(input: T.ActivityInput): T.ActivityInput & Pick<T.TravelActivity, 'links' | 'status'> {
  return {
    legId: input.legId, kind: input.kind, title: input.title.trim(), startAt: input.startAt, endAt: input.endAt,
    location: input.location, description: input.description,
    links: input.links?.map(link => link.trim()).filter(Boolean) ?? [], status: input.status ?? 'planned',
  }
}
function purchaseValues(input: T.PurchaseInput): T.PurchaseInput & Pick<T.TravelPurchase, 'currency' | 'paymentStatus' | 'procurementStatus'> {
  return {
    legId: input.legId, activityId: input.activityId, kind: input.kind, title: input.title.trim(),
    provider: input.provider, confirmationNo: input.confirmationNo, orderBy: input.orderBy, notes: input.notes,
    amount: input.amount, currency: C.TRAVEL_CURRENCY, occurredAt: input.occurredAt,
    paymentStatus: input.paymentStatus ?? 'estimated', procurementStatus: input.procurementStatus ?? 'planned',
  }
}
function actionValues(
  trip: T.TravelTripDetail,
  input: T.ActionInput,
): Omit<T.TravelAction, keyof T.TravelRecord | 'tripId' | 'status' | 'syncState'> | T.TravelFailure {
  if (!clean(input.title))
    return rejected('travel.error.title')
  if (input.legId
        && !trip.legs.some(item => item.id === input.legId)
        || input.activityId
            && !trip.activities.some(item => item.id === input.activityId)
        || input.purchaseId
            && !trip.purchases.some(item => item.id === input.purchaseId))
    return rejected('travel.error.anchor', 'anchor')
  if ([input.legId, input.activityId, input.purchaseId].filter(Boolean).length > 1) {
    const purchase = trip.purchases.find(item => item.id === input.purchaseId)
    if (!purchase || input.legId && input.legId !== purchase.legId
      || input.activityId && input.activityId !== purchase.activityId) return rejected('travel.error.exclusive')
  }
  if (!C.SCHEDULE_MODES.includes(input.scheduleMode)
        || input.completionEffect
            && !C.COMPLETION_EFFECTS.includes(input.completionEffect))
    return rejected('travel.error.kind')
  const anchorType = input.scheduleMode === 'relative' ? input.anchorType ?? 'trip' : undefined
  const anchor = anchorType === 'trip' ? trip.id : input.anchorId ?? input.legId ?? input.activityId ?? input.purchaseId
  const prepared = {
    legId: input.legId,
    activityId: input.activityId,
    purchaseId: input.purchaseId,
    title: input.title.trim(),
    description: clean(input.description),
    scheduleMode: input.scheduleMode,
    absoluteDueAt: input.absoluteDueAt,
    anchorType,
    anchorId: anchor,
    anchorPoint: input.anchorPoint
            ?? 'start' as const,
    offsetMinutes: input.offsetMinutes,
    completionEffect: input.completionEffect
            ?? 'action_only' as const,
    templateKey: clean(input.templateKey),
  }
  const due = dueForStoredAction({ action: prepared, trip, legs: trip.legs, activities: trip.activities, purchases: trip.purchases })
  if (!due.dueAt)
    return rejected(due.error ?? 'travel.error.date')
  return { ...prepared, dueAt: due.dueAt }
}
function find(trips: T.TravelTripDetail[], id: T.TravelId): T.TravelTripDetail | undefined {
  return trips.find(trip => trip.id === id
        || trip.legs.some(row => row.id === id)
        || trip.activities.some(row => row.id === id)
        || trip.purchases.some(row => row.id === id)
        || trip.actions.some(row => row.id === id))
}
function completed(trip: T.TravelTripDetail, action: T.TravelAction, now: string, completedAt: string): void {

  const
    activity = trip.activities.find(row => row.id === action.activityId),
    leg = trip.legs.find(row => row.id === action.legId),
    purchase = trip.purchases.find(row => row.id === action.purchaseId)
  const effect = completionPlan({ actionStatus: action.status, effect: action.completionEffect, completedAt, activity, leg, purchase })
  action.status = 'done'
  action.completedAt = completedAt
  action.effectSnapshot = effect.snapshot
  if (activity
        && effect.activityStatus) {
    activity.status = effect.activityStatus
    bump(activity, now)
    if (action.effectSnapshot.activity)
      action.effectSnapshot.activity.revision = activity.revision
  }
  if (leg
        && effect.legStatus) {
    leg.status = effect.legStatus
    bump(leg, now)
    if (action.effectSnapshot.leg)
      action.effectSnapshot.leg.revision = leg.revision
  }
  if (purchase
        && effect.procurementStatus) {
    purchase.procurementStatus = effect.procurementStatus
    bump(purchase, now)
    if (action.effectSnapshot.purchase)
      action.effectSnapshot.purchase.revision = purchase.revision
  }
  if (action.externalUri)
    action.syncState = 'synced'
}
/**
 * Apply one reviewed decision to detached aggregates without performing external writes.
 * @param trips - Current validated database values, detached from prior readers.
 * @param command - Explicit human or Workflow decision with reviewed resource versions.
 * @param maximum - Configured maximum components in one itinerary.
 * @param now - One timestamp used for the complete mutation.
 * @returns the complete commit candidate, successful no-op, or a no-write decision.
 */
export function applyTravelCommand(
  trips: T.TravelTripDetail[],
  command: T.TravelCommand,
  maximum: number,
  now: string,
): TravelMutation | T.TravelCommandResult {
  if (command.kind === 'createTrip') {
    const trip = fromDraft(command.input, now)
    if (!('legs' in trip))
      return trip
    if (size(trip) > maximum)
      return rejected('travel.error.limit', 'limit')
    return { trip, remove: false, receipt: receipt(trip, 'trips', { title: trip.title, tripId: trip.id }), event: 'tripCreated' }
  }
  const id = 'tripId' in command ? command.tripId : command.id
  const trip = find(trips, id)
  if (!trip)
    return { status: 'notFound', uri: uri('trips', id) }
  let target: T.TravelRecord = trip, collection = 'trips'
  if ('tripId' in command) {
    if (trip.id !== id)
      return { status: 'notFound', uri: uri('trips', id) }
    const failure = version(trip, command.expectedTripRevision, collection)
    if (failure)
      return failure
  }
  else {
    switch (command.kind) {
      case 'updateTrip':
      case 'deleteTrip':
        collection = 'trips'
        break
      case 'updateLeg':
      case 'moveLeg':
      case 'deleteLeg':
        collection = 'legs'
        break
      case 'updateActivity':
      case 'moveActivity':
      case 'deleteActivity':
        collection = 'activities'
        break
      case 'updatePurchase':
      case 'deletePurchase':
      case 'applyPurchaseTemplates':
      case 'requestPurchasePosting':
        collection = 'purchases'
        break
      case 'updateAction':
      case 'deleteAction':
      case 'completeAction':
      case 'completeActionFromExternal':
      case 'restoreAction':
      case 'requestActionDispatch':
        collection = 'actions'
        break
      case 'recordExternalLink':
      case 'clearExternalLink':
        collection = command.target
        break
      default: return assertNever(command)
    }
    const record = collection === 'trips' ? trip.id === id ? trip : undefined
      : collection === 'legs' ? trip.legs.find(row => row.id === id)
        : collection === 'activities' ? trip.activities.find(row => row.id === id)
          : collection === 'purchases' ? trip.purchases.find(row => row.id === id)
            : trip.actions.find(row => row.id === id)
    if (!record)
      return { status: 'notFound', uri: uri(collection, id) }
    target = record
    const failure = version(target, command.expectedRevision, collection)
    if (failure)
      return failure
  }
  let event: T.TravelDomainEvent['kind'] = 'tripUpdated', output: Record<string, JsonValue> = {}, remove = false, metadataOnly = false
  switch (command.kind) {
    case 'updateTrip': {
      const title = command.input.title === undefined ? trip.title : clean(command.input.title)
      if (!title)
        return rejected('travel.error.title')
      if (command.input.status && !C.TRIP_STATUSES.includes(command.input.status))
        return rejected('travel.error.kind')
      trip.title = title
      trip.notes = command.input.notes === undefined
        ? trip.notes
        : clean(command.input.notes)
      trip.status = command.input.status
                ?? trip.status
      break
    }
    case 'deleteTrip':
      remove = true
      event = 'tripDeleted'
      break
    case 'createLeg': {
      const row: T.TravelLeg = {
        ...base(now), ...legValues(command.input), tripId: trip.id,
        sequence: trip.legs.reduce((maximum, row) => Math.max(maximum, row.sequence), -1) + 1,
      }
      trip.legs.push(row)
      target = row
      collection = 'legs'
      break
    }
    case 'updateLeg': {
      Object.assign(required(trip.legs.find(row => row.id === command.id)), legValues(command.input))
      break
    }
    case 'moveLeg':
    case 'moveActivity': {
      const selected = command.kind === 'moveLeg'
        ? required(trip.legs.find(row => row.id === id))
        : required(trip.activities.find(row => row.id === id))
      const rows = command.kind === 'moveLeg'
        ? trip.legs
        : trip.activities.filter(row => row.legId === ('legId' in selected
          ? selected.legId
          : undefined))
      rows.sort((a, b) => a.sequence - b.sequence)
      const index = rows.findIndex(row => row.id === id), next = index + (command.direction === 'up' ? -1 : 1)
      if (next < 0 || next >= rows.length)
        return { ...receipt(target, collection), status: 'noop' }
      const other = required(rows[next])
      rows[next] = selected
      rows[index] = other
      rows.forEach((row, index) => { if (row.sequence !== index) {
        row.sequence = index
        if (row !== target)
          bump(row, now)
      } })
      if (command.kind === 'moveLeg')
        trip.legs.sort((a, b) => a.sequence - b.sequence)
      else {
        const selectedPosition = trip.activities.findIndex(row => row.id === selected.id)
        const otherPosition = trip.activities.findIndex(row => row.id === other.id)
        const selectedActivity = required(trip.activities[selectedPosition])
        trip.activities[selectedPosition] = required(trip.activities[otherPosition])
        trip.activities[otherPosition] = selectedActivity
      }
      break
    }
    case 'deleteLeg': {
      if (trip.legs.length <= 1)
        return rejected('travel.error.leg')
      if (trip.activities.some(row => row.legId === id)
                || trip.purchases.some(row => row.legId === id)
                || blockingActionIds(trip.actions, {
                  legId: id,
                }).length)
        return rejected('travel.error.anchor', 'anchor')
      trip.legs = trip.legs.filter(row => row.id !== id)
      break
    }
    case 'createActivity': {
      const row: T.TravelActivity = {
        ...base(now), ...activityValues(command.input), tripId: trip.id,
        sequence: trip.activities.filter(row => row.legId === command.input.legId)
          .reduce((maximum, row) => Math.max(maximum, row.sequence), -1) + 1,
      }
      trip.activities.push(row)
      target = row
      collection = 'activities'
      break
    }
    case 'updateActivity': {
      Object.assign(required(trip.activities.find(row => row.id === id)), activityValues(command.input))
      break
    }
    case 'deleteActivity': {
      if (trip.purchases.some(row => row.activityId === id)
                || blockingActionIds(trip.actions, {
                  activityId: id,
                }).length)
        return rejected('travel.error.anchor', 'anchor')
      trip.activities = trip.activities.filter(row => row.id !== id)
      break
    }
    case 'createPurchase': {
      const row: T.TravelPurchase = {
        ...base(now), ...purchaseValues(command.input), tripId: trip.id, accountingState: 'unlinked',
      }
      trip.purchases.push(row)
      target = row
      collection = 'purchases'
      break
    }
    case 'updatePurchase': {
      const row = required(trip.purchases.find(row => row.id === id))
      Object.assign(row, purchaseValues(command.input))
      if (row.externalUri) {
        row.accountingState = 'error'
        row.lastSyncError = 'travel.sync.stale'
      }
      break
    }
    case 'deletePurchase': {
      if (blockingActionIds(trip.actions, { purchaseId: id }).length)
        return rejected('travel.error.anchor', 'anchor')
      trip.purchases = trip.purchases.filter(row => row.id !== id)
      break
    }
    case 'applyPurchaseTemplates': {
      const purchase = required(trip.purchases.find(row => row.id === id)), before = trip.actions.length
      metadataOnly = true
      for (const template of PURCHASE_ACTION_TEMPLATES[purchase.kind]) {
        const templateKey = templateKeyFor(purchase.kind, template.key)
        if (trip.actions.some(row => row.purchaseId === id && row.templateKey === templateKey))
          continue
        const anchorType = purchase.activityId ? 'activity' : purchase.legId ? 'leg' : 'trip'
        const values = actionValues(trip, {
          title: template.title,
          purchaseId: purchase.id,
          anchorType,
          anchorId: purchase.activityId
                        ?? purchase.legId
                        ?? trip.id,
          scheduleMode: template.scheduleMode,
          anchorPoint: template.anchorPoint,
          offsetMinutes: template.offsetMinutes,
          completionEffect: template.completionEffect,
          templateKey,
        })
        if ('status' in values)
          return values
        trip.actions.push({
          ...base(now),
          ...values,
          tripId: trip.id,
          activityId: purchase.activityId,
          legId: purchase.legId,
          status: 'pending',
          syncState: 'local',
        })
      }
      if (before === trip.actions.length)
        return { ...receipt(purchase, 'purchases'), status: 'noop' }
      break
    }
    case 'createAction': {
      const values = actionValues(trip, command.input)
      if ('status' in values)
        return values
      const row: T.TravelAction = { ...base(now), ...values, tripId: trip.id, status: 'pending', syncState: 'local' }
      trip.actions.push(row)
      target = row
      collection = 'actions'
      break
    }
    case 'updateAction': {
      const values = actionValues(trip, command.input)
      if ('status' in values)
        return values
      const row = required(trip.actions.find(row => row.id === id)), changed = row.dueAt !== values.dueAt
                || row.title !== values.title
                || row.description !== values.description
      Object.assign(row, values)
      if (row.externalUri && changed) {
        row.syncState = 'error'
        row.lastSyncError = 'travel.sync.stale'
      }
      break
    }
    case 'deleteAction':
      trip.actions = trip.actions.filter(row => row.id !== id)
      break
    case 'completeAction':
    case 'completeActionFromExternal': {
      const row = required(trip.actions.find(row => row.id === id))
      if (command.kind === 'completeAction' && row.externalUri)
        return rejected('travel.error.linked', 'linked')
      if (command.kind === 'completeActionFromExternal'
                && (!row.externalUri
                    || row.externalUri !== command.externalUri))
        return rejected('travel.error.link', 'linked')
      if (row.status === 'done')
        return { ...receipt(row, 'actions', { effectApplied: false }), status: 'noop' }
      if (row.status !== 'pending')
        return rejected('travel.error.status', 'status')
      const completedAt = command.kind === 'completeActionFromExternal' ? command.completedAt : now
      if (!Number.isFinite(Date.parse(completedAt)))
        return rejected('travel.error.date')
      completed(trip, row, now, completedAt)
      event = 'actionCompleted'
      output = {
        actionId: row.id,
        resourceUri: uri('actions', row.id),
        effectApplied: true,
      }
      break
    }
    case 'restoreAction': {
      const row = required(trip.actions.find(row => row.id === id)), snapshot = row.effectSnapshot
      if (!snapshot)
        return { ...receipt(row, 'actions'), status: 'noop' }
      if (row.status !== 'done')
        return rejected('travel.error.status', 'status')
      for (const item of [
        snapshot.activity
                    && {
                      collection: 'activities',
                      value: snapshot.activity,
                    },
        snapshot.leg
                    && {
                      collection: 'legs',
                      value: snapshot.leg,
                    },
        snapshot.purchase
                    && {
                      collection: 'purchases',
                      value: snapshot.purchase,
                    },
      ]) {
        if (!item)
          continue
        const record = [...trip.activities, ...trip.legs, ...trip.purchases].find(value => value.id === item.value.id)
        if (!record)
          return { status: 'notFound', uri: uri(item.collection, item.value.id) }
        if (item.value.revision !== undefined) {
          const failure = version(record, item.value.revision, item.collection)
          if (failure)
            return failure
        }
        if ('status' in item.value && 'status' in record)
          record.status = item.value.status
        if ('procurementStatus' in item.value && 'procurementStatus' in record)
          record.procurementStatus = item.value.procurementStatus
        bump(record, now)
      }
      row.status = snapshot.actionStatus
      row.completedAt = snapshot.completedAt
                ?? undefined
      row.effectSnapshot = undefined
      event = 'actionRestored'
      break
    }
    case 'requestActionDispatch': {
      const row = required(trip.actions.find(row => row.id === id))
      if (row.externalUri
                || row.dispatchKey === actionDispatchKey(row.id, row.revision))
        return {
          ...receipt(row, 'actions'),
          status: 'noop',
        }
      const body = dispatchBody(row)
      if (!body)
        return rejected('travel.error.date')
      metadataOnly = true
      row.dispatchKey = actionDispatchKey(row.id, row.revision)
      row.dispatchSnapshot = {
        ...body,
        resourceUri: uri('actions', row.id),
      }
      row.syncState = 'syncing'
      row.lastSyncError = undefined
      output = {
        ...body,
        description: body.description
                    ?? '',
        resourceUri: uri('actions', row.id),
      }
      event = 'actionDispatchRequested'
      break
    }
    case 'requestPurchasePosting': {
      const row = required(trip.purchases.find(row => row.id === id))
      if (row.externalUri
                || row.postingKey === purchasePostingKey(row.id, row.revision))
        return {
          ...receipt(row, 'purchases'),
          status: 'noop',
        }
      const body = postingCommandBody(row)
      if ('reason' in body)
        return rejected(body.reason)
      metadataOnly = true
      row.postingKey = purchasePostingKey(row.id, row.revision)
      row.postingSnapshot = {
        ...body,
        resourceUri: uri('purchases', row.id),
      }
      row.accountingState = 'syncing'
      row.lastSyncError = undefined
      output = { ...body, resourceUri: uri('purchases', row.id) }
      event = 'purchasePostingRequested'
      break
    }
    case 'recordExternalLink':
    case 'clearExternalLink': {
      const row = command.target === 'actions'
        ? required(trip.actions.find(row => row.id === id))
        : required(trip.purchases.find(row => row.id === id))
      if (command.kind === 'recordExternalLink') {
        const external = clean(command.externalUri)
        if (!external)
          return rejected('travel.error.link')
        if (row.externalUri === external)
          return { ...receipt(row, collection, { externalUri: external, effectApplied: false }), status: 'noop' }
        if (row.externalUri)
          return rejected('travel.error.linked', 'linked')
        row.externalUri = external
        row.externalRevision = clean(command.externalRevision)
        row.lastSyncError = undefined
        if ('syncState' in row)
          row.syncState = 'synced'
        else
          row.accountingState = 'linked'
        output = { externalUri: external, effectApplied: true }
        event = 'externalLinkRecorded'
      }
      else {
        if (!row.externalUri)
          return { ...receipt(row, collection), status: 'noop' }
        output = {
          externalUri: row.externalUri,
        }
        row.externalUri = undefined
        row.externalRevision = undefined
        row.lastSyncError = undefined
        if ('syncState' in row)
          row.syncState = 'detached'
        else
          row.accountingState = 'unlinked'
        event = 'externalLinkCleared'
      }
      break
    }
    default: return assertNever(command)
  }
  if (size(trip) > maximum)
    return rejected('travel.error.limit', 'limit')
  const invalid = remove ? null : refresh(trip, now)
  if (invalid)
    return invalid
  if (!('tripId' in command) && !metadataOnly)
    bump(target, now)
  if (target !== trip)
    bump(trip, now)
  return { trip, remove, receipt: receipt(target, collection, { tripId: trip.id, ...output }), event }
}
