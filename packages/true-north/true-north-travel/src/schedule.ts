/** Timezone-free itinerary scheduling; explicit offsets are rejected. */
import type { AnchorPoint, AnchorType } from './types.ts'
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/
const DATE_TIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/
/** Local calendar day and minutes after midnight without a timezone. */
export type NaiveInstant = {
  date: string
  minutes: number
}
/** Local calendar interval used to validate itinerary dates. */
export type TripSpan = {
  startAt: string
  endAt: string
}
/** Optional start and end calendar values of a referenced itinerary record. */
export type InstantAnchor = {
  startAt?: string | undefined
  endAt?: string | undefined
}
function validDate(date: string) {
  const match = DATE_ONLY.exec(date)
  if (!match)
    return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const probe = new Date(Date.UTC(year, month - 1, day))
  return probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day
}
function shiftDate(date: string, days: number) {
  const match = DATE_ONLY.exec(date)
  if (!match)
    return date
  const probe = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days))
  return Number.isFinite(probe.getTime()) ? probe.toISOString().slice(0, 10) : null
}
/**
 * Validate a four-digit local calendar date.
 * @param value - Candidate YYYY-MM-DD value.
 * @returns whether the date exists.
 */
export function isDateOnly(value: string): boolean {
  return DATE_ONLY.test(value) && validDate(value)
}
/**
 * Decode local calendar values without applying timezone conversion.
 * @param value - Date or local timestamp; offset-bearing timestamps are rejected.
 * @returns the calendar day and minute, or null for invalid input.
 */
export function parseNaive(value: string | undefined): NaiveInstant | null {
  const raw = value?.trim()
  if (!raw || /[zZ]|[+-]\d{2}:?\d{2}$/.test(raw))
    return null
  if (isDateOnly(raw))
    return { date: raw, minutes: 0 }
  const match = DATE_TIME.exec(raw)
  if (!match?.[1] || !validDate(match[1]))
    return null
  const hours = Number(match[2])
  const minutes = Number(match[3])
  const seconds = match[4] ? Number(match[4]) : 0
  if (hours > 23 || minutes > 59 || seconds > 59)
    return null
  return { date: match[1], minutes: hours * 60 + minutes }
}
/**
 * Format a decoded local calendar minute.
 * @param instant - Valid calendar day and minutes after midnight.
 * @returns a minute-resolution local timestamp.
 */
