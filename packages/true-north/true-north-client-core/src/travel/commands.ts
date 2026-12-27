/** Prepare reviewed native commands without changing domain data or retry identities. */
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import type { BusinessFields } from '@deepseek-ai/dsh-true-north-business/types'
import type * as T from '@deepseek-ai/dsh-true-north-travel/types'
import type { TravelEditor } from './store.ts'
/**
 * Read textual primitive form values without coercing objects.
 * @param fields - Current JSON form values.
 * @param key - Field to display.
 * @returns its textual draft value.
 */
export function text(fields: BusinessFields, key: string): string {
  const value = fields[key]
  return typeof value === 'string'
        || typeof value === 'number'
    ? String(value)
    : ''
}
function fields(value: object): BusinessFields { return JSON.parse(JSON.stringify(value)) as BusinessFields }
/**
 * Create the initial user-owned local-calendar itinerary draft.
 * @returns a complete local-clock draft for the first manually authored itinerary.
 */
export function emptyTrip(): BusinessFields {
  return {
    title: '',
    notes: '',
    legs: [
      {
        key: randomUUID(),
        origin: '',
        destination: '',
        mode: 'other',
        departAt: '',
        arriveAt: '',
      },
    ],
    activities: [],
    purchases: [],
    actions: [],
  }
}
/**
 * Capture the resource revisions and fields for one reviewed editor.
 * @param kind - Form role.
 * @param trip - User-selected aggregate snapshot.
 * @param record - Independently reviewed child, when editing.
 * @returns a retained form with one retry identity.
 */
export function editorFor(
  kind: 'newTrip' | 'trip' | 'leg' | 'activity' | 'purchase' | 'action',
  trip: T.TravelTripDetail | null,
  record?: T.TravelLeg | T.TravelActivity | T.TravelPurchase | T.TravelAction,
): TravelEditor {
  let value: BusinessFields
  switch (kind) {
    case 'newTrip':
      value = emptyTrip()
      break
    case 'trip':
      value = { title: trip?.title ?? '', notes: trip?.notes ?? '', status: trip?.status ?? 'planning' }
      break
    case 'leg':
      value = record
        ? fields(record)
        : {
          origin: '',
          destination: '',
          mode: 'other',
          departAt: '',
          arriveAt: '',
          status: 'planned',
        }
      break
    case 'activity':
      value = record
        ? fields(record)
        : {
          kind: 'activity',
          title: '',
          startAt: '',
          endAt: '',
          location: '',
          description: '',
          links: [],
          status: 'planned',
        }
      break
    case 'purchase':
      value = record
        ? fields(record)
        : {
          kind: 'other',
          title: '',
          provider: '',
          confirmationNo: '',
          amount: '',
          occurredAt: '',
          orderBy: '',
          procurementStatus: 'planned',
          paymentStatus: 'estimated',
        }
      break
    case 'action':
      value = record
        ? fields(record)
        : {
          title: '',
          description: '',
          scheduleMode: 'absolute',
          absoluteDueAt: '',
          anchorType: 'trip',
          anchorId: trip?.id
                        ?? '',
          anchorPoint: 'start',
          offsetMinutes: '0',
          completionEffect: 'action_only',
        }
      break
  }
  return {
    kind,
    title: kind === 'newTrip'
      ? 'newTrip'
      : kind === 'trip'
        ? 'editTrip'
        : kind,
    commandId: randomUUID() as T.TravelCommandId,
    trip,
    record: record
            ?? null,
    fields: value,
    intent: null,
    workflow: null,
  }
}
/**
 * Capture the exact command selected for explicit human confirmation.
 * @param title - Localized operation name.
 * @param trip - Reviewed aggregate.
 * @param record - Reviewed target resource.
 * @param intent - Exact explicitly confirmed command.
 * @returns a retained decision form.
 */
export function decisionFor(
  title: TravelEditor['title'],
  trip: T.TravelTripDetail,
  record: T.TravelRecord,
  intent: T.TravelCommand,
): TravelEditor {
  return {
    kind: 'decision',
    title,
    trip,
    record,
    intent,
    commandId: randomUUID() as T.TravelCommandId,
    fields: {},
    workflow: null,
  }
}
/**
 * Build a command from the retained user fields and reviewed revisions.
 * @param editor - User-owned fields and reviewed resource snapshots.
 * @returns the command to freeze before crossing the Remote boundary.
 */
