/** Content-free construction and occurrence selection reuse Schedule's time arithmetic. */
import { assertNever } from '@deepseek-ai/dsh-util-values'
import {
  createAfterScheduleRecord, createAtScheduleRecord, createEveryScheduleRecord, createDailyScheduleRecord,
  createWeeklyScheduleRecord, createCronScheduleRecord, createRRuleScheduleRecord, resolveEveryOccurrence,
  resolveDailyOccurrence, resolveWeeklyOccurrence, resolveCronOccurrence, resolveRRuleOccurrence,
  parseDailyInput, parseWeeklyInput, parseCronInput, normalizeRRule, parseAtInput,
} from './domain.ts'
import type { RecurringOccurrence } from './domain.ts'
import type { ScheduleRule } from './execution-types.ts'
import type { ScheduleId, ScheduleTiming } from './types.ts'

/**
 * Resolve explicit timing without creating reminder content.
 * @param id - Task identity.
 * @param title - User-facing name.
 * @param timing - Validated timing selector.
 * @param now - Acceptance time in epoch milliseconds.
 * @returns The normal rule with its first future occurrence.
 */
export function createExecutionRule(id: ScheduleId, title: string, timing: ScheduleTiming, now: number): ScheduleRule {
  switch (timing.kind) {
    case 'after': return createAfterScheduleRecord(id, undefined, timing.after_seconds, now, title)
    case 'at': return createAtScheduleRecord(id, undefined, timing.at, now, title)
    case 'every': return createEveryScheduleRecord(id, undefined, timing.every_seconds, now, title)
    case 'daily': return createDailyScheduleRecord(id, undefined, timing.daily, now, title)
    case 'weekly': return createWeeklyScheduleRecord(id, undefined, timing.weekly, now, title)
    case 'cron': return createCronScheduleRecord(id, undefined, timing.cron, now, title)
    case 'rrule': return createRRuleScheduleRecord(id, title, undefined, timing.rrule, now)
  }
  return assertNever(timing)
}

/**
 * Read timing fields without recalculating a committed occurrence.
 * @param task - Stored identity, timing selector and authoritative instant.
 * @returns Normal timing fields suitable for dispatch and presentation.
 */
export function storedExecutionRule(task: { id: ScheduleId; title: string; timing: ScheduleTiming; scheduledAt: string }): ScheduleRule {
  const { id, title, scheduledAt, timing } = task
  const common = { id, title, scheduledAt }
  switch (timing.kind) {
    case 'after': return { ...common, kind: 'after', afterSeconds: timing.after_seconds }
    case 'at': parseAtInput(timing.at); return { ...common, kind: 'at' }
    case 'every': return { ...common, kind: 'every', everySeconds: timing.every_seconds }
    case 'daily': return { ...common, kind: 'daily', ...parseDailyInput(timing.daily) }
    case 'weekly': return { ...common, kind: 'weekly', ...parseWeeklyInput(timing.weekly) }
    case 'cron': return { ...common, kind: 'cron', ...parseCronInput(timing.cron) }
    case 'rrule': return { ...common, kind: 'rrule', rrule: normalizeRRule(timing.rrule) }
  }
  return assertNever(timing)
}

/**
 * Collapse missed occurrences using the existing rule's arithmetic.
 * @param rule - Rule with its committed next occurrence.
 * @param now - Admission time.
 * @returns The latest due occurrence and optional successor.
 */
export function executionOccurrence(rule: ScheduleRule, now: number): RecurringOccurrence {
  switch (rule.kind) {
    case 'after': case 'at': return { occurrenceAt: rule.scheduledAt }
    case 'every': return resolveEveryOccurrence(rule, now)
    case 'daily': return resolveDailyOccurrence(rule, now)
    case 'weekly': return resolveWeeklyOccurrence(rule, now)
    case 'cron': return resolveCronOccurrence(rule, now)
    case 'rrule': return resolveRRuleOccurrence(rule, now)
  }
  return assertNever(rule)
}
