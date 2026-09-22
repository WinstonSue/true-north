import type { EntityManager } from 'typeorm';
import { pluginResourceUri } from '@true-north/plugin-contract';
import { DEFAULT_TRIP_TIME_ZONE, TRAVEL_CURRENCY } from '@true-north/vo';
import type {
  BookingVo,
  CreateTripDraftVo,
  ItineraryItemVo,
  PreparedExpenseLinkVo,
  PreparedTodoLinkVo,
  SyncRecordVo,
  TravelActionVo,
  TripCostVo,
  TripDeletePreviewVo,
  TripDetailVo,
  TripSummaryVo,
  TripVo,
  UpdateTripVo,
  UpsertBookingVo,
  UpsertItineraryItemVo,
  UpsertTravelActionVo,
  UpsertTripCostVo,
} from '@true-north/vo';
import { store } from '../storage';
import {
  blockingActionIds,
  completionPlan,
  dueForStoredAction,
  expenseCommandBody,
  prepareTripDraft,
  restoreTargets,
  todoBodyFor,
} from '../../shared/domain.ts';
import { expenseCreateKey, todoCreateKey } from '../../shared/keys.ts';
import { BOOKING_ACTION_TEMPLATES, templateKeyFor } from '../../shared/templates.ts';
import { calendarDay } from '../../shared/schedule.ts';
import { BookingRecord, ItineraryItemRecord, TravelActionRecord, TripCostRecord, TripRecord } from './records';

function iso(value?: Date | string | null) {
  if (!value) return undefined;
  return value instanceof Date ? value.toISOString() : value;
}

function repos(manager?: EntityManager) {
  const db = manager ?? store().manager;
  return {
    trips: db.getRepository(TripRecord),
    items: db.getRepository(ItineraryItemRecord),
    bookings: db.getRepository(BookingRecord),
    actions: db.getRepository(TravelActionRecord),
    costs: db.getRepository(TripCostRecord),
  };
}

function toTrip(entity: TripRecord): TripVo {
  return {
    id: entity.id,
    title: entity.title,
    destination: entity.destination,
    startDate: entity.startDate,
    endDate: entity.endDate,
    timeZone: entity.timeZone,
    currency: entity.currency,
    status: entity.status,
    notes: entity.notes,
    revision: entity.revision || 1,
    createdAt: iso(entity.createdAt) || '',
    updatedAt: iso(entity.updatedAt) || '',
  };
}

function toItem(entity: ItineraryItemRecord): ItineraryItemVo {
  return {
    id: entity.id,
    tripId: entity.tripId,
    kind: entity.kind,
    title: entity.title,
    startAt: entity.startAt,
    endAt: entity.endAt,
    location: entity.location,
    description: entity.description,
    links: entity.links || [],
    sequence: entity.sequence || 0,
    status: entity.status,
    revision: entity.revision || 1,
    createdAt: iso(entity.createdAt) || '',
    updatedAt: iso(entity.updatedAt) || '',
  };
}

function toBooking(entity: BookingRecord): BookingVo {
  return {
    id: entity.id,
    tripId: entity.tripId,
    itineraryItemId: entity.itineraryItemId,
    kind: entity.kind,
    title: entity.title,
    provider: entity.provider,
    confirmationNo: entity.confirmationNo,
    bookingDeadline: entity.bookingDeadline,
    status: entity.status,
    notes: entity.notes,
    revision: entity.revision || 1,
    createdAt: iso(entity.createdAt) || '',
    updatedAt: iso(entity.updatedAt) || '',
  };
}

function toAction(entity: TravelActionRecord): TravelActionVo {
  return {
    id: entity.id,
    tripId: entity.tripId,
    itineraryItemId: entity.itineraryItemId,
    bookingId: entity.bookingId,
    title: entity.title,
    description: entity.description,
    status: entity.status,
    completedAt: entity.completedAt,
    scheduleMode: entity.scheduleMode,
    absoluteDueAt: entity.absoluteDueAt,
    anchorType: entity.anchorType,
    anchorId: entity.anchorId,
    anchorPoint: entity.anchorPoint,
    offsetMinutes: entity.offsetMinutes,
    dueAt: entity.dueAt,
    completionEffect: entity.completionEffect,
    templateKey: entity.templateKey,
    todoUri: entity.todoUri,
    todoRevision: entity.todoRevision,
    todoCreateKey: entity.todoCreateKey,
    todoCreateSnapshot: entity.todoCreateSnapshot,
    syncedSnapshot: entity.syncedSnapshot,
    syncState: entity.syncState,
    lastSyncError: entity.lastSyncError,
    conflictRevision: entity.conflictRevision,
    effectSnapshot: entity.effectSnapshot,
    revision: entity.revision || 1,
    createdAt: iso(entity.createdAt) || '',
    updatedAt: iso(entity.updatedAt) || '',
  };
}

