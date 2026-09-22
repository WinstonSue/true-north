import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone.js';
import utc from 'dayjs/plugin/utc.js';
import type { AnchorPoint, AnchorType } from '@true-north/vo';

dayjs.extend(utc);
dayjs.extend(timezone);

export type TripClock = {
  startDate: string;
  endDate: string;
  timeZone: string;
};

export type InstantAnchor = {
  startAt?: string;
  endAt?: string;
};

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function isDateOnly(value: string) {
  return DATE_ONLY.test(value);
}

export function parseInstant(value: string | undefined, timeZone: string) {
  if (!value?.trim()) return null;
  const parsed = isDateOnly(value) ? dayjs.tz(`${value} 00:00`, 'YYYY-MM-DD HH:mm', timeZone) : dayjs(value).tz(timeZone);
  return parsed.isValid() ? parsed : null;
}

export function calendarDay(value: string, timeZone: string) {
  const parsed = parseInstant(value, timeZone);
  return parsed ? parsed.format('YYYY-MM-DD') : null;
}

export function assertTripDates(startDate: string, endDate: string): string | null {
  if (!isDateOnly(startDate) || !isDateOnly(endDate)) return 'travel.error.date';
  if (startDate > endDate) return 'travel.error.range';
  return null;
}

export function instantInsideTrip(value: string | undefined, trip: TripClock) {
  if (!value) return null;
  const day = calendarDay(value, trip.timeZone);
  if (!day) return 'travel.error.date';
  if (day < trip.startDate || day > trip.endDate) return 'travel.error.outside';
  return null;
}

export function tripAnchorInstant(trip: TripClock, point: AnchorPoint) {
  const date = point === 'end' ? trip.endDate : trip.startDate;
  const time = point === 'end' ? '23:59' : '00:00';
  return dayjs.tz(`${date} ${time}`, 'YYYY-MM-DD HH:mm', trip.timeZone);
}

export function computeDueAt(input: {
  scheduleMode: 'absolute' | 'relative';
  absoluteDueAt?: string;
  anchorType?: AnchorType;
  anchorPoint?: AnchorPoint;
  offsetMinutes?: number;
  trip: TripClock;
  item?: InstantAnchor;
}): { dueAt?: string; error?: string } {
  if (input.scheduleMode === 'absolute') {
    const parsed = parseInstant(input.absoluteDueAt, input.trip.timeZone);
    if (!parsed) return { error: 'travel.error.date' };
    return { dueAt: parsed.toISOString() };
  }
  const point = input.anchorPoint || 'start';
  let anchor = null;
  if (input.anchorType === 'itinerary') {
    const raw = point === 'end' ? input.item?.endAt || input.item?.startAt : input.item?.startAt;
    anchor = parseInstant(raw, input.trip.timeZone);
    if (!anchor) return { error: 'travel.error.anchor' };
  } else {
    anchor = tripAnchorInstant(input.trip, point);
  }
  const offset = Number.isFinite(input.offsetMinutes) ? Number(input.offsetMinutes) : 0;
  return { dueAt: anchor.add(offset, 'minute').toISOString() };
}

export function toStoredInstant(value: string | undefined, timeZone: string) {
  if (!value?.trim()) return undefined;
  if (isDateOnly(value)) return value;
  const parsed = dayjs.tz(value, timeZone);
  return parsed.isValid() ? parsed.toISOString() : undefined;
}

export function toDateTimeInput(value: string | undefined, timeZone: string) {
  if (!value) return '';
  if (isDateOnly(value)) return value;
  const parsed = dayjs(value).tz(timeZone);
  return parsed.isValid() ? parsed.format('YYYY-MM-DDTHH:mm') : '';
}

export function formatInZone(iso: string | undefined, timeZone: string) {
  if (!iso) return '';
  const parsed = dayjs(iso).tz(timeZone);
  return parsed.isValid() ? parsed.format('YYYY-MM-DD HH:mm') : '';
}

export function growthTodoBody(
  action: { title: string; description?: string; dueAt?: string },
  timeZone: string,
) {
  const due = action.dueAt ? dayjs(action.dueAt).tz(timeZone) : null;
  if (!due?.isValid()) return null;
  return {
    name: action.title.trim(),
    description: action.description?.trim() || undefined,
    planDate: due.format('YYYY-MM-DD'),
    planStartTime: due.format('HH:mm'),
    planEndTime: due.format('HH:mm'),
  };
}
