import dayjs, { Dayjs } from 'dayjs'
import {
  RepeatMode,
  MonthlyType,
  YearlyType,
  TimeUnit,
  RepeatEndMode,
  OrdinalDay,
  OrdinalWeek,
  OrdinalDayType,
  WeekDay,
} from './values.ts'
import {
  parseRepeatRule,
  type ParseResult,
  type RepeatConfigOrdinalDay,
  type RepeatConfigOrdinalWeek,
  type RepeatFormCustom,
  type RepeatFormMonthly,
  type RepeatFormWeekly,
  type RepeatFormYearly,
} from './core.ts'
import { Repeat } from './types.ts'
import { CalendarYearUnavailable, chineseWorkday } from './chinese-calendar.ts'
import {
  isRepeatFormWeeklyConfig,
  isRepeatFormMonthlyConfig,
  isRepeatFormYearlyConfig,
  isRepeatFormCustomConfig,
  isMonthlyTypeDay,
  isMonthlyTypeOrdinalWeek,
  isMonthlyTypeOrdinalDay,
} from './assertion.ts'

/**
 * Check a proposed occurrence against the complete rule and supported calendar data.
 * @param date - Candidate local calendar date.
 * @param input - Untrusted complete rule JSON.
 * @returns membership or field-addressed validation/calendar issues.
 */
export function isValidDate(date: Dayjs, input: unknown): ParseResult<boolean> {
  const parsed = parseRepeatRule(input)
  if (!parsed.ok) return { ok: false, issues: parsed.issues }
  try {
    return { ok: true, value: isValidDateForRule(date, parsed.value) }
  } catch (error) {
    if (!(error instanceof CalendarYearUnavailable)) throw error
    return { ok: false, issues: [{ path: 'repeat.calendar', code: 'invalid_value', message: error.message }] }
  }
}

function isValidDateForRule(date: Dayjs, repeat: Repeat): boolean {
  if (repeat.repeatMode === RepeatMode.NONE) {
    return false
  }

  if (repeat.repeatStartDate && date.isBefore(dayjs(repeat.repeatStartDate), 'day')) {
    return false
  }

  if (
    repeat.repeatEndMode === RepeatEndMode.TO_DATE &&
    repeat.repeatEndDate &&
    date.isAfter(dayjs(repeat.repeatEndDate), 'day')
  ) {
    return false
  }

  if (isRepeatFormWeeklyConfig(repeat)) {
    return isValidWeeklyDate(date, repeat)
  }

  if (isRepeatFormMonthlyConfig(repeat)) {
    return isValidMonthlyDate(date, repeat)
  }

  if (isRepeatFormYearlyConfig(repeat)) {
    return isValidYearlyDate(date, repeat)
  }

  if (isRepeatFormCustomConfig(repeat)) {
    return isValidCustomDate(date, repeat)
  }

  switch (repeat.repeatMode) {
    case RepeatMode.DAILY:
      return true

    case RepeatMode.WEEKDAYS:
      const weekday = date.day()
      return weekday >= 1 && weekday <= 5

    case RepeatMode.WEEKEND:
      const weekendDay = date.day()
      return weekendDay === 0 || weekendDay === 6

    case RepeatMode.WORKDAYS:
      return chineseWorkday(date)
    case RepeatMode.REST_DAY:
      return !chineseWorkday(date)

    default:
      return false
  }
}

function isValidWeeklyDate(date: Dayjs, repeat: RepeatFormWeekly): boolean {
  if (repeat.repeatConfig.weekdays.length === 0) {
    return false
  }

  const currentDayOfWeek = date.day()
  const weekdays = repeat.repeatConfig.weekdays.map((day: number) => (day === 7 ? 0 : day))
  return weekdays.includes(currentDayOfWeek)
}

function isValidMonthlyDate(date: Dayjs, repeat: RepeatFormMonthly): boolean {
  if (isMonthlyTypeDay(repeat.repeatConfig)) {
    const targetDay = repeat.repeatConfig[MonthlyType.DAY]
    return date.date() === targetDay
  }
  if (isMonthlyTypeOrdinalWeek(repeat.repeatConfig)) {
    return isValidOrdinalWeekDate(date, repeat.repeatConfig)
  }
  if (isMonthlyTypeOrdinalDay(repeat.repeatConfig)) {
    return isValidOrdinalDayDate(date, repeat.repeatConfig)
  }

  return false
}