function toCost(entity: TripCostRecord): TripCostVo {
  return {
    id: entity.id,
    tripId: entity.tripId,
    itineraryItemId: entity.itineraryItemId,
    bookingId: entity.bookingId,
    title: entity.title,
    amount: entity.amount,
    currency: entity.currency,
    occurredAt: entity.occurredAt,
    paymentStatus: entity.paymentStatus,
    expenseUri: entity.expenseUri,
    expenseRevision: entity.expenseRevision,
    expenseCreateKey: entity.expenseCreateKey,
    expenseCreateSnapshot: entity.expenseCreateSnapshot,
    accountingState: entity.accountingState,
    lastSyncError: entity.lastSyncError,
    revision: entity.revision || 1,
    createdAt: iso(entity.createdAt) || '',
    updatedAt: iso(entity.updatedAt) || '',
  };
}

function sortItems(items: ItineraryItemRecord[], timeZone: string) {
  return [...items].sort((left, right) => {
    const leftDay = (left.startAt && calendarDay(left.startAt, timeZone)) || '';
    const rightDay = (right.startAt && calendarDay(right.startAt, timeZone)) || '';
    if (leftDay !== rightDay) return leftDay < rightDay ? -1 : 1;
    if (left.sequence !== right.sequence) return left.sequence - right.sequence;
    return (left.startAt || '').localeCompare(right.startAt || '');
  });
}

async function detailOf(id: string, manager?: EntityManager): Promise<TripDetailVo | null> {
  const db = repos(manager);
  const trip = await db.trips.findOneBy({ id });
  if (!trip) return null;
  const [items, bookings, actions, costs] = await Promise.all([
    db.items.findBy({ tripId: id }),
    db.bookings.findBy({ tripId: id }),
    db.actions.findBy({ tripId: id }),
    db.costs.findBy({ tripId: id }),
  ]);
  return {
    ...toTrip(trip),
    items: sortItems(items, trip.timeZone).map(toItem),
    bookings: bookings.map(toBooking),
    actions: actions.map(toAction),
    costs: costs.map(toCost),
  };
}

async function recomputeActions(trip: TripRecord, manager?: EntityManager) {
  const db = repos(manager);
  const items = await db.items.findBy({ tripId: trip.id });
  const actions = await db.actions.findBy({ tripId: trip.id });
  const changed: TravelActionRecord[] = [];
  for (const action of actions) {
    if (action.scheduleMode !== 'relative' || action.status !== 'pending') continue;
    const due = dueForStoredAction({ action: toAction(action), trip, items });
    if (!due.dueAt || due.dueAt === action.dueAt) continue;
    action.dueAt = due.dueAt;
    action.revision = (action.revision || 1) + 1;
    if (action.todoUri) {
      action.syncState = 'error';
      action.lastSyncError = 'travel.sync.stale';
    }
    changed.push(await db.actions.save(action));
  }
  return changed.map(toAction);
}

function markTodoStale(action: TravelActionRecord, previousDue?: string) {
  const changed = previousDue !== undefined && previousDue !== action.dueAt;
  if (action.todoUri && (changed || action.syncState === 'synced')) {
    action.syncState = 'error';
    action.lastSyncError = 'travel.sync.stale';
  }
}

export class TravelService {
  async list(): Promise<TripSummaryVo[]> {
    const db = repos();
    const trips = await db.trips.find({ order: { startDate: 'ASC' } });
    const [bookings, actions, costs] = await Promise.all([
      db.bookings.find(),
      db.actions.find(),
      db.costs.find(),
    ]);
    return trips.map((trip) => ({
      ...toTrip(trip),
      bookingTotal: bookings.filter((item) => item.tripId === trip.id).length,
      bookingBooked: bookings.filter((item) => item.tripId === trip.id && item.status === 'booked').length,
      actionTotal: actions.filter((item) => item.tripId === trip.id).length,
      actionDone: actions.filter((item) => item.tripId === trip.id && item.status === 'done').length,
      linkedAmount: costs
        .filter((item) => item.tripId === trip.id && item.accountingState === 'linked')
        .reduce((sum, item) => sum + item.amount, 0),
    }));
  }

