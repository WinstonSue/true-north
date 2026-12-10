import { brandString } from '@deepseek-ai/dsh-brand'
import type { TravelId } from '../src/types.ts'
import assert from 'node:assert/strict'
import { test } from 'vitest'
import {
  blockingActionIds,
  completionPlan,
  deriveTripSpan,
  normalizeSuggestTrip,
  postingCommandBody,
  prepareTripDraft,
  restoreTargets,
} from '../src/domain.ts'
import { actionDispatchKey, purchasePostingKey } from '../src/keys.ts'
const legs = [
  { key: 'out', origin: '上海', destination: '杭州', departAt: '2026-10-01T08:00', arriveAt: '2026-10-01T10:00' },
  { key: 'back', origin: '杭州', destination: '上海', departAt: '2026-10-03T18:00', arriveAt: '2026-10-03T20:00' },
]
test('prepareTripDraft derives the trip from ordered legs and rejects a missing route', () => {
  const prepared = prepareTripDraft({ title: '杭州', legs })
  assert.equal(prepared.ok, true)
  if (!prepared.ok)
    return
  assert.equal(prepared.value.origin, '上海')
  assert.equal(prepared.value.destination, '上海')
  assert.equal(prepared.value.startAt, '2026-10-01T08:00')
  assert.equal(prepared.value.endAt, '2026-10-03T20:00')
  assert.equal(prepareTripDraft({ title: '空', legs: [] }).ok, false)
  assert.equal(prepareTripDraft({
    title: '反',
    legs: [
      {
        ...legs[0]!,
        departAt: '2026-10-02T10:00',
        arriveAt: '2026-10-01T08:00',
      },
    ],
  }).ok, false)
})
test('a valid draft keeps purchases estimated and does not invent external links', () => {
  const result = normalizeSuggestTrip({
    title: '杭州',
    currency: 'USD',
    legs,
    activities: [{ key: 'lake', kind: 'attraction', title: '西湖', startAt: '2026-10-02T09:00' }],
    actions: [{ title: '出发', scheduleMode: 'absolute', absoluteDueAt: '2026-10-01T07:00' }],
    purchases: [{ title: '门票', amount: 80, kind: 'ticket', paymentStatus: 'paid', currency: 'USD' }],
  })
  assert.equal(result.ok, true)
  if (!result.ok)
    return
  assert.equal(result.value.currency, 'CNY')
  assert.equal(result.value.purchases[0]?.paymentStatus, 'estimated')
  assert.equal('externalUri' in result.value.purchases[0], false)
  assert.equal('externalUri' in result.value.actions[0]!, false)
})
test('completion and restore only touch the automatic effect', () => {
  const plan = completionPlan({
    actionStatus: 'pending',
    effect: 'mark_purchase_secured',
    completedAt: '2026-10-01T00:00',
    purchase: { id: brandString<TravelId>('p1'), procurementStatus: 'planned' },
  })
  assert.equal(plan.procurementStatus, 'secured')
  assert.equal(plan.snapshot.purchase?.procurementStatus, 'planned')
  const restored = restoreTargets({
    snapshot: plan.snapshot,
    purchase: { id: brandString<TravelId>('p1'), procurementStatus: 'secured' },
  })
  assert.equal(restored.procurementStatus, 'planned')
  const edited = restoreTargets({
    snapshot: plan.snapshot,
    purchase: { id: brandString<TravelId>('p1'), procurementStatus: 'cancelled' },
  })
  assert.equal(edited.procurementStatus, undefined)
})
test('deleting an anchored record is blocked and request keys follow the revision', () => {
  const blocked = blockingActionIds([
    {
      id: brandString<TravelId>('a1'),
      scheduleMode: 'relative',
      anchorType: 'leg',
      anchorId: brandString<TravelId>('leg-1'),
      legId: brandString<TravelId>('leg-1'),
    },
  ], { legId: brandString<TravelId>('leg-1') })
  assert.deepEqual(blocked, ['a1'])
  assert.equal(actionDispatchKey('a1', 3), 'travel:action:a1:requestActionDispatch:r3')
  assert.equal(purchasePostingKey('p1', 2), 'travel:purchase:p1:requestPurchasePosting:r2')
  assert.deepEqual(deriveTripSpan([
    { sequence: 1, origin: '杭州', destination: '上海', departAt: '2026-10-03T18:00', arriveAt: '2026-10-03T20:00' },
    { sequence: 0, origin: '上海', destination: '杭州', departAt: '2026-10-01T08:00', arriveAt: '2026-10-01T10:00' },
  ]), {
    origin: '上海',
    destination: '上海',
    startAt: '2026-10-01T08:00',
    endAt: '2026-10-03T20:00',
  })
  const body = postingCommandBody({ title: '门票', amount: 80, currency: 'CNY', occurredAt: '2026-10-02T12:00', paymentStatus: 'paid' })
  assert.equal('reason' in body, false)
  assert.equal('reason' in postingCommandBody({
    title: '门票',
    amount: 80,
    currency: 'CNY',
    occurredAt: '2026-10-02T12:00',
    paymentStatus: 'estimated',
  }), true)
})
