/** Branch predicates consume parsed calendar rules; JSON validation belongs to parser.ts. */
import { RepeatMode, MonthlyType, YearlyType, TimeUnit } from './values.ts'
import type {
  RepeatConfigMonthly,
  RepeatConfigOrdinalDay,
  RepeatConfigOrdinalWeek,
  RepeatFormCustom,
  RepeatFormMonthly,
  RepeatFormWeekly,
  RepeatFormYearly,
} from './core.ts'
import { Repeat } from './types.ts'

/**
 * Narrow the selected branch of a previously validated calendar rule.
 * @param value - Parsed rule or nested calendar configuration.
 * @returns whether this rule selects the declared discriminant.
 */
export function isRepeatFormWeeklyConfig(value: Repeat): value is Repeat & RepeatFormWeekly {
  return value.repeatMode === RepeatMode.WEEKLY
}

/**
 * Narrow the selected branch of a previously validated calendar rule.
 * @param value - Parsed rule or nested calendar configuration.
 * @returns whether this rule selects the declared discriminant.
 */
export function isRepeatFormMonthlyConfig(value: Repeat): value is Repeat & RepeatFormMonthly {
  return value.repeatMode === RepeatMode.MONTHLY
}

/**
 * Narrow the selected branch of a previously validated calendar rule.
 * @param value - Parsed rule or nested calendar configuration.
 * @returns whether this rule selects the declared discriminant.
 */
export function isRepeatFormYearlyConfig(value: Repeat): value is Repeat & RepeatFormYearly {
  return value.repeatMode === RepeatMode.YEARLY
}

/**
 * Narrow the selected branch of a previously validated calendar rule.
 * @param value - Parsed rule or nested calendar configuration.
 * @returns whether this rule selects the declared discriminant.
 */
export function isRepeatFormCustomConfig(value: Repeat): value is Repeat & RepeatFormCustom {
  return value.repeatMode === RepeatMode.CUSTOM
}

/**
 * Narrow the selected branch of a previously validated calendar rule.
 * @param value - Parsed rule or nested calendar configuration.
 * @returns whether this rule selects the declared discriminant.
 */
export function isMonthlyTypeDay(value: RepeatConfigMonthly): value is {
  monthlyType: MonthlyType.DAY
  [MonthlyType.DAY]: number
} {
  return value.monthlyType === MonthlyType.DAY
}

/**
 * Narrow the selected branch of a previously validated calendar rule.
 * @param value - Parsed rule or nested calendar configuration.
 * @returns whether this rule selects the declared discriminant.
 */
export function isMonthlyTypeOrdinalWeek(value: RepeatConfigMonthly): value is {
  monthlyType: MonthlyType.ORDINAL_WEEK
  [MonthlyType.ORDINAL_WEEK]: RepeatConfigOrdinalWeek
} {
  return value.monthlyType === MonthlyType.ORDINAL_WEEK
}

/**
 * Narrow the selected branch of a previously validated calendar rule.
 * @param value - Parsed rule or nested calendar configuration.
 * @returns whether this rule selects the declared discriminant.
 */
export function isMonthlyTypeOrdinalDay(value: RepeatConfigMonthly): value is {
  monthlyType: MonthlyType.ORDINAL_DAY
  [MonthlyType.ORDINAL_DAY]: RepeatConfigOrdinalDay
} {
  return value.monthlyType === MonthlyType.ORDINAL_DAY
}

/**
 * Narrow the selected branch of a previously validated calendar rule.
 * @param value - Parsed rule or nested calendar configuration.
 * @returns whether this rule selects the declared discriminant.
 */
export function isYearlyTypeMonthConfig(value: RepeatFormYearly['repeatConfig']): value is {
  yearlyType: YearlyType.MONTH
  [YearlyType.MONTH]: RepeatConfigMonthly & { month: number[] }
} {
  return value.yearlyType === YearlyType.MONTH
}

/**
 * Narrow the selected branch of a previously validated calendar rule.
 * @param value - Parsed rule or nested calendar configuration.
 * @returns whether this rule selects the declared discriminant.
 */
export function isYearlyTypeOrdinalWeekConfig(value: RepeatFormYearly['repeatConfig']): value is {
  yearlyType: YearlyType.ORDINAL_WEEK
  [YearlyType.ORDINAL_WEEK]: RepeatConfigOrdinalWeek
} {
  return value.yearlyType === YearlyType.ORDINAL_WEEK
}

/**
 * Narrow the selected branch of a previously validated calendar rule.
 * @param value - Parsed rule or nested calendar configuration.
 * @returns whether this rule selects the declared discriminant.
 */
export function isCustomIntervalDayConfig(value: RepeatFormCustom['repeatConfig']): value is {
  interval: number
  intervalUnit: TimeUnit.DAY
} {
  return value.intervalUnit === TimeUnit.DAY
}

/**
 * Narrow the selected branch of a previously validated calendar rule.
 * @param value - Parsed rule or nested calendar configuration.
 * @returns whether this rule selects the declared discriminant.
 */
export function isCustomIntervalWeekConfig(value: RepeatFormCustom['repeatConfig']): value is {
  interval: number
  intervalUnit: TimeUnit.WEEK
  [TimeUnit.WEEK]: RepeatFormWeekly['repeatConfig']
} {
  return value.intervalUnit === TimeUnit.WEEK
}

/**
 * Narrow the selected branch of a previously validated calendar rule.
 * @param value - Parsed rule or nested calendar configuration.
 * @returns whether this rule selects the declared discriminant.
 */
export function isCustomIntervalMonthConfig(value: RepeatFormCustom['repeatConfig']): value is {
  interval: number
  intervalUnit: TimeUnit.MONTH
  [TimeUnit.MONTH]: RepeatFormMonthly['repeatConfig']
} {
  return value.intervalUnit === TimeUnit.MONTH
}

/**
 * Narrow the selected branch of a previously validated calendar rule.
 * @param value - Parsed rule or nested calendar configuration.
 * @returns whether this rule selects the declared discriminant.
 */
export function isCustomIntervalYearConfig(value: RepeatFormCustom['repeatConfig']): value is {
  interval: number
  intervalUnit: TimeUnit.YEAR
  [TimeUnit.YEAR]: RepeatFormYearly['repeatConfig']
} {
  return value.intervalUnit === TimeUnit.YEAR
}
