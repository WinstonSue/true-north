import assert from 'node:assert/strict';
import test from 'node:test';
import { blockingActionIds, prepareTripDraft } from '../../../shared/domain.ts';

const base = {
  title: '京都',
  startDate: '2026-10-01',
  endDate: '2026-10-03',
  timeZone: 'Asia/Shanghai',
};

test('a draft keeps child order and forces CNY estimated costs', () => {
  const prepared = prepareTripDraft({
    ...base,
    currency: 'USD',
    items: [
      { key: 'stay', kind: 'stay', title: '町屋', startAt: '2026-10-01', endAt: '2026-10-04' },
      { key: 'walk', kind: 'activity', title: '清水寺', startAt: '2026-10-02T02:00:00.000Z' },
    ],
    costs: [{ title: '门票', amount: 40, paymentStatus: 'estimated' }],
  });
  assert.equal(prepared.ok, true);
  if (!prepared.ok) return;
  assert.equal(prepared.value.currency, 'CNY');
  assert.deepEqual(
    prepared.value.items.map((item) => item.sequence),
    [0, 1],
  );
  assert.equal(prepared.value.costs[0]?.paymentStatus, 'estimated');
});

test('dates, unknown kinds, and duplicate keys are rejected', () => {
  assert.equal(prepareTripDraft({ ...base, startDate: '2026-10-04' }).ok, false);
  assert.equal(
    prepareTripDraft({
      ...base,
      items: [{ key: 'x', kind: 'spaceship' as 'activity', title: '飞', startAt: '2026-10-01' }],
    }).ok,
    false,
  );
  const duplicate = prepareTripDraft({
    ...base,
    items: [
      { key: 'same', kind: 'meal', title: '早餐', startAt: '2026-10-01' },
      { key: 'same', kind: 'meal', title: '午餐', startAt: '2026-10-01' },
    ],
  });
  assert.equal(duplicate.ok, false);
});

test('a non-stay item cannot end after the trip, and linked actions block deletion', () => {
  const outside = prepareTripDraft({
    ...base,
    items: [{ kind: 'activity', title: '夜车', startAt: '2026-10-01', endAt: '2026-10-04' }],
  });
  assert.equal(outside.ok, false);
  assert.deepEqual(
    blockingActionIds(
      [{ id: 'a1', scheduleMode: 'relative', anchorType: 'itinerary', anchorId: 'item-1', itineraryItemId: 'item-1' }],
      { itemId: 'item-1' },
    ),
    ['a1'],
  );
});