  detail(id: string, manager?: EntityManager) {
    return detailOf(id, manager);
  }

  async create(draft: CreateTripDraftVo, manager?: EntityManager) {
    const prepared = prepareTripDraft(draft);
    if (!prepared.ok) throw new Error('reason' in prepared ? prepared.reason : 'travel.error.unknown');
    const write = async (tx: EntityManager) => {
      const db = repos(tx);
      const value = prepared.value;
      const trip = await db.trips.save(
        db.trips.create({
          title: value.title,
          destination: value.destination,
          startDate: value.startDate,
          endDate: value.endDate,
          timeZone: value.timeZone,
          currency: value.currency,
          status: value.status,
          notes: value.notes,
          revision: 1,
        }),
      );
      const itemIds = new Map<string, string>();
      for (const item of value.items) {
        const saved = await db.items.save(
          db.items.create({
            tripId: trip.id,
            kind: item.kind,
            title: item.title,
            startAt: item.startAt,
            endAt: item.endAt,
            location: item.location,
            description: item.description,
            links: item.links,
            sequence: item.sequence,
            status: item.status,
            revision: 1,
          }),
        );
        itemIds.set(item.key, saved.id);
      }
      const bookingIds = new Map<string, string>();
      for (const booking of value.bookings) {
        const saved = await db.bookings.save(
          db.bookings.create({
            tripId: trip.id,
            itineraryItemId: booking.itineraryKey ? itemIds.get(booking.itineraryKey) : undefined,
            kind: booking.kind,
            title: booking.title,
            provider: booking.provider,
            confirmationNo: booking.confirmationNo,
            bookingDeadline: booking.bookingDeadline,
            status: booking.status,
            notes: booking.notes,
            revision: 1,
          }),
        );
        bookingIds.set(booking.key, saved.id);
      }
      for (const action of value.actions) {
        const itineraryItemId = action.itineraryKey ? itemIds.get(action.itineraryKey) : undefined;
        const anchorId = action.anchorType === 'itinerary' && action.anchorKey ? itemIds.get(action.anchorKey) : action.anchorType === 'trip' ? trip.id : undefined;
        await db.actions.save(
          db.actions.create({
            tripId: trip.id,
            itineraryItemId,
            bookingId: action.bookingKey ? bookingIds.get(action.bookingKey) : undefined,
            title: action.title,
            description: action.description,
            status: 'pending',
            scheduleMode: action.scheduleMode,
            absoluteDueAt: action.absoluteDueAt,
            anchorType: action.anchorType,
            anchorId,
            anchorPoint: action.anchorPoint,
            offsetMinutes: action.offsetMinutes,
            dueAt: action.dueAt,
            completionEffect: action.completionEffect,
            templateKey: action.templateKey,
            syncState: 'local',
            revision: 1,
          }),
        );
      }
      for (const cost of value.costs) {
        await db.costs.save(
          db.costs.create({
            tripId: trip.id,
            itineraryItemId: cost.itineraryKey ? itemIds.get(cost.itineraryKey) : undefined,
            bookingId: cost.bookingKey ? bookingIds.get(cost.bookingKey) : undefined,
            title: cost.title,
            amount: cost.amount,
            currency: cost.currency,
            occurredAt: cost.occurredAt,
            paymentStatus: 'estimated',
            accountingState: 'unlinked',
            revision: 1,
          }),
        );
      }
      return detailOf(trip.id, tx);
    };
    const detail = manager ? await write(manager) : await store().runInTransaction((tx) => write(tx.manager));
    if (!detail) throw new Error('travel.error.missing');
    return detail;
  }

