import type {
  ActionStatus,
  BookingKind,
  BookingStatus,
  CompletionEffect,
  CreateTripDraftVo,
  DraftActionVo,
  EffectSnapshot,
  ExpenseCommandSnapshot,
  ItemKind,
  ItemStatus,
  TravelActionVo,
  TripCostVo,
} from '@true-north/vo';
import {
  ANCHOR_POINTS,
  ANCHOR_TYPES,
  BOOKING_KINDS,
  BOOKING_STATUSES,
  COMPLETION_EFFECTS,
  DEFAULT_TRIP_TIME_ZONE,
  ITEM_KINDS,
  ITEM_STATUSES,
  SCHEDULE_MODES,
  TRAVEL_CURRENCY,
  TRIP_STATUSES,
} from '../../../../business/vo/travel/types.ts';
import { expenseTags } from './keys.ts';
import { assertTripDates, calendarDay, computeDueAt, growthTodoBody, instantInsideTrip, type TripClock } from './schedule.ts';

export type PreparedItem = {
  key: string;
  kind: ItemKind;
  title: string;
  startAt?: string;
  endAt?: string;
  location?: string;
  description?: string;
  links: string[];
  status: ItemStatus;
  sequence: number;
};

export type PreparedBooking = {
  key: string;
  itineraryKey?: string;
  kind: BookingKind;
  title: string;
  provider?: string;
  confirmationNo?: string;
  bookingDeadline?: string;
  status: BookingStatus;
  notes?: string;
};

export type PreparedAction = {
  title: string;
  description?: string;
  itineraryKey?: string;
  bookingKey?: string;
  scheduleMode: 'absolute' | 'relative';
  absoluteDueAt?: string;
  anchorType?: 'trip' | 'itinerary';
  anchorKey?: string;
  anchorPoint?: 'start' | 'end';
  offsetMinutes?: number;
  dueAt: string;
  completionEffect: CompletionEffect;
  templateKey?: string;
};

export type PreparedCost = {
  title: string;
  amount: number;
  currency: string;
  occurredAt?: string;
  paymentStatus: 'estimated';
  itineraryKey?: string;
  bookingKey?: string;
};

export type PreparedTrip = {
  title: string;
  destination?: string;
  startDate: string;
  endDate: string;
  timeZone: string;
  currency: string;
  status: (typeof TRIP_STATUSES)[number];
  notes?: string;
  items: PreparedItem[];
  bookings: PreparedBooking[];
  actions: PreparedAction[];
  costs: PreparedCost[];
};

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