function isValidOrdinalWeekDate(
  date: Dayjs,
  repeatConfig: {
    monthlyType: MonthlyType.ORDINAL_WEEK
    [MonthlyType.ORDINAL_WEEK]: RepeatConfigOrdinalWeek
  },
): boolean {
  const config = repeatConfig[MonthlyType.ORDINAL_WEEK]
  if (config.ordinalWeekdays.length === 0) {
    return false
  }

  const targetWeekday = config.ordinalWeekdays[0] === WeekDay.SUNDAY ? 0 : config.ordinalWeekdays[0]
  const currentDayOfWeek = date.day()

  if (currentDayOfWeek !== targetWeekday) {
    return false
  }

  const firstDayOfMonth = date.startOf('month')
  let occurrence = 1
  let currentDate = firstDayOfMonth

  while (currentDate.isBefore(date, 'day')) {
    if (currentDate.day() === targetWeekday) {
      occurrence++
    }
    currentDate = currentDate.add(1, 'day')
  }

  switch (config.ordinalWeek) {
    case OrdinalWeek.FIRST:
      return occurrence === 1
    case OrdinalWeek.SECOND:
      return occurrence === 2
    case OrdinalWeek.THIRD:
      return occurrence === 3
    case OrdinalWeek.FOURTH:
      return occurrence === 4
    case OrdinalWeek.LAST:
      return isLastOccurrenceInMonth(date, targetWeekday)
    case OrdinalWeek.SECOND_LAST:
      return isSecondLastOccurrenceInMonth(date, targetWeekday)
    default:
      return false
  }
}

function isLastOccurrenceInMonth(date: Dayjs, targetWeekday: number): boolean {
  const lastDate = date.endOf('month')
  let currentDate = lastDate

  while (currentDate.day() !== targetWeekday) {
    currentDate = currentDate.subtract(1, 'day')
  }

  return date.isSame(currentDate, 'day')
}

function isSecondLastOccurrenceInMonth(date: Dayjs, targetWeekday: number): boolean {
  const lastDate = date.endOf('month')
  let lastOccurrence = lastDate

  while (lastOccurrence.day() !== targetWeekday) {
    lastOccurrence = lastOccurrence.subtract(1, 'day')
  }

  const secondLastOccurrence = lastOccurrence.subtract(7, 'day')
  return date.isSame(secondLastOccurrence, 'day')
}

function isValidOrdinalDayDate(
  date: Dayjs,
  repeatConfig: {
    monthlyType: MonthlyType.ORDINAL_DAY
    [MonthlyType.ORDINAL_DAY]: RepeatConfigOrdinalDay
  },
): boolean {
  const config = repeatConfig[MonthlyType.ORDINAL_DAY]
  const { ordinalDay, ordinalDayType } = config

  if (ordinalDayType === OrdinalDayType.DAY) {
    const daysInMonth = date.daysInMonth()
    switch (ordinalDay) {
      case OrdinalDay.FIRST:
        return date.date() === 1
      case OrdinalDay.SECOND:
        return date.date() === 2
      case OrdinalDay.THIRD:
        return date.date() === 3
      case OrdinalDay.FOURTH:
        return date.date() === 4
      case OrdinalDay.FIFTH:
        return date.date() === 5
      case OrdinalDay.LAST:
        return date.date() === daysInMonth
      case OrdinalDay.SECOND_LAST:
        return date.date() === daysInMonth - 1
      default:
        return false
    }
  }

  {
    const isWorkday = ordinalDayType === OrdinalDayType.WORKDAY
    const startOfMonth = date.startOf('month')
    const endOfMonth = date.endOf('month')
    const targetDays: Dayjs[] = []

    let currentDate = startOfMonth
    while (currentDate.isBefore(endOfMonth, 'day') || currentDate.isSame(endOfMonth, 'day')) {
      const dayOfWeek = currentDate.day()
      const isCurrentWorkday = dayOfWeek >= 1 && dayOfWeek <= 5

      if (isWorkday === isCurrentWorkday) {
        targetDays.push(currentDate)
      }
      currentDate = currentDate.add(1, 'day')
    }

    if (targetDays.length === 0) {
      return false
    }

    let targetDate: Dayjs | undefined
    switch (ordinalDay) {
      case OrdinalDay.FIRST:
        targetDate = targetDays[0]
        break
      case OrdinalDay.SECOND:
        targetDate = targetDays[1]
        break
      case OrdinalDay.THIRD:
        targetDate = targetDays[2]
        break
      case OrdinalDay.FOURTH:
        targetDate = targetDays[3]
        break
      case OrdinalDay.FIFTH:
        targetDate = targetDays[4]
        break
      case OrdinalDay.LAST:
        targetDate = targetDays[targetDays.length - 1]
        break
      case OrdinalDay.SECOND_LAST:
        targetDate = targetDays[targetDays.length - 2]
        break
      default:
        return false
    }

    return targetDate ? date.isSame(targetDate, 'day') : false
  }
}