export function formatNaive(instant: NaiveInstant): string {
  const hours = Math.floor(instant.minutes / 60)
  const minutes = instant.minutes % 60
  return `${instant.date}T${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}
/**
 * Read the written calendar date from a local timestamp.
 * @param value - Optional date or local timestamp.
 * @returns its date, or null for invalid input.
 */
export function calendarDay(value: string | undefined): string | null {
  return parseNaive(value)?.date || null
}
/**
 * Normalize valid local timestamps to minute resolution.
 * @param value - Optional date or local timestamp.
 * @returns a date-only or minute-resolution value, or undefined when invalid.
 */
export function toStoredInstant(value: string | undefined): string | undefined {
  const raw = value?.trim()
  if (!raw)
    return undefined
  const parsed = parseNaive(raw)
  if (!parsed)
    return undefined
  return isDateOnly(raw) ? parsed.date : formatNaive(parsed)
}
/**
 * Order local calendar timestamps without timezone conversion.
 * @param left - First local calendar value.
 * @param right - Second local calendar value.
 * @returns a signed comparison, or null when either value is invalid.
 */
export function compareNaive(left: string, right: string): number | null {
  const first = parseNaive(left)
  const second = parseNaive(right)
  if (!first || !second)
    return null
  if (first.date !== second.date)
    return first.date < second.date ? -1 : 1
  return first.minutes - second.minutes
}
/**
 * Validate local calendar interval endpoints.
 * @param start - Inclusive start.
 * @param end - Inclusive end.
 * @returns a localization error key, or null for an ordered interval.
 */
export function assertOrdered(start: string, end: string): string | null {
  const compared = compareNaive(start, end)
  if (compared == null)
    return 'travel.error.date'
  if (compared > 0)
    return 'travel.error.range'
  return null
}
/**
 * Shift a local calendar timestamp across day boundaries.
 * @param value - Valid local calendar value.
 * @param offset - Safe integer number of minutes.
 * @returns the shifted timestamp, or null outside the supported calendar range.
 */
export function addMinutes(value: string, offset: number): string | null {
  const parsed = parseNaive(value)
  if (!parsed || !Number.isSafeInteger(offset))
    return null
  const total = parsed.minutes + offset
  const days = Math.floor(total / (24 * 60))
  const minutes = total - days * 24 * 60
  const date = days === 0 ? parsed.date : shiftDate(parsed.date, days)
  if (!date || !isDateOnly(date))
    return null
  return formatNaive({ date, minutes })
}
/**
 * Split a local due time for external task creation.
 * @param value - Optional local calendar value.
 * @returns separate date and minute-resolution time, or null when invalid.
 */
export function splitDue(value: string | undefined): {
  dueDate: string
  dueTime: string
} | null {
  const parsed = parseNaive(value)
  if (!parsed)
    return null
  const hours = Math.floor(parsed.minutes / 60)
  const minutes = parsed.minutes % 60
  return {
    dueDate: parsed.date,
    dueTime: `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`,
  }
}
/**
 * Validate an optional value against the itinerary calendar days.
 * @param value - Optional calendar value; absence is allowed.
 * @param trip - Inclusive itinerary interval.
 * @returns a localization error key, or null when allowed.
 */
export function naiveInsideTrip(value: string | undefined, trip: TripSpan): string | null {
  if (!value)
    return null
  const day = calendarDay(value)
  const start = calendarDay(trip.startAt)
  const end = calendarDay(trip.endAt)
  if (!day || !start || !end)
    return 'travel.error.date'
  if (day < start || day > end)
    return 'travel.error.outside'
  return null
}
/**
 * Calculate an absolute or anchor-relative local due time.
 * @param input - Scheduling fields and resolved itinerary or component anchor.
 * @returns the calculated timestamp or a localized validation error key.
 */
export function computeDueAt(input: {
  scheduleMode: 'absolute' | 'relative'
  absoluteDueAt?: string | undefined
  anchorType?: AnchorType | undefined
  anchorPoint?: AnchorPoint | undefined
  offsetMinutes?: number | undefined
  trip: TripSpan
  anchor?: InstantAnchor | undefined
}): {
  dueAt?: string | undefined
  error?: string | undefined
} {
  if (input.scheduleMode === 'absolute') {
    const stored = toStoredInstant(input.absoluteDueAt)
    if (!stored)
      return { error: 'travel.error.date' }
    return { dueAt: stored.includes('T') ? stored : `${stored}T00:00` }
  }
  const point = input.anchorPoint || 'start'
  const raw = !input.anchorType || input.anchorType === 'trip'
    ? point === 'end' ? input.trip.endAt : input.trip.startAt
    : point === 'end' ? input.anchor?.endAt || input.anchor?.startAt : input.anchor?.startAt
  if (!raw)
    return { error: 'travel.error.anchor' }
  const stored = toStoredInstant(raw)
  if (!stored)
    return { error: 'travel.error.anchor' }
  const due = addMinutes(stored.includes('T')
    ? stored
    : `${stored}T00:00`, Number.isFinite(input.offsetMinutes)
    ? Number(input.offsetMinutes)
    : 0)
  return due ? { dueAt: due } : { error: 'travel.error.date' }
}
/**
 * Prepare external task fields from a titled action with a local due time.
 * @param action - Committed preparation action fields.
 * @returns a trimmed title and calendar deadline, or null when incomplete.
 */
export function dispatchBody(action: {
  title: string
  description?: string | undefined
  dueAt?: string | undefined
}): {
  title: string
  description: string | undefined
  dueDate: string
  dueTime: string
} | null {
  const due = splitDue(action.dueAt)
  const title = action.title.trim()
  if (!due || !title)
    return null
  return {
    title,
    description: action.description?.trim() || undefined,
    dueDate: due.dueDate,
    dueTime: due.dueTime,
  }
}
