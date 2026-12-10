/** Published holiday and make-up dates must override weekday approximations. */
import dayjs from 'dayjs'
import { describe, expect, it } from 'vitest'
import { chineseWorkday } from '../../src/recurrence/chinese-calendar.ts'
import { calculateNextDate } from '../../src/recurrence/next.ts'
import { isValidDate } from '../../src/recurrence/valid.ts'

describe('published Chinese workday adjustments', () => {
  it.each([
    ['2026-01-01', false],
    ['2026-01-04', true],
    ['2026-02-14', true],
    ['2026-02-16', false],
    ['2026-05-09', true],
    ['2026-09-20', true],
    ['2026-10-01', false],
    ['2026-10-10', true],
    ['2027-01-31', true],
    ['2027-02-08', false],
    ['2027-02-14', true],
    ['2027-05-08', true],
    ['2027-06-09', false],
    ['2027-09-15', false],
    ['2027-09-26', true],
    ['2027-10-09', true],
  ])('classifies %s from its published annual schedule', (date, workday) => {
    expect(chineseWorkday(dayjs(date))).toBe(workday)
  })
  it('uses the next supported year when a workday search crosses a holiday break', () => {
    const result = calculateNextDate(dayjs('2026-12-31'), {
      repeatMode: 'workdays',
      repeatEndMode: 'forever',
      repeatStartDate: '2026-01-01',
    })
    expect(result.ok && result.value?.format('YYYY-MM-DD')).toBe('2027-01-04')
  })
  it('validates the first occurrence against holidays and make-up weekends', () => {
    const rule = { repeatMode: 'workdays', repeatEndMode: 'forever', repeatStartDate: '2026-01-01' }
    expect(isValidDate(dayjs('2026-01-01'), rule)).toEqual({ ok: true, value: false })
    expect(isValidDate(dayjs('2026-01-04'), rule)).toEqual({ ok: true, value: true })
  })
  it('refuses an unsupported annual calendar instead of silently using Monday to Friday', () => {
    const rule = { repeatMode: 'workdays', repeatEndMode: 'forever', repeatStartDate: '2028-01-01' }
    expect(isValidDate(dayjs('2028-01-03'), rule)).toMatchObject({
      ok: false,
      issues: [{ path: 'repeat.calendar', code: 'invalid_value' }],
    })
    expect(calculateNextDate(dayjs('2027-12-31'), rule)).toMatchObject({
      ok: false,
      issues: [{ path: 'repeat.calendar', code: 'invalid_value' }],
    })
  })
  it('ends a bounded workday rule without looking up calendar data beyond its last date', () => {
    expect(
      calculateNextDate(dayjs('2027-12-31'), {
        repeatMode: 'workdays',
        repeatEndMode: 'toDate',
        repeatEndDate: '2027-12-31',
        repeatStartDate: '2027-12-31',
      }),
    ).toEqual({ ok: true, value: null })
  })
  it('ends a rest-day rule when only known workdays remain before its last date', () => {
    expect(
      calculateNextDate(dayjs('2027-12-26'), {
        repeatMode: 'restDay',
        repeatEndMode: 'toDate',
        repeatEndDate: '2027-12-31',
        repeatStartDate: '2027-12-26',
      }),
    ).toEqual({ ok: true, value: null })
  })
})
