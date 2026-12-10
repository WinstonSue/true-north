/** Validated calendar recurrence variants. */
import {
  MonthlyType,
  OrdinalDay,
  OrdinalDayType,
  OrdinalWeek,
  RepeatEndMode,
  RepeatMode,
  TimeUnit,
  WeekDay,
  YearlyType,
} from './values.ts'

/** Configuration-free daily, weekday, weekend and holiday-adjusted recurrence variants. */
export type RepeatFormNormal = {
  repeatMode:
    | RepeatMode.NONE
    | RepeatMode.DAILY
    | RepeatMode.WEEKDAYS
    | RepeatMode.WEEKEND
    | RepeatMode.WORKDAYS
    | RepeatMode.REST_DAY
  repeatConfig?: never
}

/** Weekly recurrence on explicitly selected weekdays. */
export type RepeatFormWeekly = {
  repeatMode: RepeatMode.WEEKLY
  repeatConfig: { weekdays: WeekDay[] }
}

/** An ordinal calendar day, weekday or weekend position within a period. */
export type RepeatConfigOrdinalDay = {
  ordinalDay: OrdinalDay
  ordinalDayType: OrdinalDayType
}

/** Selected weekday occurrences counted from either end of a period. */
export type RepeatConfigOrdinalWeek = {
  ordinalWeek: OrdinalWeek
  ordinalWeekdays: WeekDay[]
}

/** Monthly selection by fixed day, ordinal weekday occurrence or ordinal day category. */
export type RepeatConfigMonthly =
  | { monthlyType: MonthlyType.DAY; [MonthlyType.DAY]: number }
  | { monthlyType: MonthlyType.ORDINAL_WEEK; [MonthlyType.ORDINAL_WEEK]: RepeatConfigOrdinalWeek }
  | { monthlyType: MonthlyType.ORDINAL_DAY; [MonthlyType.ORDINAL_DAY]: RepeatConfigOrdinalDay }

/** Monthly recurrence with its validated day-selection variant. */
export type RepeatFormMonthly = {
  repeatMode: RepeatMode.MONTHLY
  repeatConfig: RepeatConfigMonthly
}

/** Yearly recurrence using selected months or ordinal weekday occurrences. */
export type RepeatFormYearly = {
  repeatMode: RepeatMode.YEARLY
  repeatConfig:
    | {
      yearlyType: YearlyType.MONTH
      [YearlyType.MONTH]: RepeatConfigMonthly & { month: number[] }
    }
    | { yearlyType: YearlyType.ORDINAL_WEEK; [YearlyType.ORDINAL_WEEK]: RepeatConfigOrdinalWeek }
}

/** Custom positive intervals with the calendar selection required by their unit. */
export type RepeatFormCustom = {
  repeatMode: RepeatMode.CUSTOM
  repeatConfig:
    | { interval: number; intervalUnit: TimeUnit.DAY }
    | { interval: number; intervalUnit: TimeUnit.WEEK; [TimeUnit.WEEK]: RepeatFormWeekly['repeatConfig'] }
    | { interval: number; intervalUnit: TimeUnit.MONTH; [TimeUnit.MONTH]: RepeatFormMonthly['repeatConfig'] }
    | { interval: number; intervalUnit: TimeUnit.YEAR; [TimeUnit.YEAR]: RepeatFormYearly['repeatConfig'] }
}

/** Validated recurrence frequency and its corresponding configuration fields. */
export type RepeatModeForm =
  | RepeatFormNormal
  | RepeatFormWeekly
  | RepeatFormMonthly
  | RepeatFormYearly
  | RepeatFormCustom

/** Termination by no limit, occurrence count or inclusive final calendar date. */
export type RepeatEndModeForm =
  | { repeatEndMode: RepeatEndMode.FOREVER; repeatTimes?: never; repeatEndDate?: never }
  | { repeatEndMode: RepeatEndMode.FOR_TIMES; repeatTimes: number; repeatEndDate?: never }
  | { repeatEndMode: RepeatEndMode.TO_DATE; repeatEndDate: string; repeatTimes?: never }

/** Validated recurrence frequency and termination without its start date. */
export type RepeatSetting = RepeatModeForm & RepeatEndModeForm
/** Complete validated recurrence frequency, termination and calendar start date. */
export type RepeatRule = RepeatSetting & { repeatStartDate: string }
