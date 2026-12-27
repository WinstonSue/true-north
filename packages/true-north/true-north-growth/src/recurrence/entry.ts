/** Shared recurrence validation and first occurrence for confirmation and review. */
import dayjs from 'dayjs'
import { RepeatEndMode, RepeatMode } from './values.ts'
import { calculateNextDate } from './next.ts'
import { parseRepeatRule, type ParseResult } from './parser.ts'
import { isValidDate } from './valid.ts'
export { weeklyProgress } from '../weekly.ts'
export * from './parser.ts'
export { parseGrowthRepeatRule } from '../repeat.ts'

/**
 * Resolve the earliest permitted calendar day on or after the schedule cursor.
 * @param input - Stored or edited recurrence fields.
 * @param cursor - Optional current date for an existing occurrence.
 * @returns Local date or the calendar validation issues.
 */
export function firstOccurrence(input: unknown, cursor?: string): ParseResult<string> {
  const parsed = parseRepeatRule(input)
  if (!parsed.ok) return parsed
  const rule = parsed.value
  let date = cursor && cursor >= rule.repeatStartDate ? cursor : rule.repeatStartDate
  if (rule.repeatMode !== RepeatMode.NONE) {
    const valid = isValidDate(dayjs(date), rule)
    if (!valid.ok) return valid
    if (!valid.value) {
      const next = calculateNextDate(dayjs(date).subtract(1, 'day'), rule)
      if (!next.ok) return next
      if (!next.value) return { ok: false, issues: [
        { path: 'repeat', code: 'invalid_value', message: 'The recurrence has no valid first occurrence.' },
      ] }
      date = next.value.format('YYYY-MM-DD')
    }
  }
  if (rule.repeatEndMode === RepeatEndMode.TO_DATE && date > rule.repeatEndDate) return { ok: false, issues: [
    { path: 'repeatEndDate', code: 'invalid_value', message: 'The occurrence is later than the recurrence end date.' },
  ] }
  return { ok: true, value: date }
}
