import type { AnchorPoint, BookingKind, CompletionEffect, ScheduleMode } from '@true-north/vo';

export type ActionTemplate = {
  key: string;
  title: string;
  scheduleMode: ScheduleMode;
  anchorPoint?: AnchorPoint;
  offsetMinutes?: number;
  completionEffect: CompletionEffect;
  useDeadline?: boolean;
};

export const BOOKING_ACTION_TEMPLATES: Record<BookingKind, ActionTemplate[]> = {
  flight: [
    { key: 'buy', title: '购买机票', scheduleMode: 'absolute', completionEffect: 'mark_booking_booked', useDeadline: true },
    { key: 'checkin', title: '值机', scheduleMode: 'relative', anchorPoint: 'start', offsetMinutes: -24 * 60, completionEffect: 'action_only' },
    { key: 'airport', title: '前往机场', scheduleMode: 'relative', anchorPoint: 'start', offsetMinutes: -2 * 60, completionEffect: 'action_only' },
  ],
  train: [
    { key: 'buy', title: '购买火车票', scheduleMode: 'absolute', completionEffect: 'mark_booking_booked', useDeadline: true },
    { key: 'station', title: '前往车站', scheduleMode: 'relative', anchorPoint: 'start', offsetMinutes: -45, completionEffect: 'action_only' },
  ],
  hotel: [
    { key: 'confirm', title: '确认酒店订单', scheduleMode: 'relative', anchorPoint: 'start', offsetMinutes: -24 * 60, completionEffect: 'action_only' },
    { key: 'checkin', title: '入住', scheduleMode: 'relative', anchorPoint: 'start', offsetMinutes: 0, completionEffect: 'complete_itinerary' },
    { key: 'checkout', title: '退房', scheduleMode: 'relative', anchorPoint: 'end', offsetMinutes: 0, completionEffect: 'action_only' },
  ],
  ticket: [
    { key: 'buy', title: '购买门票', scheduleMode: 'relative', anchorPoint: 'start', offsetMinutes: -24 * 60, completionEffect: 'mark_booking_booked' },
    { key: 'prepare', title: '准备入园证件', scheduleMode: 'relative', anchorPoint: 'start', offsetMinutes: -60, completionEffect: 'action_only' },
  ],
  car: [
    { key: 'confirm', title: '确认租车', scheduleMode: 'absolute', completionEffect: 'mark_booking_booked', useDeadline: true },
  ],
  other: [],
};

export function templateKeyFor(kind: BookingKind, key: string) {
  return `${kind}.${key}`;
}