  async updateTrip(id: string, body: UpdateTripVo) {
    const db = repos();
    const trip = await db.trips.findOneBy({ id });
    if (!trip) throw new Error('travel.error.missing');
    const next = {
      ...trip,
      title: body.title?.trim() || trip.title,
      destination: body.destination === undefined ? trip.destination : body.destination,
      startDate: body.startDate || trip.startDate,
      endDate: body.endDate || trip.endDate,
      timeZone: body.timeZone || trip.timeZone,
      status: body.status || trip.status,
      notes: body.notes === undefined ? trip.notes : body.notes,
      currency: TRAVEL_CURRENCY,
    };
    const draft = prepareTripDraft({
      title: next.title,
      startDate: next.startDate,
      endDate: next.endDate,
      timeZone: next.timeZone,
      items: (await db.items.findBy({ tripId: id })).map((item) => ({
        kind: item.kind,
        title: item.title,
        startAt: item.startAt,
        endAt: item.endAt,
      })),
    });
    if (!draft.ok) throw new Error('reason' in draft ? draft.reason : 'travel.error.unknown');
    Object.assign(trip, next);
    trip.revision = (trip.revision || 1) + 1;
    await db.trips.save(trip);
    await recomputeActions(trip);
    return detailOf(id);
  }

  async deletePreview(id: string): Promise<TripDeletePreviewVo> {
    const detail = await detailOf(id);
    if (!detail) throw new Error('travel.error.missing');
    return {
      itemCount: detail.items.length,
      bookingCount: detail.bookings.length,
      actionCount: detail.actions.length,
      costCount: detail.costs.length,
      linkedTodoCount: detail.actions.filter((item) => item.todoUri).length,
      linkedExpenseCount: detail.costs.filter((item) => item.expenseUri).length,
    };
  }

  async deleteTrip(id: string) {
    await this.deletePreview(id);
    await store().runInTransaction(async (tx) => {
      const db = repos(tx.manager);
      await db.actions.softDelete({ tripId: id });
      await db.costs.softDelete({ tripId: id });
      await db.bookings.softDelete({ tripId: id });
      await db.items.softDelete({ tripId: id });
      await db.trips.softDelete({ id });
    });
    return true;
  }

  async createItem(tripId: string, body: UpsertItineraryItemVo) {
    const db = repos();
    const trip = await db.trips.findOneBy({ id: tripId });
    if (!trip) throw new Error('travel.error.missing');
    const siblings = await db.items.findBy({ tripId });
    const sequence = siblings.reduce((max, item) => Math.max(max, item.sequence), -1) + 1;
    const draft = prepareTripDraft({
      title: trip.title,
      startDate: trip.startDate,
      endDate: trip.endDate,
      timeZone: trip.timeZone,
      items: [{ ...body, key: 'next' }],
    });
    if (!draft.ok) throw new Error('reason' in draft ? draft.reason : 'travel.error.unknown');
    const item = draft.value.items[0];
    await db.items.save(
      db.items.create({
        tripId,
        kind: item.kind,
        title: item.title,
        startAt: item.startAt,
        endAt: item.endAt,
        location: item.location,
        description: item.description,
        links: item.links,
        sequence,
        status: body.status || 'planned',
        revision: 1,
      }),
    );
    return detailOf(tripId);
  }

  async updateItem(id: string, body: UpsertItineraryItemVo) {
    const db = repos();
    const current = await db.items.findOneBy({ id });
    if (!current) throw new Error('travel.error.missing');
    const trip = await db.trips.findOneBy({ id: current.tripId });
    if (!trip) throw new Error('travel.error.missing');
    const draft = prepareTripDraft({
      title: trip.title,
      startDate: trip.startDate,
      endDate: trip.endDate,
      timeZone: trip.timeZone,
      items: [{ ...body, key: 'next', status: body.status || current.status }],
    });
    if (!draft.ok) throw new Error('reason' in draft ? draft.reason : 'travel.error.unknown');
    const item = draft.value.items[0];
    Object.assign(current, {
      kind: item.kind,
      title: item.title,
      startAt: item.startAt,
      endAt: item.endAt,
      location: item.location,
      description: item.description,
      links: item.links,
      status: item.status,
      revision: (current.revision || 1) + 1,
    });
    await db.items.save(current);
    await recomputeActions(trip);
    return detailOf(trip.id);
  }

