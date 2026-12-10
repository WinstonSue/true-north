/** Resolve local travel payment times only when producing an offset-bearing ledger input. */
import { formatFourDigitYearInstant, parseLocalCalendar, resolveLocalInstant } from '@deepseek-ai/dsh-util-time'
/**
 * Resolve a validated Travel calendar value in the deployment's explicit payment timezone.
 * @param local - Date-only or minute-resolution local payment timestamp.
 * @param timeZone - Canonical deployment timezone validated at plugin load.
 * @returns an exact UTC instant, or null for a nonexistent local calendar time.
 */
export function postingInstant(local: string, timeZone: string): string | null {
  const [date, clock = '00:00'] = local.split('T')
  if (!date) return null
  const parsed = parseLocalCalendar(date, `${clock}:00`)
  if (parsed.kind === 'rejected') return null
  const epoch = resolveLocalInstant(parsed.time, timeZone)
  return epoch === undefined ? null : formatFourDigitYearInstant(epoch) ?? null
}
