import dayjs, { Dayjs } from 'dayjs'
import {
  RepeatMode,
  RepeatEndMode,
  OrdinalWeek,
  OrdinalDay,
  OrdinalDayType,
  MonthlyType,
  YearlyType,
  TimeUnit,
  WeekDay,
} from './values.ts'
import {
  parseRepeatRule,
  type ParseResult,
  type RepeatFormCustom,
  type RepeatFormMonthly,
  type RepeatFormWeekly,
  type RepeatFormYearly,
} from './core.ts'
import { Repeat } from './types.ts'
import { CalendarYearUnavailable, nextChineseDay } from './chinese-calendar.ts'
import {
  isRepeatFormWeeklyConfig,
  isRepeatFormMonthlyConfig,
  isRepeatFormYearlyConfig,
  isRepeatFormCustomConfig,
} from './assertion.ts'

/**
 * Find the next valid calendar date without changing the current recurrence cursor.
 * @param currentDate - Date strictly preceding the requested next occurrence.
 * @param input - Untrusted complete rule JSON.
 * @returns a later date, exhausted rule, or field-addressed validation/calendar issue.
 */
export function calculateNextDate(currentDate: Dayjs, input: unknown): ParseResult<Dayjs | null> {
  const parsed = parseRepeatRule(input)
  if (!parsed.ok) return { ok: false, issues: parsed.issues }
  try {
    return { ok: true, value: calculateNextDateForRule(currentDate, parsed.value) }
  } catch (error) {
    if (!(error instanceof CalendarYearUnavailable)) throw error
    return { ok: false, issues: [{ path: 'repeat.calendar', code: 'invalid_value', message: error.message }] }
  }
}

function calculateNextDateForRule(currentDate: Dayjs, repeat: Repeat): Dayjs | null {
  let nextDate: Dayjs | null = null
  const untilDate = repeat.repeatEndMode === RepeatEndMode.TO_DATE ? repeat.repeatEndDate : undefined

  if (isRepeatFormWeeklyConfig(repeat)) {
    nextDate = getNextWeeklyDate(currentDate, repeat.repeatConfig)
  }
  if (isRepeatFormMonthlyConfig(repeat)) {
    nextDate = getNextMonthlyDate(currentDate, repeat.repeatConfig)
  }
  if (isRepeatFormYearlyConfig(repeat)) {
    nextDate = getNextYearlyDate(currentDate, repeat.repeatConfig)
  }
  if (isRepeatFormCustomConfig(repeat)) {
    nextDate = getNextCustomDate(currentDate, repeat.repeatConfig)
  }

  switch (repeat.repeatMode) {
    case RepeatMode.DAILY:
      nextDate = currentDate.add(1, 'day')
      break

    case RepeatMode.WEEKDAYS:
      nextDate = getNextWeekday(currentDate)
      break

    case RepeatMode.WEEKEND:
      nextDate = getNextWeekend(currentDate)
      break

    case RepeatMode.WORKDAYS:
      nextDate = getNextWorkdayDate(currentDate, untilDate)
      break

    case RepeatMode.REST_DAY:
      nextDate = getNextRestDate(currentDate, untilDate)
      break

    case RepeatMode.NONE:
    default:
      break
  }

  return nextDate
}

function getNextWeekday(currentDate: Dayjs): Dayjs {
  const nextDay = currentDate.add(1, 'day')
  const dayOfWeek = nextDay.day()

  if (dayOfWeek === 0) {
    return nextDay.add(1, 'day')
  }
  if (dayOfWeek === 6) {
    return nextDay.add(2, 'day')
  }

  return nextDay
}

function getNextWeekend(currentDate: Dayjs): Dayjs {
  const nextDay = currentDate.add(1, 'day')
  const dayOfWeek = nextDay.day()

  if (dayOfWeek !== 0 && dayOfWeek !== 6) {
    return nextDay.add(6 - dayOfWeek, 'day')
  }

  return nextDay
}