  async moveItem(id: string, direction: 'up' | 'down') {
    const db = repos();
    const current = await db.items.findOneBy({ id });
    if (!current) throw new Error('travel.error.missing');
    const trip = await db.trips.findOneBy({ id: current.tripId });
    if (!trip) throw new Error('travel.error.missing');
    const ordered = sortItems(await db.items.findBy({ tripId: trip.id }), trip.timeZone);
    const index = ordered.findIndex((item) => item.id === id);
    const swapIndex = direction === 'up' ? index - 1 : index + 1;
    const other = ordered[swapIndex];
    if (!other) return detailOf(trip.id);
    const sequence = current.sequence;
    current.sequence = other.sequence;
    other.sequence = sequence;
    if (current.sequence === other.sequence) {
      current.sequence = swapIndex;
      other.sequence = index;
    }
    await db.items.save([current, other]);
    return detailOf(trip.id);
  }

  async deleteItem(id: string) {
    const db = repos();
    const current = await db.items.findOneBy({ id });
    if (!current) throw new Error('travel.error.missing');
    const actions = await db.actions.findBy({ tripId: current.tripId });
    if (blockingActionIds(actions.map(toAction), { itemId: id }).length) throw new Error('travel.error.anchor');
    await db.items.softDelete({ id });
    return detailOf(current.tripId);
  }

  async createBooking(tripId: string, body: UpsertBookingVo) {
    const db = repos();
    const trip = await db.trips.findOneBy({ id: tripId });
    if (!trip) throw new Error('travel.error.missing');
    if (!body.title?.trim()) throw new Error('travel.error.title');
    await db.bookings.save(
      db.bookings.create({
        tripId,
        itineraryItemId: body.itineraryItemId,
        kind: body.kind,
        title: body.title.trim(),
        provider: body.provider,
        confirmationNo: body.confirmationNo,
        bookingDeadline: body.bookingDeadline,
        status: body.status || 'needed',
        notes: body.notes,
        revision: 1,
      }),
    );
    return detailOf(tripId);
  }

  async updateBooking(id: string, body: UpsertBookingVo) {
    const db = repos();
    const current = await db.bookings.findOneBy({ id });
    if (!current) throw new Error('travel.error.missing');
    if (!body.title?.trim()) throw new Error('travel.error.title');
    Object.assign(current, {
      itineraryItemId: body.itineraryItemId,
      kind: body.kind,
      title: body.title.trim(),
      provider: body.provider,
      confirmationNo: body.confirmationNo,
      bookingDeadline: body.bookingDeadline,
      status: body.status || current.status,
      notes: body.notes,
      revision: (current.revision || 1) + 1,
    });
    await db.bookings.save(current);
    return detailOf(current.tripId);
  }

  async deleteBooking(id: string) {
    const db = repos();
    const current = await db.bookings.findOneBy({ id });
    if (!current) throw new Error('travel.error.missing');
    const actions = await db.actions.findBy({ tripId: current.tripId });
    if (blockingActionIds(actions.map(toAction), { bookingId: id }).length) throw new Error('travel.error.anchor');
    await db.bookings.softDelete({ id });
    return detailOf(current.tripId);
  }

  async applyBookingTemplates(id: string) {
    const db = repos();
    const booking = await db.bookings.findOneBy({ id });
    if (!booking) throw new Error('travel.error.missing');
    const trip = await db.trips.findOneBy({ id: booking.tripId });
    if (!trip) throw new Error('travel.error.missing');
    const item = booking.itineraryItemId ? await db.items.findOneBy({ id: booking.itineraryItemId }) : null;
    const existing = new Set((await db.actions.findBy({ tripId: trip.id })).map((action) => action.templateKey));
    for (const template of BOOKING_ACTION_TEMPLATES[booking.kind] || []) {
      const templateKey = templateKeyFor(booking.kind, template.key);
      if (existing.has(templateKey)) continue;
      const anchorType = template.scheduleMode === 'relative' ? (item ? 'itinerary' : 'trip') : undefined;
      const due = dueForStoredAction({
        action: {
          scheduleMode: template.scheduleMode,
          absoluteDueAt: template.useDeadline ? booking.bookingDeadline || new Date().toISOString() : undefined,
          anchorType,
          anchorId: item?.id,
          anchorPoint: template.anchorPoint,
          offsetMinutes: template.offsetMinutes,
          itineraryItemId: item?.id,
        },
        trip,
        items: item ? [item] : [],
      });
      if (!due.dueAt) continue;
      await db.actions.save(
        db.actions.create({
          tripId: trip.id,
          itineraryItemId: item?.id,
          bookingId: booking.id,
          title: template.title,
          status: 'pending',
          scheduleMode: template.scheduleMode,
          absoluteDueAt: template.scheduleMode === 'absolute' ? due.dueAt : undefined,
          anchorType,
          anchorId: anchorType === 'itinerary' ? item?.id : anchorType === 'trip' ? trip.id : undefined,
          anchorPoint: template.anchorPoint,
          offsetMinutes: template.offsetMinutes,
          dueAt: due.dueAt,
          completionEffect: template.completionEffect,
          templateKey,
          syncState: 'local',
          revision: 1,
        }),
      );
    }
    return detailOf(trip.id);
  }

