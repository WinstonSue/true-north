/** Recurrence constants retained from the product date-rule owner. */
export enum OrdinalDayType {
  DAY = 'day',
  WORKDAY = 'workday',
  REST_DAY = 'restDay',
}

/** Positions counted from the start or end of a month or year. */
export enum OrdinalDay {
  FIRST = 1,
  SECOND = 2,
  THIRD = 3,
  FOURTH = 4,
  FIFTH = 5,
  SECOND_LAST = -2,
  LAST = -1,
}

/** Weekday-occurrence positions counted from the start or end of a period. */
export enum OrdinalWeek {
  FIRST = 1,
  SECOND = 2,
  THIRD = 3,
  FOURTH = 4,
  FIFTH = 5,
  SECOND_LAST = -2,
  LAST = -1,
}
