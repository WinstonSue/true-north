/** Published Chinese holiday adjustments supplement the dependency's retained historical years. */
import dayjs, { type Dayjs } from 'dayjs'
import { getSupportedYears, isWorkday } from 'chinese-holiday-calendar'
import { HarnessError } from '@deepseek-ai/dsh-error'

/** A missing annual announcement cannot safely become a weekday approximation. */
export class CalendarYearUnavailable extends HarnessError {
  /** @param year - Year whose official workday adjustments are unavailable. */
  constructor(readonly year: number) {
    super(
      `Chinese calendar data for ${year} is unavailable. Update calendar data before scheduling that year.`,
      'GROWTH_CALENDAR_YEAR_UNSUPPORTED',
    )
  }
}

// State Council notices: https://www.beijing.gov.cn/zhengce/zhengcefagui/202511/t20251104_4258873.html
// https://www.gov.cn/zhengce/content/202611/content_7085101.htm
const supplements: Readonly<
  Record<
    number,
    {
      holidays: readonly (readonly [string, string])[]
      makeup: readonly string[]
    }
  >
> = {
  2026: {
    holidays: [
      ['2026-01-01', '2026-01-03'],
      ['2026-02-15', '2026-02-23'],
      ['2026-04-04', '2026-04-06'],
      ['2026-05-01', '2026-05-05'],
      ['2026-06-19', '2026-06-21'],
      ['2026-09-25', '2026-09-27'],
      ['2026-10-01', '2026-10-07'],
    ],
    makeup: ['2026-01-04', '2026-02-14', '2026-02-28', '2026-05-09', '2026-09-20', '2026-10-10'],
  },
  2027: {
    holidays: [
      ['2027-01-01', '2027-01-03'],
      ['2027-02-05', '2027-02-13'],
      ['2027-04-03', '2027-04-05'],
      ['2027-05-01', '2027-05-05'],
      ['2027-06-09', '2027-06-09'],
      ['2027-09-15', '2027-09-15'],
      ['2027-10-01', '2027-10-07'],
    ],
    makeup: ['2027-01-31', '2027-02-14', '2027-05-08', '2027-09-26', '2027-10-09'],
  },
}

/**
 * Classify a date using a supported annual Chinese holiday schedule.
 * @param date - Valid local calendar date.
 * @returns whether it is a workday, including published make-up days.
 * @throws CalendarYearUnavailable before an unsupported year can be approximated.
 */
export function chineseWorkday(date: Dayjs): boolean {
  const annual = supplements[date.year()],
    key = date.format('YYYY-MM-DD')
  if (!annual) {
    if (!getSupportedYears().includes(date.year())) throw new CalendarYearUnavailable(date.year())
    return isWorkday(key)
  }
  if (annual.makeup.includes(key)) return true
  if (annual.holidays.some(([start, end]) => key >= start && key <= end)) return false
  return date.day() >= 1 && date.day() <= 5
}

/**
 * Find the next matching workday or rest day without crossing into guessed annual data.
 * @param date - Date after which the search begins.
 * @param workday - True selects workdays; false selects rest days.
 * @param untilDate - Inclusive YYYY-MM-DD limit, when the rule has a last date.
 * @returns the next supported matching calendar date, or null after the last date.
 * @throws CalendarYearUnavailable when the next year has no supported announcement.
 */
export function nextChineseDay(date: Date, workday: boolean, untilDate?: string): Dayjs | null {
  let next = dayjs(date).add(1, 'day')
  while (untilDate === undefined || next.format('YYYY-MM-DD') <= untilDate) {
    if (chineseWorkday(next) === workday) return next
    next = next.add(1, 'day')
  }
  return null
}