  async createAction(tripId: string, body: UpsertTravelActionVo) {
    const db = repos();
    const trip = await db.trips.findOneBy({ id: tripId });
    if (!trip) throw new Error('travel.error.missing');
    const items = await db.items.findBy({ tripId });
    const due = dueForStoredAction({ action: { ...body, itineraryItemId: body.itineraryItemId }, trip, items });
    if (!due.dueAt) throw new Error(due.error || 'travel.error.date');
    if (!body.title?.trim()) throw new Error('travel.error.title');
    await db.actions.save(
      db.actions.create({
        tripId,
        itineraryItemId: body.itineraryItemId,
        bookingId: body.bookingId,
        title: body.title.trim(),
        description: body.description,
        status: 'pending',
        scheduleMode: body.scheduleMode,
        absoluteDueAt: body.absoluteDueAt,
        anchorType: body.anchorType,
        anchorId: body.anchorId,
        anchorPoint: body.anchorPoint,
        offsetMinutes: body.offsetMinutes,
        dueAt: due.dueAt,
        completionEffect: body.completionEffect || 'action_only',
        templateKey: body.templateKey,
        syncState: 'local',
        revision: 1,
      }),
    );
    return detailOf(tripId);
  }

  async updateAction(id: string, body: UpsertTravelActionVo) {
    const db = repos();
    const current = await db.actions.findOneBy({ id });
    if (!current) throw new Error('travel.error.missing');
    const trip = await db.trips.findOneBy({ id: current.tripId });
    if (!trip) throw new Error('travel.error.missing');
    const items = await db.items.findBy({ tripId: trip.id });
    const due = dueForStoredAction({ action: { ...body, itineraryItemId: body.itineraryItemId }, trip, items });
    if (!due.dueAt) throw new Error(due.error || 'travel.error.date');
    const previousDue = current.dueAt;
    const previousTitle = current.title;
    Object.assign(current, {
      itineraryItemId: body.itineraryItemId,
      bookingId: body.bookingId,
      title: body.title.trim(),
      description: body.description,
      scheduleMode: body.scheduleMode,
      absoluteDueAt: body.absoluteDueAt,
      anchorType: body.anchorType,
      anchorId: body.anchorId,
      anchorPoint: body.anchorPoint,
      offsetMinutes: body.offsetMinutes,
      dueAt: due.dueAt,
      completionEffect: body.completionEffect || current.completionEffect,
      revision: (current.revision || 1) + 1,
    });
    if (current.todoUri && (previousDue !== current.dueAt || previousTitle !== current.title)) {
      markTodoStale(current, previousDue);
    }
    await db.actions.save(current);
    return detailOf(trip.id);
  }

  async deleteAction(id: string) {
    const db = repos();
    const current = await db.actions.findOneBy({ id });
    if (!current) throw new Error('travel.error.missing');
    await db.actions.softDelete({ id });
    return detailOf(current.tripId);
  }

  async completeLocal(id: string) {
    const db = repos();
    const current = await db.actions.findOneBy({ id });
    if (!current) throw new Error('travel.error.missing');
    if (current.todoUri) throw new Error('travel.error.linked');
    await this.applyCompletion(current, new Date().toISOString());
    return detailOf(current.tripId);
  }