function clean(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function clockOf(trip: { startDate: string; endDate: string; timeZone: string }): TripClock {
  return trip;
}

export function prepareTripDraft(input: CreateTripDraftVo): { ok: true; value: PreparedTrip } | { ok: false; reason: string } {
  const title = clean(input.title);
  if (!title) return { ok: false, reason: 'travel.error.title' };
  const startDate = clean(input.startDate) || '';
  const endDate = clean(input.endDate) || '';
  const rangeError = assertTripDates(startDate, endDate);
  if (rangeError) return { ok: false, reason: rangeError };
  const timeZone = clean(input.timeZone) || DEFAULT_TRIP_TIME_ZONE;
  const trip = { startDate, endDate, timeZone };
  const items: PreparedItem[] = [];
  const itemKeys = new Set<string>();
  for (const [index, item] of (input.items || []).entries()) {
    const itemTitle = clean(item.title);
    if (!itemTitle) return { ok: false, reason: 'travel.error.title' };
    const kind = oneOf(item.kind, ITEM_KINDS, 'activity');
    if (!ITEM_KINDS.includes(item.kind)) return { ok: false, reason: 'travel.error.kind' };
    const startOutside = instantInsideTrip(item.startAt, trip);
    if (startOutside) return { ok: false, reason: startOutside };
    if (item.endAt) {
      if (kind === 'stay') {
        const endDay = calendarDay(item.endAt, timeZone);
        const startDay = item.startAt ? calendarDay(item.startAt, timeZone) : startDate;
        if (!endDay) return { ok: false, reason: 'travel.error.date' };
        if ((startDay && endDay < startDay) || endDay < startDate) return { ok: false, reason: 'travel.error.range' };
      } else {
        const outside = instantInsideTrip(item.endAt, trip);
        if (outside) return { ok: false, reason: outside };
      }
    }
    const key = clean(item.key) || `item-${index + 1}`;
    if (itemKeys.has(key)) return { ok: false, reason: 'travel.error.duplicate' };
    itemKeys.add(key);
    items.push({
      key,
      kind,
      title: itemTitle,
      startAt: clean(item.startAt),
      endAt: clean(item.endAt),
      location: clean(item.location),
      description: clean(item.description),
      links: (item.links || []).map((link) => link.trim()).filter(Boolean),
      status: oneOf(item.status, ITEM_STATUSES, 'planned'),
      sequence: index,
    });
  }
  const bookings: PreparedBooking[] = [];
  const bookingKeys = new Set<string>();
  for (const [index, booking] of (input.bookings || []).entries()) {
    const bookingTitle = clean(booking.title);
    if (!bookingTitle) return { ok: false, reason: 'travel.error.title' };
    if (!BOOKING_KINDS.includes(booking.kind)) return { ok: false, reason: 'travel.error.kind' };
    const key = clean(booking.key) || `booking-${index + 1}`;
    if (bookingKeys.has(key)) return { ok: false, reason: 'travel.error.duplicate' };
    if (booking.itineraryKey && !itemKeys.has(booking.itineraryKey)) return { ok: false, reason: 'travel.error.anchor' };
    bookingKeys.add(key);
    bookings.push({
      key,
      itineraryKey: clean(booking.itineraryKey),
      kind: booking.kind,
      title: bookingTitle,
      provider: clean(booking.provider),
      confirmationNo: clean(booking.confirmationNo),
      bookingDeadline: clean(booking.bookingDeadline),
      status: oneOf(booking.status, BOOKING_STATUSES, 'needed'),
      notes: clean(booking.notes),
    });
  }
  const actions: PreparedAction[] = [];
  for (const action of input.actions || []) {
    const prepared = prepareAction(action, trip, itemKeys, bookingKeys, items);
    if ('reason' in prepared) return { ok: false, reason: prepared.reason };
    actions.push(prepared);
  }
  const costs: PreparedCost[] = [];
  for (const cost of input.costs || []) {
    const costTitle = clean(cost.title);
    if (!costTitle) return { ok: false, reason: 'travel.error.title' };
    if (!(Number(cost.amount) > 0)) return { ok: false, reason: 'travel.error.amount' };
    if (cost.itineraryKey && !itemKeys.has(cost.itineraryKey)) return { ok: false, reason: 'travel.error.anchor' };
    if (cost.bookingKey && !bookingKeys.has(cost.bookingKey)) return { ok: false, reason: 'travel.error.anchor' };
    if (cost.paymentStatus && cost.paymentStatus !== 'estimated') return { ok: false, reason: 'travel.error.payment' };
    costs.push({
      title: costTitle,
      amount: Number(cost.amount),
      currency: TRAVEL_CURRENCY,
      occurredAt: clean(cost.occurredAt),
      paymentStatus: 'estimated',
      itineraryKey: clean(cost.itineraryKey),
      bookingKey: clean(cost.bookingKey),
    });
  }
  return {
    ok: true,
    value: {
      title,
      destination: clean(input.destination),
      startDate,
      endDate,
      timeZone,
      currency: TRAVEL_CURRENCY,
      status: oneOf(input.status, TRIP_STATUSES, 'planning'),
      notes: clean(input.notes),
      items,
      bookings,
      actions,
      costs,
    },
  };
}

function prepareAction(
  action: DraftActionVo,
  trip: TripClock,
  itemKeys: Set<string>,
  bookingKeys: Set<string>,
  items: PreparedItem[],
): PreparedAction | { reason: string } {
  const title = clean(action.title);
  if (!title) return { reason: 'travel.error.title' };
  if (!SCHEDULE_MODES.includes(action.scheduleMode)) return { reason: 'travel.error.kind' };
  if (action.itineraryKey && !itemKeys.has(action.itineraryKey)) return { reason: 'travel.error.anchor' };
  if (action.bookingKey && !bookingKeys.has(action.bookingKey)) return { reason: 'travel.error.anchor' };
  const anchorType = action.scheduleMode === 'relative' ? action.anchorType || 'trip' : undefined;
  if (anchorType && !ANCHOR_TYPES.includes(anchorType)) return { reason: 'travel.error.anchor' };
  if (anchorType === 'itinerary' && action.anchorKey && !itemKeys.has(action.anchorKey)) return { reason: 'travel.error.anchor' };
  const itemKey = anchorType === 'itinerary' ? action.anchorKey || action.itineraryKey : undefined;
  const item = items.find((entry) => entry.key === itemKey);
  const due = computeDueAt({
    scheduleMode: action.scheduleMode,
    absoluteDueAt: action.absoluteDueAt,
    anchorType,
    anchorPoint: action.anchorPoint && ANCHOR_POINTS.includes(action.anchorPoint) ? action.anchorPoint : 'start',
    offsetMinutes: action.offsetMinutes,
    trip,
    item,
  });
  if (!due.dueAt) return { reason: due.error || 'travel.error.date' };
  const effect = oneOf(action.completionEffect, COMPLETION_EFFECTS, 'action_only');
  return {
    title,
    description: clean(action.description),
    itineraryKey: clean(action.itineraryKey),
    bookingKey: clean(action.bookingKey),
    scheduleMode: action.scheduleMode,
    absoluteDueAt: clean(action.absoluteDueAt),
    anchorType,
    anchorKey: itemKey,
    anchorPoint: action.anchorPoint && ANCHOR_POINTS.includes(action.anchorPoint) ? action.anchorPoint : 'start',
    offsetMinutes: action.offsetMinutes,
    dueAt: due.dueAt,
    completionEffect: effect,
    templateKey: clean(action.templateKey),
  };
}

export function dueForStoredAction(input: {
  action: Pick<
    TravelActionVo,
    'scheduleMode' | 'absoluteDueAt' | 'anchorType' | 'anchorId' | 'anchorPoint' | 'offsetMinutes' | 'itineraryItemId'
  >;
  trip: TripClock;
  items: Array<{ id: string; startAt?: string; endAt?: string }>;
}) {
  const anchorId = input.action.anchorType === 'itinerary' ? input.action.anchorId || input.action.itineraryItemId : undefined;
  const item = input.items.find((entry) => entry.id === anchorId);
  return computeDueAt({
    scheduleMode: input.action.scheduleMode,
    absoluteDueAt: input.action.absoluteDueAt,
    anchorType: input.action.anchorType,
    anchorPoint: input.action.anchorPoint,
    offsetMinutes: input.action.offsetMinutes,
    trip: input.trip,
    item,
  });
}

export function completionPlan(input: {
  actionStatus: ActionStatus;
  effect: CompletionEffect;
  completedAt: string;
  item?: { id: string; status: ItemStatus } | null;
  booking?: { id: string; status: BookingStatus } | null;
}): { snapshot: EffectSnapshot; itemStatus?: ItemStatus; bookingStatus?: BookingStatus } {
  const snapshot: EffectSnapshot = {
    actionStatus: input.actionStatus,
    completedAt: null,
  };
  let itemStatus: ItemStatus | undefined;
  let bookingStatus: BookingStatus | undefined;
  if (input.effect === 'complete_itinerary' && input.item && input.item.status === 'planned') {
    snapshot.item = { id: input.item.id, status: input.item.status };
    itemStatus = 'done';
  }
  if (input.effect === 'mark_booking_booked' && input.booking && input.booking.status !== 'cancelled' && input.booking.status !== 'booked') {
    snapshot.booking = { id: input.booking.id, status: input.booking.status };
    bookingStatus = 'booked';
  }
  return { snapshot, itemStatus, bookingStatus };
}

export function restoreTargets(input: {
  snapshot?: EffectSnapshot | null;
  item?: { id: string; status: ItemStatus } | null;
  booking?: { id: string; status: BookingStatus } | null;
}) {
  const snapshot = input.snapshot;
  return {
    actionStatus: snapshot?.actionStatus,
    completedAt: snapshot?.completedAt || undefined,
    itemStatus:
      snapshot?.item && input.item?.id === snapshot.item.id && input.item.status === 'done'
        ? snapshot.item.status
        : undefined,
    bookingStatus:
      snapshot?.booking && input.booking?.id === snapshot.booking.id && input.booking.status === 'booked'
        ? snapshot.booking.status
        : undefined,
  };
}

export function blockingActionIds(
  actions: Array<Pick<TravelActionVo, 'id' | 'scheduleMode' | 'anchorType' | 'anchorId' | 'itineraryItemId' | 'bookingId'>>,
  target: { itemId?: string; bookingId?: string },
) {
  return actions
    .filter((action) => {
      if (target.itemId && (action.itineraryItemId === target.itemId || (action.scheduleMode === 'relative' && action.anchorType === 'itinerary' && action.anchorId === target.itemId))) {
        return true;
      }
      if (target.bookingId && action.bookingId === target.bookingId) return true;
      return false;
    })
    .map((action) => action.id);
}

export function expenseCommandBody(cost: Pick<TripCostVo, 'id' | 'tripId' | 'title' | 'amount' | 'currency' | 'occurredAt' | 'paymentStatus'>): ExpenseCommandSnapshot | { reason: string } {
  if (cost.paymentStatus !== 'paid') return { reason: 'travel.error.payment' };
  if (!(cost.amount > 0)) return { reason: 'travel.error.amount' };
  if (cost.currency !== TRAVEL_CURRENCY) return { reason: 'travel.error.currency' };
  return {
    transactionType: 'expense',
    amount: cost.amount,
    title: cost.title,
    category: 'travel',
    tags: expenseTags(cost.tripId, cost.id),
    occurredAt: cost.occurredAt || new Date().toISOString(),
  };
}

export function todoBodyFor(action: Pick<TravelActionVo, 'title' | 'description' | 'dueAt'>, timeZone: string) {
  return growthTodoBody(action, timeZone);
}

export function normalizeSuggestTrip(input: unknown) {
  const body = (input && typeof input === 'object' ? input : {}) as CreateTripDraftVo;
  return prepareTripDraft({
    ...body,
    currency: TRAVEL_CURRENCY,
    actions: (body.actions || []).map((action) => ({ ...action })),
    costs: (body.costs || []).map((cost) => ({ ...cost, paymentStatus: 'estimated' })),
  });
}
