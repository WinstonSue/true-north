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
  return parseRepeatRule(input)
}
