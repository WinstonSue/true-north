/** Public JSON parser shared by reviewed Growth consumers. */
import { parseRepeatRule } from './recurrence/parser.ts'
import type { GrowthRepeatRule } from './types.ts'

/**
 * Parse the complete recurrence variants before presenting or confirming a suggestion.
 * @param input - Untrusted JSON from a tool, form or workflow command.
 * @returns a detached rule or field-addressed validation issues; no record is written.
 */
export function parseGrowthRepeatRule(
  input: unknown,
): { ok: true; value: GrowthRepeatRule } | { ok: false; issues: { path: string; code: string; message: string }[] } {
  if (input && typeof input === 'object' && 'repeatMode' in input && input.repeatMode === 'weeklyGoal') {
    const { repeatMode, ...fields } = input
    if ('repeatConfig' in fields && fields.repeatConfig && typeof fields.repeatConfig === 'object' &&
        'days' in fields.repeatConfig && Object.keys(fields.repeatConfig).length === 1) {
      const { repeatConfig, ...rest } = fields
      const days = repeatConfig.days
      const parsed = parseRepeatRule({ ...rest, repeatMode: 'daily' })
      if (parsed.ok && parsed.value.repeatEndMode === 'forever' && typeof days === 'number' &&
          Number.isInteger(days) && days >= 1 && days <= 7)
        return { ok: true, value: { repeatMode, repeatConfig: { days }, repeatStartDate: parsed.value.repeatStartDate, repeatEndMode: 'forever' } }
    }
    return { ok: false, issues: [{ path: 'repeatConfig.days', code: 'invalid_value', message: 'Choose 1–7 days per week and an ongoing habit.' }] }
  }
  return parseRepeatRule(input)
}