export function commandFor(editor: TravelEditor): T.TravelCommand {
  if (editor.intent)
    return editor.intent
  const value = (key: string): string => text(editor.fields, key), optional = (key: string): string | undefined => value(key) || undefined
  if (editor.kind === 'newTrip')
    return { kind: 'createTrip', input: JSON.parse(JSON.stringify(editor.fields)) as T.TripInput }
  const trip = editor.trip
  if (!trip)
    throw new Error('A committed Travel editor requires its reviewed itinerary')
  const id = editor.record?.id, expectedRevision = editor.record?.revision ?? 0
  switch (editor.kind) {
    case 'trip': return {
      kind: 'updateTrip',
      id: trip.id,
      expectedRevision: trip.revision,
      input: {
        title: value('title'),
        notes: value('notes'),
        status: value('status') as T.TripStatus,
      },
    }
    case 'leg': {
      const input: T.LegInput = {
        origin: value('origin'),
        destination: value('destination'),
        mode: value('mode') as T.LegMode,
        departAt: value('departAt'),
        arriveAt: value('arriveAt'),
        status: value('status') as T.LegStatus,
      }
      return id
        ? {
          kind: 'updateLeg',
          id,
          expectedRevision,
          input,
        }
        : {
          kind: 'createLeg',
          tripId: trip.id,
          expectedTripRevision: trip.revision,
          input,
        }
    }
    case 'activity': {
      const input: T.ActivityInput = {
        title: value('title'),
        kind: value('kind') as T.ActivityKind,
        legId: optional('legId') as T.TravelId | undefined,
        startAt: optional('startAt'),
        endAt: optional('endAt'),
        location: optional('location'),
        description: optional('description'),
        links: Array.isArray(editor.fields.links)
          ? editor.fields.links.filter((item): item is string => typeof item === 'string')
          : [],
        status: value('status') as T.ActivityStatus,
      }
      return id
        ? {
          kind: 'updateActivity',
          id,
          expectedRevision,
          input,
        }
        : {
          kind: 'createActivity',
          tripId: trip.id,
          expectedTripRevision: trip.revision,
          input,
        }
    }
    case 'purchase': {
      const input: T.PurchaseInput = {
        title: value('title'),
        kind: value('kind') as T.PurchaseKind,
        legId: optional('legId') as T.TravelId | undefined,
        activityId: optional('activityId') as T.TravelId | undefined,
        provider: optional('provider'),
        confirmationNo: optional('confirmationNo'),
        orderBy: optional('orderBy'),
        notes: optional('notes'),
        amount: value('amount')
          ? Number(value('amount'))
          : undefined,
        occurredAt: optional('occurredAt'),
        procurementStatus: value('procurementStatus') as T.ProcurementStatus,
        paymentStatus: value('paymentStatus') as T.PaymentStatus,
      }
      return id
        ? {
          kind: 'updatePurchase',
          id,
          expectedRevision,
          input,
        }
        : {
          kind: 'createPurchase',
          tripId: trip.id,
          expectedTripRevision: trip.revision,
          input,
        }
    }
    case 'action': {
      const input: T.ActionInput = {
        title: value('title'),
        description: optional('description'),
        legId: optional('legId') as T.TravelId | undefined,
        activityId: optional('activityId') as T.TravelId | undefined,
        purchaseId: optional('purchaseId') as T.TravelId | undefined,
        scheduleMode: value('scheduleMode') as T.ScheduleMode,
        absoluteDueAt: optional('absoluteDueAt'),
        anchorType: optional('anchorType') as T.AnchorType | undefined,
        anchorId: optional('anchorId') as T.TravelId | undefined,
        anchorPoint: value('anchorPoint') as T.AnchorPoint,
        offsetMinutes: value('offsetMinutes')
          ? Number(value('offsetMinutes'))
          : undefined,
        completionEffect: value('completionEffect') as T.CompletionEffect,
      }
      return id
        ? {
          kind: 'updateAction',
          id,
          expectedRevision,
          input,
        }
        : {
          kind: 'createAction',
          tripId: trip.id,
          expectedTripRevision: trip.revision,
          input,
        }
    }
    case 'decision':
    case 'request': throw new Error('A reviewed decision requires its explicit command')
    default: return assertNever(editor.kind)
  }
}