function getNextWeeklyDate(currentDate: Dayjs, config: RepeatFormWeekly['repeatConfig']): Dayjs {
  if (config.weekdays.length === 0) {
    return currentDate.add(7, 'day')
  }

  const weekdays = config.weekdays.map(Number)

  const dayjsWeekdays = weekdays.map((day: number) => (day === 7 ? 0 : day))

  for (let daysToAdd = 1; daysToAdd <= 7; daysToAdd++) {
    const nextDate = currentDate.add(daysToAdd, 'day')
    if (dayjsWeekdays.includes(nextDate.day())) {
      return nextDate
    }
  }

  return currentDate.add(7, 'day')
}

function getNextMonthlyDate(currentDate: Dayjs, config: RepeatFormMonthly['repeatConfig']): Dayjs {
  const { monthlyType } = config

  if (monthlyType === MonthlyType.DAY) {
    const day = config[MonthlyType.DAY]
    const nextMonth = currentDate.add(1, 'month')
    const daysInMonth = nextMonth.daysInMonth()

    const targetDay = Math.min(day, daysInMonth)
    return nextMonth.date(targetDay)
  }
  if (monthlyType === MonthlyType.ORDINAL_WEEK) {
    const { ordinalWeek, ordinalWeekdays } = config[MonthlyType.ORDINAL_WEEK]

    if (ordinalWeekdays.length === 0) {
      return currentDate.add(1, 'month')
    }

    const firstWeekday = ordinalWeekdays[0]
    if (firstWeekday === undefined) return currentDate.add(1, 'month')
    const targetWeekday = firstWeekday === WeekDay.SUNDAY ? 0 : firstWeekday
    const nextMonth = currentDate.add(1, 'month').startOf('month')

    return findOrdinalWeekday(nextMonth, targetWeekday, ordinalWeek)
  }
  {
    const { ordinalDay, ordinalDayType } = config[MonthlyType.ORDINAL_DAY]
    const nextMonth = currentDate.add(1, 'month')

    return findOrdinalDay(nextMonth, ordinalDay, ordinalDayType)
  }
}

function getNextYearlyDate(currentDate: Dayjs, config: RepeatFormYearly['repeatConfig']): Dayjs {
  const { yearlyType } = config

  if (yearlyType === YearlyType.MONTH) {
    const monthConfig = config[YearlyType.MONTH]
    const targetMonths = monthConfig.month

    if (targetMonths.length === 0) {
      return getNextMonthlyDate(currentDate.add(1, 'year').subtract(1, 'month'), monthConfig)
    }

    const currentYear = currentDate.year()

    for (const targetMonth of targetMonths.sort((a, b) => a - b)) {
      const targetDate = dayjs()
        .year(currentYear)
        .month(targetMonth - 1)
        .startOf('month')
      const nextDate = getNextMonthlyDate(targetDate.subtract(1, 'month'), monthConfig)

      if (nextDate.isAfter(currentDate, 'day')) {
        return nextDate
      }
    }

    const firstTargetMonth = Math.min(...targetMonths)
    const nextYearTargetDate = dayjs()
      .year(currentYear + 1)
      .month(firstTargetMonth - 1)
      .startOf('month')
    return getNextMonthlyDate(nextYearTargetDate.subtract(1, 'month'), monthConfig)
  }
  {
    const { ordinalWeek, ordinalWeekdays } = config[YearlyType.ORDINAL_WEEK]

    if (ordinalWeekdays.length === 0) {
      return currentDate.add(1, 'year')
    }

    const firstWeekday = ordinalWeekdays[0]
    if (firstWeekday === undefined) return currentDate.add(1, 'year')
    const targetWeekday = firstWeekday === WeekDay.SUNDAY ? 0 : firstWeekday
    const nextYear = currentDate.add(1, 'year')
    const sameMonthNextYear = nextYear.month(currentDate.month()).startOf('month')

    return findOrdinalWeekday(sameMonthNextYear, targetWeekday, ordinalWeek)
  }
}