  async applyCompletion(action: TravelActionRecord, completedAt: string, manager?: EntityManager) {
    if (action.status === 'done') return action;
    const db = repos(manager);
    const item = action.itineraryItemId ? await db.items.findOneBy({ id: action.itineraryItemId }) : null;
    const booking = action.bookingId ? await db.bookings.findOneBy({ id: action.bookingId }) : null;
    const plan = completionPlan({
      actionStatus: action.status,
      effect: action.completionEffect,
      completedAt,
      item,
      booking,
    });
    action.status = 'done';
    action.completedAt = completedAt;
    action.effectSnapshot = plan.snapshot;
    action.revision = (action.revision || 1) + 1;
    if (action.todoUri) {
      action.syncState = 'synced';
      action.lastSyncError = undefined;
    }
    await db.actions.save(action);
    if (plan.itemStatus && item) {
      item.status = plan.itemStatus;
      item.revision = (item.revision || 1) + 1;
      await db.items.save(item);
    }
    if (plan.bookingStatus && booking) {
      booking.status = plan.bookingStatus;
      booking.revision = (booking.revision || 1) + 1;
      await db.bookings.save(booking);
    }
    return action;
  }

  async restoreCompletion(action: TravelActionRecord, manager?: EntityManager) {
    const db = repos(manager);
    const item = action.effectSnapshot?.item ? await db.items.findOneBy({ id: action.effectSnapshot.item.id }) : null;
    const booking = action.effectSnapshot?.booking ? await db.bookings.findOneBy({ id: action.effectSnapshot.booking.id }) : null;
    const restored = restoreTargets({ snapshot: action.effectSnapshot, item, booking });
    action.status = restored.actionStatus || 'pending';
    action.completedAt = restored.completedAt;
    action.effectSnapshot = undefined;
    action.revision = (action.revision || 1) + 1;
    await db.actions.save(action);
    if (restored.itemStatus && item) {
      item.status = restored.itemStatus;
      item.revision = (item.revision || 1) + 1;
      await db.items.save(item);
    }
    if (restored.bookingStatus && booking) {
      booking.status = restored.bookingStatus;
      booking.revision = (booking.revision || 1) + 1;
      await db.bookings.save(booking);
    }
    return action;
  }

  async prepareTodo(id: string): Promise<PreparedTodoLinkVo> {
    const db = repos();
    const action = await db.actions.findOneBy({ id });
    if (!action) throw new Error('travel.error.missing');
    if (action.todoUri) return { alreadyLinked: true, action: toAction(action) };
    const trip = await db.trips.findOneBy({ id: action.tripId });
    if (!trip) throw new Error('travel.error.missing');
    if (!action.todoCreateSnapshot) {
      const input = todoBodyFor(action, trip.timeZone || DEFAULT_TRIP_TIME_ZONE);
      if (!input?.name) throw new Error('travel.error.date');
      action.todoCreateKey = todoCreateKey(action.id);
      action.todoCreateSnapshot = input;
      action.syncState = 'syncing';
      await db.actions.save(action);
    }
    return {
      alreadyLinked: false,
      key: action.todoCreateKey,
      input: action.todoCreateSnapshot,
      action: toAction(action),
    };
  }

  async prepareExpense(id: string): Promise<PreparedExpenseLinkVo> {
    const db = repos();
    const cost = await db.costs.findOneBy({ id });
    if (!cost) throw new Error('travel.error.missing');
    if (cost.expenseUri) return { alreadyLinked: true, cost: toCost(cost) };
    if (!cost.expenseCreateSnapshot) {
      const input = expenseCommandBody(toCost(cost));
      if ('reason' in input) throw new Error(input.reason);
      cost.expenseCreateKey = expenseCreateKey(cost.id);
      cost.expenseCreateSnapshot = input;
      cost.accountingState = 'syncing';
      await db.costs.save(cost);
    }
    return {
      alreadyLinked: false,
      key: cost.expenseCreateKey,
      input: cost.expenseCreateSnapshot,
      cost: toCost(cost),
    };
  }

  async recordSync(id: string, body: SyncRecordVo) {
    const db = repos();
    const action = await db.actions.findOneBy({ id });
    if (!action) throw new Error('travel.error.missing');
    if (body.syncState) action.syncState = body.syncState;
    if (body.lastSyncError !== undefined) action.lastSyncError = body.lastSyncError || undefined;
    if (body.todoUri) action.todoUri = body.todoUri;
    if (body.todoRevision) action.todoRevision = body.todoRevision;
    if (body.conflictRevision !== undefined) action.conflictRevision = body.conflictRevision || undefined;
    if (body.syncedSnapshot) action.syncedSnapshot = body.syncedSnapshot;
    action.revision = (action.revision || 1) + 1;
    await db.actions.save(action);
    return toAction(action);
  }

