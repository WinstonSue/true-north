/** Native read tools and human-confirmed itinerary suggestions. */
import type { Context } from '@deepseek-ai/cordis'
import schema from '@deepseek-ai/schemastery'
import { brandString } from '@deepseek-ai/dsh-brand'
import { assertNever, type JsonValue } from '@deepseek-ai/dsh-util-values'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import { boundedPage } from '@deepseek-ai/dsh-tools/pipeline'
import { tripInputSchema } from '@deepseek-ai/dsh-true-north-travel/schema'
import type {} from '@deepseek-ai/dsh-true-north-travel'
import type {} from '@deepseek-ai/dsh-true-north-business'
import type { BusinessCommandResult, BusinessFields, BusinessKindId } from '@deepseek-ai/dsh-true-north-business/types'
import type { TravelCommandId, TravelCommandResult } from '@deepseek-ai/dsh-true-north-travel/types'
import { tripParameters } from './parameters.ts'
export const name = 'true-north-travel-agent'
export const inject = ['trueNorthTravel', 'trueNorthBusiness', 'tools']
/** Deployment-owned complete model-result budgets. */
export interface Config {
  /** Maximum travel records considered in one read. */
  maxResults: number
  /** Maximum UTF-8 bytes including record omissions and pagination metadata. */
  maxOutputBytes: number
}
export const Config: schema<Config> = schema.object({
  maxResults: schema.number().min(1).max(1000).step(1).default(50),
  maxOutputBytes: schema.number().min(1024).step(1).default(16384),
})
function business(result: TravelCommandResult): BusinessCommandResult {
  switch (result.status) {
    case 'applied':
    case 'noop': return {
      status: result.status,
      resource: {
        uri: result.resource.uri,
        revision: String(result.resource.revision),
      },
      output: result.output,
    }
    case 'conflict': return {
      status: 'conflict',
      expectedRevision: String(result.expectedRevision),
      actualRevision: String(result.actualRevision),
    }
    case 'notFound': return { status: 'notFound' }
    case 'rejected': return { status: 'rejected', code: result.code }
    default: return assertNever(result)
  }
}
/**
 * Register read-only travel queries and native proposals; models never execute itinerary writes.
 * @param ctx - Owner of tool and human-confirmation contributions.
 * @param config - Explicit complete-result limits.
 */
export function apply(ctx: Context, config: Config): void {
  const kind = brandString<BusinessKindId>('travel.create-trip')
  ctx.effect(() => ctx.trueNorthBusiness.registerKind({ id: kind, schema: tripInputSchema, async execute(input, id) {
    return business(await ctx.trueNorthTravel.execute({ kind: 'createTrip', input }, brandString<TravelCommandId>(id)))
  } }), 'travel: itinerary confirmation kind')
  ctx.tools.register(defineTool({
    name: 'read_travel',

    description: 'Read saved itineraries, transport legs, activities, purchases or preparation actions. Use a trip id to inspect its related records.',
    parameters: {
      collection: {
        type: 'string',
        enum: [
          'trips',
          'legs',
          'activities',
          'purchases',
          'actions',
        ],
        required: true,
      },
      tripId: {
        type: 'string',
        description: 'Existing trip id from a trips read; omit to inspect all saved trips.',
      },
      query: {
        type: 'string',
        description: 'Case-insensitive text search within the selected records.',
      },
      offset: {
        type: 'integer',
        description: 'Zero-based result offset, defaults to zero.',
      },
      limit: {
        type: 'integer',
        description: `Records from 1 to ${config.maxResults}, defaults to ${config.maxResults}.`,
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          collection: {
            type: 'string',
            required: true,
          },
          total: {
            type: 'integer',
            required: true,
          },
          offset: {
            type: 'integer',
            required: true,
          },
          nextOffset: {
            oneOf: [
              {
                type: 'integer',
              },
              {
                type: 'null',
              },
            ],
            required: true,
          },
          records: {
            type: 'array',
            items: {
              type: 'json',
            },
            required: true,
          },
          omittedIds: {
            type: 'array',
            items: {
              type: 'string',
            },
            required: true,
          },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: JSON.stringify(value),
        },
      ],
    },
    async execute(args) {
      const offset = args.offset ?? 0, limit = args.limit ?? config.maxResults
      if (!Number.isSafeInteger(offset)
                || offset < 0
                || limit < 1
                || limit > config.maxResults)
        throw new ToolArgsError([
          `offset must be nonnegative and limit must be from 1 to ${config.maxResults}.`,
        ])
      const trips = (await ctx.trueNorthTravel.snapshot()).trips.filter(trip => !args.tripId || trip.id === args.tripId)
      const rows = trips.flatMap((trip): {
        id: string
        value: JsonValue
      }[] => {
        if (args.collection === 'trips')
          return [
            {
              id: trip.id,
              value: {
                id: trip.id,
                title: trip.title,
                revision: trip.revision,
                status: trip.status,
                origin: trip.origin,
                destination: trip.destination,
                startAt: trip.startAt,
                endAt: trip.endAt,
                legCount: trip.legs.length,
                activityCount: trip.activities.length,
                purchaseCount: trip.purchases.length,
                actionCount: trip.actions.length,
              },
            },
          ]
        return trip[args.collection].map(row => ({ id: row.id, value: JSON.parse(JSON.stringify(row)) as JsonValue }))
      }).filter(row => !args.query || JSON.stringify(row.value).toLowerCase().includes(args.query.toLowerCase()))
      return boundedPage(rows, args.collection, offset, limit, config.maxOutputBytes, 'travel')
    },
    presentCall: args => ({
      card: 'generic',
      title: 'Read travel',
      kind: 'read',
      rawInput: args.query
                ?? args.collection,
    }),
    presentResult: () => ({
      card: 'generic',
      title: 'Travel records',
    }),
    isConcurrencySafe: () => true,
  }))
  ctx.tools.register(defineTool({
    name: 'suggest_trip',

    description: 'Prepare an itinerary for human review. Confirmation creates travel planning records; external tasks and payments require separate explicit actions.',
    parameters: tripParameters,
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          suggestionId: {
            type: 'string',
            required: true,
          },
          state: {
            type: 'string',
            const: 'awaiting_confirmation',
            required: true,
          },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: JSON.stringify(value),
        },
      ],
    },
    async execute(args, execution) {
      const parsed = tripInputSchema.safeParse(args)
      if (!parsed.success)
        throw new ToolArgsError([parsed.error.message])
      const canonical = {
        ...parsed.data,
        legs: parsed.data.legs.map((row, index) => ({
          ...row,
          key: row.key
                        ?? `leg-${index + 1}`,
        })),
        activities: parsed.data.activities?.map((row, index) => ({
          ...row,
          key: row.key
                        ?? `activity-${index + 1}`,
        })),
        purchases: parsed.data.purchases?.map((row, index) => ({
          ...row,
          key: row.key
                        ?? `purchase-${index + 1}`,
          paymentStatus: 'estimated',
        })),
        actions: parsed.data.actions?.map((row, index) => ({
          ...row,
          key: row.key
                        ?? `action-${index + 1}`,
        })),
      }
      const input = JSON.parse(JSON.stringify(canonical)) as BusinessFields
      const proposal = await ctx.trueNorthBusiness.propose(kind, parsed.data.title, input, execution)
      return { suggestionId: proposal.id, state: 'awaiting_confirmation' as const }
    },
    presentCall: args => ({
      card: 'generic',
      title: 'Suggest trip',
      kind: 'other',
      rawInput: args.title,
    }),
    presentResult: () => ({
      card: 'generic',
      title: 'Itinerary ready for review',
    }),
  }))
}
