/** Recurrence constants retained from the product date-rule owner. */
export enum RepeatMode {
  NONE = 'none',
  DAILY = 'daily',
  WEEKLY = 'weekly',
  MONTHLY = 'monthly',
  YEARLY = 'yearly',
  WEEKDAYS = 'weekdays',
  WEEKEND = 'weekend',
  WORKDAYS = 'workdays',
  REST_DAY = 'restDay',
  CUSTOM = 'custom',
}

/** Discriminators for fixed-day, ordinal-week and ordinal-day monthly schedules. */
export enum MonthlyType {
  DAY = 'day',
  ORDINAL_WEEK = 'ordinalWeek',
  ORDINAL_DAY = 'ordinalDay',
}

/** Discriminators for month-based and ordinal-week yearly schedules. */
export enum YearlyType {
  MONTH = 'month',
  ORDINAL_WEEK = 'ordinalWeek',
}
