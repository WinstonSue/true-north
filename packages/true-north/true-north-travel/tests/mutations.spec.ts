/** Complete itinerary mutations preserve local schedules, reviewed revisions and cross-domain intent. */
import { expect, it } from 'vitest'
import { applyTravelCommand, type TravelMutation } from '../src/mutations.ts'
import { tripSchema } from '../src/schema.ts'
import type * as T from '../src/types.ts'
const now = '2026-11-13T00:00:00.000Z'
const input: T.TripInput = {
  title: 'Weekend travel',
  legs: [
    {
      key: 'out',
      origin: 'Shanghai',
      destination: 'Hangzhou',
      mode: 'train',
      departAt: '2026-11-20T08:00',
      arriveAt: '2026-11-20T10:00',
    },
    {
      key: 'back',
      origin: 'Hangzhou',
      destination: 'Shanghai',
      mode: 'train',
      departAt: '2026-11-22T18:00',
      arriveAt: '2026-11-22T20:00',
    },
  ],
  activities: [{ key: 'stay', kind: 'stay', title: 'Hotel', startAt: '2026-11-20T14:00', endAt: '2026-11-23T11:00' }],
  purchases: [{ key: 'hotel', activityKey: 'stay', kind: 'hotel', title: 'Hotel booking', amount: 800, paymentStatus: 'paid' }],
  actions: [
    {
      title: 'Check in',
      activityKey: 'stay',
      scheduleMode: 'relative',
      anchorType: 'activity',
      anchorPoint: 'start',
      offsetMinutes: -60,
      completionEffect: 'complete_activity',
    },
  ],
}
function committed(result: ReturnType<typeof applyTravelCommand>): TravelMutation {
  if (!('trip' in result))
    throw new Error(JSON.stringify(result))
  tripSchema.parse(JSON.parse(JSON.stringify(result.trip)))
  return result
}
function seed(value = input): T.TravelTripDetail {
  return committed(applyTravelCommand([], {
    kind: 'createTrip',
    input: value,
  }, 1000, now)).trip
}
function run(trip: T.TravelTripDetail, command: T.TravelCommand): ReturnType<typeof applyTravelCommand> {
  return applyTravelCommand([
    structuredClone(trip),
  ], command, 1000, now)
}
it('creates a full itinerary with durable reference identities, estimated purchases and local anchor times', () => {
  const trip = seed()
  expect(trip.purchases[0]?.paymentStatus).toBe('estimated')
  expect(trip.purchases[0]?.activityId).toBe(trip.activities[0]?.id)
  expect(trip.actions[0]?.anchorId).toBe(trip.activities[0]?.id)
  expect(trip.actions[0]?.dueAt).toBe('2026-11-20T13:00')
  expect(trip.endAt).toBe('2026-11-22T20:00')
  expect(trip.activities[0]?.endAt).toBe('2026-11-23T11:00')
})
it('refuses stale aggregate and child decisions without changing the reviewed evidence', () => {
  const trip = seed(), leg = trip.legs[0]!, before = JSON.stringify(trip)
  expect(run(trip, { kind: 'deleteLeg', id: leg.id, expectedRevision: 99 })).toMatchObject({ status: 'conflict', actualRevision: 1 })
  expect(run(trip, {
    kind: 'createAction',
    tripId: trip.id,
    expectedTripRevision: 99,
    input: {
      title: 'Leave',
      scheduleMode: 'absolute',
      absoluteDueAt: '2026-11-20T07:00',
    },
  })).toMatchObject({
    status: 'conflict',
  })
  expect(JSON.stringify(trip)).toBe(before)
})
it('refuses invalid times, cross-trip references, duplicate draft keys and configured aggregate limits', () => {
  const trip = seed()
  expect(run(trip, {
    kind: 'updateLeg',
    id: trip.legs[0]!.id,
    expectedRevision: 1,
    input: {
      ...trip.legs[0]!,
      departAt: '2026-11-20T08:00Z',
    },
  })).toMatchObject({
    status: 'rejected',
  })
  expect(applyTravelCommand([], {
    kind: 'createTrip',
    input: {
      ...input,
      legs: [
        input.legs[0]!,
        input.legs[0]!,
      ],
    },
  }, 1000, now)).toMatchObject({
    status: 'rejected',
  })
  expect(applyTravelCommand([], { kind: 'createTrip', input }, 2, now)).toMatchObject({ status: 'rejected', code: 'limit' })
})
it('blocks removal of referenced resources and the last route leg', () => {
  const trip = seed(), purchase = trip.purchases[0]!, activity = trip.activities[0]!
  expect(run(trip, { kind: 'deleteActivity', id: activity.id, expectedRevision: 1 })).toMatchObject({ status: 'rejected', code: 'anchor' })
  const single = seed({ title: 'One leg', legs: [input.legs[0]!] })
  expect(run(single, { kind: 'deleteLeg', id: single.legs[0]!.id, expectedRevision: 1 })).toMatchObject({ status: 'rejected' })
  expect(committed(run(trip, { kind: 'deletePurchase', id: purchase.id, expectedRevision: 1 })).trip.purchases).toHaveLength(0)
})
it('recalculates relative actions and marks linked schedules visibly stale after anchor edits', () => {
  const trip = seed(), action = trip.actions[0]!, activity = trip.activities[0]!
  const linked = committed(run(trip, {
    kind: 'recordExternalLink',
    target: 'actions',
    id: action.id,
    expectedRevision: 1,
    externalUri: 'tn://growth/todos/external',
    externalRevision: '1',
  })).trip
  const edited = committed(run(linked, {
    kind: 'updateActivity',
    id: activity.id,
    expectedRevision: 1,
    input: {
      ...activity,
      startAt: '2026-11-20T16:00',
    },
  })).trip
  expect(edited.actions[0]).toMatchObject({ dueAt: '2026-11-20T15:00', syncState: 'error', lastSyncError: 'travel.sync.stale' })
})
it('completion retains the inverse target version and refuses undo after the target changes', () => {
  const trip = seed(), action = trip.actions[0]!
  const done = committed(run(trip, { kind: 'completeAction', id: action.id, expectedRevision: 1 })).trip
  expect(done.actions[0]?.effectSnapshot?.activity).toMatchObject({ status: 'planned', revision: 2 })
  expect(done.activities[0]?.status).toBe('done')
  const restored = committed(run(done, { kind: 'restoreAction', id: action.id, expectedRevision: 2 })).trip
  expect(restored.activities[0]?.status).toBe('planned')
  expect(restored.actions[0]?.status).toBe('pending')
  const changed = committed(run(done, {
    kind: 'updateActivity',
    id: done.activities[0]!.id,
    expectedRevision: 2,
    input: {
      ...done.activities[0]!,
      title: 'Edited after completion',
    },
  })).trip
  expect(run(changed, {
    kind: 'restoreAction',
    id: action.id,
    expectedRevision: 2,
  })).toMatchObject({
    status: 'conflict',
    actualRevision: 3,
  })
})
it('cross-domain completion requires the exact linked external record', () => {
  const trip = seed(), action = trip.actions[0]!
  const linked = committed(run(trip, {
    kind: 'recordExternalLink',
    target: 'actions',
    id: action.id,
    expectedRevision: 1,
    externalUri: 'tn://growth/todos/one',
  })).trip
  expect(run(linked, { kind: 'completeAction', id: action.id, expectedRevision: 2 })).toMatchObject({ status: 'rejected', code: 'linked' })
  expect(run(linked, {
    kind: 'completeActionFromExternal',
    id: action.id,
    expectedRevision: 2,
    externalUri: 'tn://growth/todos/other',
    completedAt: now,
  })).toMatchObject({
    status: 'rejected',
  })
  expect(committed(run(linked, {
    kind: 'completeActionFromExternal',
    id: action.id,
    expectedRevision: 2,
    externalUri: 'tn://growth/todos/one',
    completedAt: now,
  })).trip.actions[0]?.status).toBe('done')
})
it('posting requires paid CNY evidence and records an immutable source output', () => {
  const trip = seed(), purchase = trip.purchases[0]!
  expect(run(trip, { kind: 'requestPurchasePosting', id: purchase.id, expectedRevision: 1 })).toMatchObject({ status: 'rejected' })
  const paid = committed(run(trip, {
    kind: 'updatePurchase',
    id: purchase.id,
    expectedRevision: 1,
    input: {
      ...purchase,
      paymentStatus: 'paid',
      occurredAt: '2026-11-20T12:00',
    },
  })).trip
  const posted = committed(run(paid, { kind: 'requestPurchasePosting', id: purchase.id, expectedRevision: 2 }))
  expect(posted.event).toBe('purchasePostingRequested')
  expect(posted.receipt.output).toMatchObject({ amount: 800, currency: 'CNY', resourceUri: `tn://travel/purchases/${purchase.id}` })
  expect(posted.trip.purchases[0]?.postingSnapshot?.amount).toBe(800)
})
it('purchase templates have stable identities and avoid duplicate preparation actions', () => {
  const trip = seed(), purchase = trip.purchases[0]!
  const first = committed(run(trip, { kind: 'applyPurchaseTemplates', id: purchase.id, expectedRevision: 1 })).trip
  expect(first.actions).toHaveLength(4)
  expect(first.purchases[0]?.revision).toBe(1)
  expect(run(first, { kind: 'applyPurchaseTemplates', id: purchase.id, expectedRevision: 1 })).toMatchObject({ status: 'noop' })
  expect(first.actions).toHaveLength(4)
})
it('repeats dispatch metadata without changing business versions and allows a newly edited explicit request', () => {
  const trip = seed(), action = trip.actions[0]!
  const first = committed(run(trip, { kind: 'requestActionDispatch', id: action.id, expectedRevision: 1 })).trip
  expect(first.actions[0]?.revision).toBe(1)
  expect(run(first, { kind: 'requestActionDispatch', id: action.id, expectedRevision: 1 })).toMatchObject({ status: 'noop' })
  const edited = committed(run(first, {
    kind: 'updateAction',
    id: action.id,
    expectedRevision: 1,
    input: {
      ...action,
      title: 'Updated check-in',
      absoluteDueAt: '2026-11-20T14:00',
      scheduleMode: 'absolute',
    },
  })).trip
  expect(edited.actions[0]?.revision).toBe(2)
  const fresh = committed(run(edited, { kind: 'requestActionDispatch', id: action.id, expectedRevision: 2 }))
  expect(fresh.trip.actions[0]?.dispatchKey).not.toBe(first.actions[0]?.dispatchKey)
  expect(fresh.trip.actions[0]?.dispatchSnapshot?.title).toBe('Updated check-in')
})
it('replaces optional purchase fields and creates a copied input with a fresh identity', () => {
  const trip = seed(), purchase = trip.purchases[0]!
  const cleared = committed(run(trip, {
    kind: 'updatePurchase', id: purchase.id, expectedRevision: purchase.revision,
    input: { title: 'Standalone purchase', kind: 'other' },
  })).trip
  expect(cleared.purchases[0]).toMatchObject({ id: purchase.id, revision: 2, paymentStatus: 'estimated', currency: 'CNY' })
  expect(cleared.purchases[0]?.activityId).toBeUndefined()
  expect(cleared.purchases[0]?.amount).toBeUndefined()
  const copy = committed(run(cleared, {
    kind: 'createPurchase', tripId: cleared.id, expectedTripRevision: cleared.revision, input: cleared.purchases[0]!,
  })).trip.purchases[1]!
  expect(copy.id).not.toBe(purchase.id)
  expect(copy.revision).toBe(1)
})
it.each(['activity', 'leg'] as const)('edits purchase-template %s context and retains its completion inverse', (context) => {
  const trip = context === 'activity' ? seed() : seed({
      ...input, purchases: [{ key: 'ticket', kind: 'train', title: 'Train ticket', legKey: 'out' }], actions: [],
    }), purchase = trip.purchases[0]!
  const templated = committed(run(trip, { kind: 'applyPurchaseTemplates', id: purchase.id, expectedRevision: 1 })).trip
  const action = templated.actions.find(row => row.templateKey === (context === 'activity' ? 'hotel.checkin' : 'train.buy'))!
  const edited = committed(run(templated, {
    kind: 'updateAction', id: action.id, expectedRevision: action.revision, input: { ...action, title: 'Reviewed preparation' },
  })).trip
  expect(edited.actions.find(row => row.id === action.id)).toMatchObject({
    title: 'Reviewed preparation', purchaseId: purchase.id, revision: 2,
    ...(context === 'activity' ? { activityId: purchase.activityId } : { legId: purchase.legId }),
  })
  const completed = committed(run(edited, { kind: 'completeAction', id: action.id, expectedRevision: 2 })).trip
  expect(context === 'activity' ? completed.activities[0]!.status : completed.purchases[0]!.procurementStatus)
    .toBe(context === 'activity' ? 'done' : 'secured')
  const restored = committed(run(completed, { kind: 'restoreAction', id: action.id, expectedRevision: 3 })).trip
  expect(context === 'activity' ? restored.activities[0]!.status : restored.purchases[0]!.procurementStatus).toBe('planned')
})
it('refuses unrelated multiple links while editing a purchase template', () => {
  const trip = seed(), purchase = trip.purchases[0]!
  const templated = committed(run(trip, { kind: 'applyPurchaseTemplates', id: purchase.id, expectedRevision: 1 })).trip
  const action = templated.actions.find(row => row.templateKey === 'hotel.checkin')!
  expect(run(templated, {
    kind: 'updateAction', id: action.id, expectedRevision: action.revision,
    input: { ...action, legId: trip.legs[0]!.id },
  })).toMatchObject({ status: 'rejected', reason: 'travel.error.exclusive' })
})
it('moves sibling activities in persisted display order without renumbering unrelated records', () => {
  const trip = seed({
      title: 'Activities', legs: [input.legs[0]!], activities: [
        { key: 'one', title: 'First', kind: 'activity', legKey: 'out' },
        { key: 'unrelated', title: 'Unrelated', kind: 'activity' },
        { key: 'two', title: 'Second', kind: 'activity', legKey: 'out' },
      ],
    }), [one, unrelated, two] = trip.activities
  const moved = committed(run(trip, { kind: 'moveActivity', id: two!.id, expectedRevision: 1, direction: 'up' })).trip
  expect(moved.activities.map(row => row.id)).toEqual([two!.id, unrelated!.id, one!.id])
  expect(moved.activities.find(row => row.id === unrelated!.id)).toEqual(unrelated)
  expect(moved.activities.find(row => row.id === one!.id)).toMatchObject({ sequence: 1, revision: 2 })
  expect(moved.activities.find(row => row.id === two!.id)).toMatchObject({ sequence: 0, revision: 2 })
  expect(run(moved, { kind: 'moveActivity', id: two!.id, expectedRevision: 2, direction: 'up' })).toMatchObject({ status: 'noop' })
})
it('keeps remaining transport versions after deletion and appends beyond existing sequence gaps', () => {
  const trip = seed({ title: 'Route', legs: [...input.legs, { ...input.legs[1]!, key: 'third' }] })
  const last = trip.legs[2]!, deleted = committed(run(trip, {
    kind: 'deleteLeg', id: trip.legs[1]!.id, expectedRevision: 1,
  })).trip
  expect(deleted.legs[1]).toEqual(last)
  const appended = committed(run(deleted, {
    kind: 'createLeg', tripId: trip.id, expectedTripRevision: deleted.revision, input: last,
  })).trip
  expect(appended.legs[2]).toMatchObject({ sequence: 3, revision: 1 })
  expect(appended.legs[2]!.id).not.toBe(last.id)
})
