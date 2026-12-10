/** Discoverable itinerary draft fields for the proposal-only travel tool. */
import type { ParameterSchemaSpec } from '@deepseek-ai/dsh-tools'
const time = 'Local calendar time YYYY-MM-DDTHH:mm without a timezone offset; retain the user’s written clock time.'
const link = 'Draft key of the associated record in this same proposal.'
/** Full travel draft declaration; keys resolve to durable identities only after human confirmation. */
export const tripParameters = {
  title: { type: 'string', required: true, description: 'Short itinerary name.' },
  notes: { type: 'string' },
  legs: {
    type: 'array',
    required: true,
    description: 'At least one ordered transport leg; the first departure and final arrival define the itinerary span.',
    items: {
      type: 'object',
      additionalProperties: false,
      properties: {
        key: { type: 'string', description: 'Unique draft key for references from other records.' },
        origin: { type: 'string', required: true }, destination: { type: 'string', required: true },
        mode: { type: 'string', enum: ['flight', 'train', 'car', 'ferry', 'walk', 'other'] },
        departAt: { type: 'string', required: true, description: time }, arriveAt: { type: 'string', required: true, description: time },
      },
    },
  },
  activities: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
    key: { type: 'string' }, legKey: { type: 'string', description: link },
    kind: { type: 'string', enum: ['stay', 'attraction', 'meal', 'activity', 'free'], required: true },
    title: { type: 'string', required: true }, startAt: { type: 'string', description: time }, endAt: { type: 'string', description: time },
    location: { type: 'string' }, description: { type: 'string' }, links: { type: 'array', items: { type: 'string' } },
  } } },
  purchases: {
    type: 'array',
    description: 'Estimated CNY purchase planning; confirmation does not mark a payment paid or create a ledger record.',
    items: {
      type: 'object',
      additionalProperties: false,
      properties: {
        key: {
          type: 'string',
        },
        legKey: {
          type: 'string',
          description: `${link} Exclusive with activityKey.`,
        },
        activityKey: {
          type: 'string',
          description: `${link} Exclusive with legKey.`,
        },
        kind: {
          type: 'string',
          enum: [
            'flight',
            'train',
            'hotel',
            'ticket',
            'car',
            'other',
          ],
          required: true,
        },
        title: {
          type: 'string',
          required: true,
        },
        provider: {
          type: 'string',
        },
        confirmationNo: {
          type: 'string',
        },
        orderBy: {
          type: 'string',
          description: time,
        },
        notes: {
          type: 'string',
        },
        amount: {
          type: 'number',
          description: 'Positive estimated CNY amount, only when provided.',
        },
        occurredAt: {
          type: 'string',
          description: time,
        },
      },
    },
  },
  actions: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
    title: { type: 'string', required: true }, description: { type: 'string' },
    legKey: {
      type: 'string',
      description: link,
    },
    activityKey: {
      type: 'string',
      description: link,
    },
    purchaseKey: {
      type: 'string',
      description: link,
    },
    scheduleMode: { type: 'string', enum: ['absolute', 'relative'], required: true },
    absoluteDueAt: { type: 'string', description: `Required for absolute scheduling. ${time}` },
    anchorType: {
      type: 'string',
      enum: [
        'trip',
        'leg',
        'activity',
        'purchase',
      ],
      description: 'Relative scheduling anchor; defaults to trip.',
    },
    anchorKey: { type: 'string', description: 'Key matching anchorType; omit for the itinerary itself.' },
    anchorPoint: { type: 'string', enum: ['start', 'end'], description: 'Relative reference point, defaults to start.' },
    offsetMinutes: { type: 'integer', description: 'Relative offset; negative means before the anchor.' },
    completionEffect: {
      type: 'string',
      enum: [
        'action_only',
        'complete_activity',
        'complete_leg',
        'mark_purchase_secured',
      ],
      description: 'Effect of a separately confirmed completion; defaults to action_only.',
    },
  } } },
} as const satisfies ParameterSchemaSpec
