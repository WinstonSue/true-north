import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeSuggestTrip, prepareTripDraft } from '../../../shared/domain.ts';

test('a pasted guide becomes a local draft and cannot claim paid costs', () => {
  const draft = normalizeSuggestTrip({
    title: '杭州',
    startDate: '2026-11-01',
    endDate: '2026-11-02',
    items: [{ kind: 'attraction', title: '西湖', startAt: '2026-11-01' }],
    costs: [{ title: '船票', amount: 80, paymentStatus: 'paid' }],
  });
  assert.equal(draft.ok, true);
  if (!draft.ok) return;
  assert.equal(draft.value.costs[0]?.paymentStatus, 'estimated');
  assert.equal(draft.value.actions.length, 0);
});

test('unknown kinds and illegal dates never become a savable draft', () => {
  assert.equal(normalizeSuggestTrip({ title: '坏日期', startDate: '2026-12-03', endDate: '2026-12-01' }).ok, false);
  assert.equal(
    prepareTripDraft({
      title: '类型',
      startDate: '2026-12-01',
      endDate: '2026-12-02',
      bookings: [{ kind: 'rocket' as 'flight', title: '火箭' }],
    }).ok,
    false,
  );
});
