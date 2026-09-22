import assert from 'node:assert/strict';
import test from 'node:test';
import { computeDueAt, growthTodoBody } from '../../../shared/schedule.ts';

const trip = { startDate: '2026-10-01', endDate: '2026-10-05', timeZone: 'Asia/Shanghai' };

test('absolute due time is interpreted in the trip time zone', () => {
  const result = computeDueAt({
    scheduleMode: 'absolute',
    absoluteDueAt: '2026-10-02T01:30:00.000Z',
    trip,
  });
  assert.equal(result.error, undefined);
  assert.equal(growthTodoBody({ title: '值机', dueAt: result.dueAt }, trip.timeZone)?.planStartTime, '09:30');
});

test('relative offsets use trip and itinerary anchors', () => {
  const before = computeDueAt({
    scheduleMode: 'relative',
    anchorType: 'trip',
    anchorPoint: 'start',
    offsetMinutes: -180,
    trip,
  });
  assert.equal(growthTodoBody({ title: '准备', dueAt: before.dueAt }, trip.timeZone)?.planDate, '2026-09-30');

  const after = computeDueAt({
    scheduleMode: 'relative',
    anchorType: 'trip',
    anchorPoint: 'end',
    offsetMinutes: 60,
    trip,
  });
  assert.equal(growthTodoBody({ title: '返程', dueAt: after.dueAt }, trip.timeZone)?.planDate, '2026-10-06');

  const moved = computeDueAt({
    scheduleMode: 'relative',
    anchorType: 'itinerary',
    anchorPoint: 'start',
    offsetMinutes: -120,
    trip,
    item: { startAt: '2026-10-03T08:00:00.000Z' },
  });
  const later = computeDueAt({
    scheduleMode: 'relative',
    anchorType: 'itinerary',
    anchorPoint: 'start',
    offsetMinutes: -120,
    trip,
    item: { startAt: '2026-10-03T10:00:00.000Z' },
  });
  assert.notEqual(moved.dueAt, later.dueAt);
});

test('invalid dates and missing anchors are rejected', () => {
  assert.equal(computeDueAt({ scheduleMode: 'absolute', absoluteDueAt: 'tomorrow', trip }).error, 'travel.error.date');
  assert.equal(
    computeDueAt({ scheduleMode: 'relative', anchorType: 'itinerary', anchorPoint: 'start', trip }).error,
    'travel.error.anchor',
  );
});