function isValidYearlyDate(date: Dayjs, repeat: RepeatFormYearly): boolean {
  const { yearlyType } = repeat.repeatConfig

  if (yearlyType === YearlyType.MONTH) {
    const monthConfig = repeat.repeatConfig[YearlyType.MONTH]
    const targetMonths = monthConfig.month

    if (targetMonths.length > 0) {
      const currentMonth = date.month() + 1
      if (!targetMonths.includes(currentMonth)) {
        return false
      }
    }

    if (isMonthlyTypeDay(monthConfig)) {
      const targetDay = monthConfig[MonthlyType.DAY]
      return date.date() === targetDay
    }
    if (isMonthlyTypeOrdinalWeek(monthConfig)) {
      return isValidOrdinalWeekDate(date, monthConfig)
    }
    if (isMonthlyTypeOrdinalDay(monthConfig)) {
      return isValidOrdinalDayDate(date, monthConfig)
    }
    return false
  }
  return isValidYearlyOrdinalWeekDate(date, repeat.repeatConfig)
}

function isValidYearlyOrdinalWeekDate(date: Dayjs, repeatConfig: RepeatFormYearly['repeatConfig']): boolean {
  if (repeatConfig.yearlyType !== YearlyType.ORDINAL_WEEK) {
    return false
  }

  const config = repeatConfig[YearlyType.ORDINAL_WEEK]
  if (config.ordinalWeekdays.length === 0) {
    return false
  }

  const targetWeekday = config.ordinalWeekdays[0] === WeekDay.SUNDAY ? 0 : config.ordinalWeekdays[0]

  if (date.day() !== targetWeekday) {
    return false
  }

  const firstDayOfYear = date.startOf('year')
  let occurrence = 1
  let currentDate = firstDayOfYear

  while (currentDate.isBefore(date, 'day')) {
    if (currentDate.day() === targetWeekday) {
      occurrence++
    }
    currentDate = currentDate.add(1, 'day')
  }

  switch (config.ordinalWeek) {
    case OrdinalWeek.FIRST:
      return occurrence === 1
    case OrdinalWeek.SECOND:
      return occurrence === 2
    case OrdinalWeek.THIRD:
      return occurrence === 3
    case OrdinalWeek.FOURTH:
      return occurrence === 4
    case OrdinalWeek.LAST:
      return isLastOccurrenceInYear(date, targetWeekday)
    case OrdinalWeek.SECOND_LAST:
      return isSecondLastOccurrenceInYear(date, targetWeekday)
    default:
      return false
  }
}

function isLastOccurrenceInYear(date: Dayjs, targetWeekday: number): boolean {
  const lastDate = date.endOf('year')
  let currentDate = lastDate

  while (currentDate.day() !== targetWeekday) {
    currentDate = currentDate.subtract(1, 'day')
  }

  return date.isSame(currentDate, 'day')
}

function isSecondLastOccurrenceInYear(date: Dayjs, targetWeekday: number): boolean {
  const lastDate = date.endOf('year')
  let lastOccurrence = lastDate

  while (lastOccurrence.day() !== targetWeekday) {
    lastOccurrence = lastOccurrence.subtract(1, 'day')
  }

  const secondLastOccurrence = lastOccurrence.subtract(7, 'day')
  return date.isSame(secondLastOccurrence, 'day')
}

function isValidCustomDate(date: Dayjs, repeat: RepeatFormCustom & { repeatStartDate: string }): boolean {
  const { interval, intervalUnit } = repeat.repeatConfig
  const startDate = dayjs(repeat.repeatStartDate)

  if (date.isBefore(startDate, 'day')) {
    return false
  }

  const daysDiff = date.diff(startDate, 'day')

  switch (intervalUnit) {
    case TimeUnit.DAY:
      return daysDiff % interval === 0
    case TimeUnit.WEEK:
      return (
        daysDiff % (interval * 7) === 0 &&
        isValidWeeklyDate(date, { repeatMode: RepeatMode.WEEKLY, repeatConfig: repeat.repeatConfig[TimeUnit.WEEK] })
      )
    case TimeUnit.MONTH:
      return (
        date.diff(startDate, 'month') % interval === 0 &&
        isValidMonthlyDate(date, { repeatMode: RepeatMode.MONTHLY, repeatConfig: repeat.repeatConfig[TimeUnit.MONTH] })
      )
    case TimeUnit.YEAR:
      return (
        date.diff(startDate, 'year') % interval === 0 &&
        isValidYearlyDate(date, { repeatMode: RepeatMode.YEARLY, repeatConfig: repeat.repeatConfig[TimeUnit.YEAR] })
      )
  }
}
