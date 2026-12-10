import assert from 'node:assert/strict'
import { test } from 'vitest'
import { addMinutes, assertOrdered, calendarDay, computeDueAt, dispatchBody, parseNaive, splitDue } from '../src/schedule.ts'
const trip = { startAt: '2026-10-01T08:00', endAt: '2026-10-05T18:00' }
test('calendar values reject offsets and keep the written clock time', () => {
  assert.equal(parseNaive('2026-10-01T09:30Z'), null)
  assert.equal(parseNaive('2026-10-01T09:30+08:00'), null)
  assert.equal(calendarDay('2026-10-01T09:30'), '2026-10-01')
  const result = computeDueAt({ scheduleMode: 'absolute', absoluteDueAt: '2026-10-01T09:30', trip })
  assert.equal(result.dueAt, '2026-10-01T09:30')
  assert.equal(dispatchBody({ title: '值机', dueAt: result.dueAt })?.dueTime, '09:30')
  assert.equal(splitDue(result.dueAt)?.dueDate, '2026-10-01')
})
test('minute offsets stay on the calendar and can cross midnight', () => {
  const before = computeDueAt({ scheduleMode: 'relative', anchorType: 'trip', anchorPoint: 'start', offsetMinutes: -150, trip })
  assert.equal(before.dueAt, '2026-10-01T05:30')
  const previousDay = addMinutes('2026-10-01T00:30', -120)
  assert.equal(previousDay, '2026-09-30T22:30')
  const after = computeDueAt({ scheduleMode: 'relative', anchorType: 'trip', anchorPoint: 'end', offsetMinutes: 90, trip })
  assert.equal(after.dueAt, '2026-10-05T19:30')
})
test('a leg anchor uses that leg and a missing anchor fails', () => {
  const due = computeDueAt({
    scheduleMode: 'relative',
    anchorType: 'leg',
    anchorPoint: 'start',
    offsetMinutes: -60,
    trip,
    anchor: { startAt: '2026-10-02T11:00', endAt: '2026-10-02T13:00' },
  })
  assert.equal(due.dueAt, '2026-10-02T10:00')
  assert.equal(computeDueAt({ scheduleMode: 'relative', anchorType: 'activity', anchorPoint: 'start', trip }).error, 'travel.error.anchor')
  assert.equal(assertOrdered('2026-10-03T10:00', '2026-10-03T09:00'), 'travel.error.range')
})
