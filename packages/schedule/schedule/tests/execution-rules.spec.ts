/** Registered executions retain all seven authoritative timing selectors without message content. */
import { expect, it } from 'vitest'
import { ScheduleId } from '../src/domain.ts'
import { createExecutionRule, executionOccurrence, storedExecutionRule } from '../src/execution-rule.ts'
import type { ScheduleTiming } from '../src/types.ts'

const timing: ScheduleTiming[] = [
  { kind: 'after', after_seconds: 60 },
  { kind: 'at', at: '2026-11-14T09:00:00.000Z' },
  { kind: 'every', every_seconds: 3600 },
  { kind: 'daily', daily: { time: '09:00:00', time_zone: 'UTC' } },
  { kind: 'weekly', weekly: { time: '09:00:00', time_zone: 'UTC', weekdays: [1, 6] } },
  { kind: 'cron', cron: { expression: '0 9 * * *', time_zone: 'UTC' } },
  { kind: 'rrule', rrule: 'DTSTART:20261114T090000Z\nRRULE:FREQ=DAILY' },
]

it.each(timing)('retains $kind timing and the committed occurrence after a read', (value) => {
  const now = Date.parse('2026-11-14T01:00:00.000Z'), id = ScheduleId('registered-rule')
  const rule = createExecutionRule(id, 'Native execution', value, now)
  expect(rule).not.toHaveProperty('prompt')
  expect(rule.kind).toBe(value.kind)
  expect(storedExecutionRule({ id, title: rule.title, timing: value, scheduledAt: rule.scheduledAt })).toEqual(rule)
  const occurrence = executionOccurrence(rule, Date.parse(rule.scheduledAt))
  expect(occurrence.occurrenceAt).toBe(rule.scheduledAt)
  if (value.kind === 'after' || value.kind === 'at') expect(occurrence.nextScheduledAt).toBeUndefined()
  else expect(Date.parse(occurrence.nextScheduledAt!)).toBeGreaterThan(Date.parse(rule.scheduledAt))
})