function getNextCustomDate(currentDate: Dayjs, config: RepeatFormCustom['repeatConfig']): Dayjs {
  const { interval, intervalUnit } = config
  switch (intervalUnit) {
    case TimeUnit.DAY:
      return currentDate.add(interval, 'day')
    case TimeUnit.WEEK:
      return getNextWeeklyDate(currentDate.add(interval, 'week'), config[TimeUnit.WEEK])
    case TimeUnit.MONTH:
      return getNextMonthlyDate(currentDate.add(interval, 'month'), config[TimeUnit.MONTH])
    case TimeUnit.YEAR:
      return getNextYearlyDate(currentDate.add(interval, 'year'), config[TimeUnit.YEAR])
  }
}

function findOrdinalWeekday(baseDate: Dayjs, weekday: number, ordinalWeek: OrdinalWeek): Dayjs {
  const startOfMonth = baseDate.startOf('month')
  const endOfMonth = baseDate.endOf('month')
  let currentDate = startOfMonth

  while (currentDate.day() !== weekday) {
    currentDate = currentDate.add(1, 'day')
  }

  switch (ordinalWeek) {
    case OrdinalWeek.FIRST:
      return currentDate

    case OrdinalWeek.SECOND:
      return currentDate.add(7, 'day')

    case OrdinalWeek.THIRD:
      return currentDate.add(14, 'day')

    case OrdinalWeek.FOURTH:
      return currentDate.add(21, 'day')

    case OrdinalWeek.LAST:
      currentDate = endOfMonth
      while (currentDate.day() !== weekday) {
        currentDate = currentDate.subtract(1, 'day')
      }
      return currentDate

    case OrdinalWeek.SECOND_LAST:
      currentDate = endOfMonth
      while (currentDate.day() !== weekday) {
        currentDate = currentDate.subtract(1, 'day')
      }

      return currentDate.subtract(7, 'day')

    default:
      return currentDate
  }
}

function findOrdinalDay(baseDate: Dayjs, ordinalDay: OrdinalDay, ordinalDayType: OrdinalDayType): Dayjs {
  const startOfMonth = baseDate.startOf('month')
  const endOfMonth = baseDate.endOf('month')

  if (ordinalDayType === OrdinalDayType.DAY) {
    switch (ordinalDay) {
      case OrdinalDay.FIRST:
        return startOfMonth
      case OrdinalDay.SECOND:
        return startOfMonth.add(1, 'day')
      case OrdinalDay.THIRD:
        return startOfMonth.add(2, 'day')
      case OrdinalDay.FOURTH:
        return startOfMonth.add(3, 'day')
      case OrdinalDay.FIFTH:
        return startOfMonth.add(4, 'day')
      case OrdinalDay.LAST:
        return endOfMonth
      case OrdinalDay.SECOND_LAST:
        return endOfMonth.subtract(1, 'day')
      default:
        return startOfMonth
    }
  }

  {
    const isWorkday = ordinalDayType === OrdinalDayType.WORKDAY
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
      return startOfMonth
    }

    switch (ordinalDay) {
      case OrdinalDay.FIRST:
        return targetDays[0] || startOfMonth
      case OrdinalDay.SECOND:
        return targetDays[1] || startOfMonth
      case OrdinalDay.THIRD:
        return targetDays[2] || startOfMonth
      case OrdinalDay.FOURTH:
        return targetDays[3] || startOfMonth
      case OrdinalDay.FIFTH:
        return targetDays[4] || startOfMonth
      case OrdinalDay.LAST:
        return targetDays[targetDays.length - 1] || startOfMonth
      case OrdinalDay.SECOND_LAST:
        return targetDays[targetDays.length - 2] || startOfMonth
      default:
        return targetDays[0] || startOfMonth
    }
  }
}

function getNextWorkdayDate(currentDate: Dayjs, untilDate?: string): Dayjs | null {
  return nextChineseDay(currentDate.toDate(), true, untilDate)
}

function getNextRestDate(currentDate: Dayjs, untilDate?: string): Dayjs | null {
  return nextChineseDay(currentDate.toDate(), false, untilDate)
}