  async recordExpense(id: string, body: SyncRecordVo) {
    const db = repos();
    const cost = await db.costs.findOneBy({ id });
    if (!cost) throw new Error('travel.error.missing');
    if (body.accountingState) cost.accountingState = body.accountingState;
    if (body.lastSyncError !== undefined) cost.lastSyncError = body.lastSyncError || undefined;
    if (body.expenseUri) cost.expenseUri = body.expenseUri;
    if (body.expenseRevision) cost.expenseRevision = body.expenseRevision;
    cost.revision = (cost.revision || 1) + 1;
    await db.costs.save(cost);
    return toCost(cost);
  }

  async createCost(tripId: string, body: UpsertTripCostVo) {
    const db = repos();
    if (!body.title?.trim()) throw new Error('travel.error.title');
    if (!(Number(body.amount) > 0)) throw new Error('travel.error.amount');
    if (body.currency && body.currency !== TRAVEL_CURRENCY) throw new Error('travel.error.currency');
    const trip = await db.trips.findOneBy({ id: tripId });
    if (!trip) throw new Error('travel.error.missing');
    await db.costs.save(
      db.costs.create({
        tripId,
        itineraryItemId: body.itineraryItemId,
        bookingId: body.bookingId,
        title: body.title.trim(),
        amount: Number(body.amount),
        currency: TRAVEL_CURRENCY,
        occurredAt: body.occurredAt,
        paymentStatus: body.paymentStatus || 'estimated',
        accountingState: 'unlinked',
        revision: 1,
      }),
    );
    return detailOf(tripId);
  }

  async updateCost(id: string, body: UpsertTripCostVo) {
    const db = repos();
    const current = await db.costs.findOneBy({ id });
    if (!current) throw new Error('travel.error.missing');
    if (body.currency && body.currency !== TRAVEL_CURRENCY) throw new Error('travel.error.currency');
    const amount = Number(body.amount);
    if (!(amount > 0)) throw new Error('travel.error.amount');
    const diverged = Boolean(current.expenseUri) && (current.amount !== amount || current.title !== body.title.trim());
    Object.assign(current, {
      itineraryItemId: body.itineraryItemId,
      bookingId: body.bookingId,
      title: body.title.trim(),
      amount,
      currency: TRAVEL_CURRENCY,
      occurredAt: body.occurredAt,
      paymentStatus: body.paymentStatus || current.paymentStatus,
      revision: (current.revision || 1) + 1,
    });
    if (diverged) {
      current.accountingState = 'conflict';
      current.lastSyncError = 'travel.sync.diverged';
    }
    await db.costs.save(current);
    return detailOf(current.tripId);
  }

  async deleteCost(id: string) {
    const db = repos();
    const current = await db.costs.findOneBy({ id });
    if (!current) throw new Error('travel.error.missing');
    await db.costs.softDelete({ id });
    return detailOf(current.tripId);
  }

  async findActionByTodo(todoId: string, manager?: EntityManager) {
    const uri = pluginResourceUri('growth', 'todos', todoId);
    return repos(manager).actions.findOneBy({ todoUri: uri });
  }

  async findAction(id: string, manager?: EntityManager) {
    return repos(manager).actions.findOneBy({ id });
  }

  async resolve(collection: string, id: string) {
    const db = repos();
    if (collection === 'trips') {
      const trip = await db.trips.findOneBy({ id });
      return trip ? { tripId: trip.id, tab: 'overview' as const } : null;
    }
    if (collection === 'itinerary-items') {
      const item = await db.items.findOneBy({ id });
      return item ? { tripId: item.tripId, tab: 'itinerary' as const } : null;
    }
    if (collection === 'bookings') {
      const booking = await db.bookings.findOneBy({ id });
      return booking ? { tripId: booking.tripId, tab: 'bookings' as const } : null;
    }
    if (collection === 'actions') {
      const action = await db.actions.findOneBy({ id });
      return action ? { tripId: action.tripId, tab: 'actions' as const } : null;
    }
    if (collection === 'costs') {
      const cost = await db.costs.findOneBy({ id });
      return cost ? { tripId: cost.tripId, tab: 'costs' as const } : null;
    }
    return null;
  }
}

export const travelService = new TravelService();
