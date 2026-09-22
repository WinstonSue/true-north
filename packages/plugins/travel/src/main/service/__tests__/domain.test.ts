import assert from 'node:assert/strict';
import test from 'node:test';
import {
  blockingActionIds,
  completionPlan,
  expenseCommandBody,
  normalizeSuggestTrip,
  prepareTripDraft,
  restoreTargets,
} from '../../../shared/domain.ts';
import { expenseCreateKey, todoCreateKey, todoUpdateKey } from '../../../shared/keys.ts';

const base = {
  title: '杭州',
  startDate: '2026-10-01',
  endDate: '2026-10-03',
  timeZone: 'Asia/Shanghai',
};

test('prepareTripDraft rejects bad dates, kinds, and duplicate keys', () => {
  assert.equal(prepareTripDraft({ ...base, startDate: '2026-10-04', endDate: '2026-10-01' }).ok, false);
  const kind = prepareTripDraft({
    ...base,
    items: [{ kind: 'spaceship' as 'activity', title: '飞', startAt: '2026-10-01T02:00:00.000Z' }],
  });
  assert.equal(kind.ok, false);
  const duplicate = prepareTripDraft({
    ...base,
    items: [
      { key: 'a', kind: 'activity', title: '一', startAt: '2026-10-01T02:00:00.000Z' },
      { key: 'a', kind: 'meal', title: '二', startAt: '2026-10-01T04:00:00.000Z' },
    ],
  });
  assert.equal(duplicate.ok, false);
});

test('a valid draft keeps costs estimated and does not invent external links', () => {
  const result = normalizeSuggestTrip({
    ...base,
    currency: 'USD',
    items: [{ key: 'day', kind: 'attraction', title: '西湖', startAt: '2026-10-02T02:00:00.000Z' }],
    actions: [{ title: '出发', scheduleMode: 'absolute', absoluteDueAt: '2026-10-02T01:00:00.000Z' }],
    costs: [{ title: '门票', amount: 80, paymentStatus: 'paid', currency: 'USD' }],
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.currency, 'CNY');
  assert.equal(result.value.costs[0]?.paymentStatus, 'estimated');
  assert.equal('expenseUri' in result.value.costs[0], false);
  assert.equal('todoUri' in result.value.actions[0], false);
});

test('completion and restore only touch the automatic effect', () => {
  const plan = completionPlan({
    actionStatus: 'pending',
    effect: 'mark_booking_booked',
    completedAt: '2026-10-01T00:00:00.000Z',
    booking: { id: 'b1', status: 'needed' },
  });
  assert.equal(plan.bookingStatus, 'booked');
  assert.equal(plan.snapshot.booking?.status, 'needed');
  const restored = restoreTargets({
    snapshot: plan.snapshot,
    booking: { id: 'b1', status: 'booked' },
  });
  assert.equal(restored.bookingStatus, 'needed');
  const edited = restoreTargets({
    snapshot: plan.snapshot,
    booking: { id: 'b1', status: 'cancelled' },
  });
  assert.equal(edited.bookingStatus, undefined);
});

test('deleting an anchored item is blocked and expense keys stay stable', () => {
  const blocked = blockingActionIds(
    [{ id: 'a1', scheduleMode: 'relative', anchorType: 'itinerary', anchorId: 'item-1', itineraryItemId: 'item-1' }],
    { itemId: 'item-1' },
  );
  assert.deepEqual(blocked, ['a1']);
  assert.equal(todoCreateKey('a1'), 'travel:action:a1:growth.createTodo');
  assert.equal(todoUpdateKey('a1', 3), 'travel:action:a1:growth.updateTodo:r3');
  assert.equal(expenseCreateKey('c1'), 'travel:cost:c1:expense.createTransaction');
  const body = expenseCommandBody({
    id: 'c1',
    tripId: 't1',
    title: '高铁',
    amount: 120,
    currency: 'CNY',
    occurredAt: '2026-10-01T00:00:00.000Z',
    paymentStatus: 'paid',
  });
  assert.equal('reason' in body, false);
});
