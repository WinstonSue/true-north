/** Native travel graph capabilities, resource discovery and durable event delivery. */
import type { Context } from '@deepseek-ai/cordis'
import schema from '@deepseek-ai/schemastery'
import { brandString } from '@deepseek-ai/dsh-brand'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { assertNever, type JsonValue } from '@deepseek-ai/dsh-util-values'
import { z } from 'zod'
import { canonicalizeTimeZone } from '@deepseek-ai/dsh-util-time'
import { postingInstant } from './posting-time.ts'
import { emitTravelWorkflowEvent } from './event-delivery.ts'
import { completionAssociationCommands } from './completion-association.ts'
import { tripInputSchema } from '@deepseek-ai/dsh-true-north-travel/schema'
import type {} from '@deepseek-ai/dsh-true-north-travel'
import { actionDispatchKey, purchasePostingKey } from '@deepseek-ai/dsh-true-north-travel/keys'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type * as T from '@deepseek-ai/dsh-true-north-travel/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { TravelWorkflowRelay } from './relay.ts'
import { actionToTodo, purchaseToExpense, todoToActionCompletion } from './templates.ts'
export const name = 'true-north-travel-workflow'
export const inject = ['trueNorthTravel', 'trueNorthWorkflow']
/** Deployment-owned retry pacing for durable travel fact delivery. */
export interface Config {
  /** Delay between failed delivery attempts in milliseconds. */
  retryDelayMs: number
  /** Timezone used to resolve local payment times for offset-bearing ledger inputs. */
  timeZone: string
}
export const Config: schema<Config> = schema.object({
  retryDelayMs: schema.number().min(1).step(1).default(1000),
  timeZone: schema.string().default('Asia/Shanghai'),
})
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Delivery is paused; original facts remain pending for retry. */
    'travel/workflow-delivery': Record<string, never>
    /** Invalid payment timezone prevents ledger conversion and plugin admission. */
    'travel/workflow-config': Record<string, never>
  }
}
const contribution = (name: string): W.WorkflowContributionId => brandString<W.WorkflowContributionId>(`travel.${name}`)
const title = (name: string): string => `trueNorthTravel.${name}`
const resourceInput = z.object({ uri: z.string().min(1), expectedRevision: z.string().regex(/^[1-9]\d*$/u) }).strict()
const linkInput = resourceInput.extend({ externalUri: z.string().min(1), externalRevision: z.string().optional() }).strict()
const completeInput = resourceInput.extend({
  externalUri: z.string().min(1),
  completedAt: z.iso.datetime({
    offset: true,
  }).optional(),
}).strict()
const resourceSchema: W.JsonSchemaObject = {
  type: 'object',
  properties: {
    uri: {
      type: 'string',
      title: title('resource'),
    },
    expectedRevision: {
      type: 'string',
      pattern: '^[1-9][0-9]*$',
      title: title('revision'),
    },
  },
  required: [
    'uri',
    'expectedRevision',
  ],
  additionalProperties: false,
}
const tripSchema = JSON.parse(JSON.stringify(z.toJSONSchema(tripInputSchema, { target: 'draft-7' }))) as W.JsonSchemaObject
const outputSchema: W.JsonSchemaObject = {
  type: 'object',
  properties: {
    expectedRevision: { type: 'string', pattern: '^[1-9][0-9]*$', title: title('revision') },
    effectApplied: { type: 'boolean', title: title('effectApplied') },
    completionDefinitionId: { type: 'string', title: title('completionWorkflow') },
    completionVersion: { type: 'integer', minimum: 1, title: title('revision') },
    id: {
      type: 'string',
      title: title('resource'),
    },
    tripId: {
      type: 'string',
      title: title('trip'),
    },
    title: {
      type: 'string',
      title: title('title'),
    },
    externalUri: {
      type: 'string',
      title: title('externalUri'),
    },
    resourceUri: {
      type: 'string',
      title: title('resource'),
    },
    amount: {
      type: 'number',
      title: title('amount'),
    },
    currency: {
      type: 'string',
      title: title('currency'),
    },
    occurredAt: {
      type: 'string',
      title: title('date'),
    },
    description: {
      type: 'string',
      title: title('description'),
    },
    dueDate: {
      type: 'string',
      title: title('date'),
    },
    dueTime: {
      type: 'string',
      title: title('time'),
    },
    actionId: {
      type: 'string',
      title: title('action'),
    },
  },
  additionalProperties: false,
}
function target(uri: string): {
  collection: 'trips' | 'legs' | 'activities' | 'purchases' | 'actions'
  id: T.TravelId
} | null {
  const match = /^tn:\/\/travel\/(trips|legs|activities|purchases|actions)\/([^/?#]+)$/u.exec(uri)
  if (!match?.[1] || !match[2])
    return null
  const collection = match[1]
  if (collection !== 'trips'
        && collection !== 'legs'
        && collection !== 'activities'
        && collection !== 'purchases'
        && collection !== 'actions')
    return null
  return { collection, id: brandString<T.TravelId>(match[2]) }
}
function decision(result: T.TravelCommandResult): W.WorkflowCommandResult {
  switch (result.status) {
    case 'applied': return {
      status: 'applied',
      ...(result.output.effectApplied === false ? {} : { resource: {
        uri: result.resource.uri, revision: String(result.resource.revision),
      } }),
      output: result.output,
    }
    case 'noop': return {
      status: 'noop',
      reason: 'idempotentReplay',
      ...(result.output.effectApplied === false ? {} : { resource: {
        uri: result.resource.uri, revision: String(result.resource.revision),
      } }),
      output: result.output,
    }
    case 'conflict': return {
      status: 'conflict',
      resource: {
        uri: result.resource.uri,
        revision: String(result.actualRevision),
      },
      expectedRevision: String(result.expectedRevision),
      actualRevision: String(result.actualRevision),
      reason: title('conflict'),
    }
    case 'notFound': return result
    case 'rejected': return {
      status: 'rejected',
      code: result.code === 'idempotencyCollision'
        ? 'idempotencyCollision'
        : 'validation',
      reason: result.reason,
    }
    default: return assertNever(result)
  }
}
type TravelResource = T.TravelTripDetail | T.TravelLeg | T.TravelActivity | T.TravelPurchase | T.TravelAction
function recordsOf(trips: T.TravelTripDetail[], collection: 'trips' | 'legs' | 'activities' | 'purchases' | 'actions'): TravelResource[] {
  switch (collection) {
    case 'trips': return trips
    case 'legs': return trips.flatMap(trip => trip.legs)
    case 'activities': return trips.flatMap(trip => trip.activities)
    case 'purchases': return trips.flatMap(trip => trip.purchases)
    case 'actions': return trips.flatMap(trip => trip.actions)
    default: return assertNever(collection)
  }
}
function invalid(): W.WorkflowCommandResult { return { status: 'rejected', code: 'validation', reason: title('invalid') } }
/**
 * Register reversible travel actions and immutable event delivery through native Workflow.
 * @param ctx - Owner of authoritative travel data and graph execution.
 * @param config - Explicit retry pacing; pending facts survive consumer removal.
 */
export function apply(ctx: Context, config: Config): void {
  const zone = canonicalizeTimeZone(config.timeZone)
  if (zone.kind === 'rejected') throw new RemoteError('travel/workflow-config', 'Choose a supported payment timezone', {})
  const readCurrent: W.WorkflowCommandHandler['readCurrent'] = async (uri) => {
    const parsed = target(uri)
    if (!parsed)
      return null
    const trips = (await ctx.trueNorthTravel.snapshot()).trips
    const row = recordsOf(trips, parsed.collection).find(row => row.id === parsed.id)
    return row ? { resource: { uri, revision: String(row.revision) }, output: JSON.parse(JSON.stringify(row)) as JsonValue } : null
  }

  const
    resourceCommand = (kind: 'deleteTrip' | 'requestActionDispatch' | 'requestPurchasePosting' | 'clearExternalLink' | 'restoreAction'): W.WorkflowCommandContribution & W.WorkflowCommandHandler => ({
      nameKey: title(kind),
      inputSchema: resourceSchema,
      outputSchema,
      readCurrent,
      async execute(input, context) {
        context.signal.throwIfAborted()
        const parsed = resourceInput.safeParse(input)
        if (!parsed.success)
          return invalid()
        const resource = target(parsed.data.uri), expectedRevision = Number(parsed.data.expectedRevision)
        if (!resource || !Number.isSafeInteger(expectedRevision))
          return invalid()
        const id = resource.id, commandId = brandString<T.TravelCommandId>(context.idempotencyKey)
        switch (kind) {
          case 'deleteTrip': return resource.collection === 'trips'
            ? decision(await ctx.trueNorthTravel.execute({
              kind,
              id,
              expectedRevision,
            }, commandId))
            : invalid()
          case 'requestActionDispatch':
          case 'restoreAction': return resource.collection === 'actions'
            ? decision(await ctx.trueNorthTravel.execute({
              kind,
              id,
              expectedRevision,
            }, commandId))
            : invalid()
          case 'requestPurchasePosting': return resource.collection === 'purchases'
            ? decision(await ctx.trueNorthTravel.execute({
              kind,
              id,
              expectedRevision,
            }, commandId))
            : invalid()
          case 'clearExternalLink': return resource.collection === 'actions'
                    || resource.collection === 'purchases'
            ? decision(await ctx.trueNorthTravel.execute({
              kind,
              target: resource.collection,
              id,
              expectedRevision,
            }, commandId))
            : invalid()
          default: return assertNever(kind)
        }
      },
    })
  const requestReader = (collection: 'actions' | 'purchases'): W.WorkflowCommandContribution & W.WorkflowCommandHandler => ({
    nameKey: title(collection === 'actions' ? 'readDispatchRequest' : 'readPostingRequest'),
    inputSchema: resourceSchema, outputSchema: { ...outputSchema, required: collection === 'actions'
      ? ['resourceUri', 'expectedRevision', 'title', 'description', 'dueDate', 'dueTime', 'completionDefinitionId', 'completionVersion']
      : ['resourceUri', 'expectedRevision', 'title', 'amount', 'currency', 'occurredAt'] }, readOnly: true, readCurrent,
    async execute(input, context) {
      context.signal.throwIfAborted()
      const parsed = resourceInput.safeParse(input)
      if (!parsed.success) return invalid()
      const resource = target(parsed.data.uri)
      if (!resource || resource.collection !== collection) return invalid()
      const trips = (await ctx.trueNorthTravel.snapshot()).trips
      context.signal.throwIfAborted()
      const row = collection === 'actions'
        ? trips.flatMap(trip => trip.actions).find(row => row.id === resource.id)
        : trips.flatMap(trip => trip.purchases).find(row => row.id === resource.id)
      if (!row) return { status: 'notFound', uri: parsed.data.uri }
      if (String(row.revision) !== parsed.data.expectedRevision) return {
        status: 'conflict', reason: title('conflict'), expectedRevision: parsed.data.expectedRevision,
        actualRevision: String(row.revision), resource: { uri: parsed.data.uri, revision: String(row.revision) },
      }
      const snapshot = 'dispatchSnapshot' in row ? row.dispatchSnapshot : 'postingSnapshot' in row ? row.postingSnapshot : undefined
      const requested = 'syncState' in row
        ? row.dispatchKey === actionDispatchKey(row.id, row.revision)
        : row.postingKey === purchasePostingKey(row.id, row.revision)
      if (!snapshot || !requested || row.externalUri) return { status: 'rejected', code: 'precondition', reason: title('invalid') }
      let resolved: W.WorkflowFields
      if ('dueDate' in snapshot) {
        const completion = (await ctx.trueNorthWorkflow.snapshot()).definitions.find(definition =>
          definition.sourceTemplateKey === 'travel.todoToActionCompletion' && definition.currentVersion !== null)
        context.signal.throwIfAborted()
        if (!completion?.currentVersion) return { status: 'rejected', code: 'precondition', reason: title('completionWorkflowMissing') }
        resolved = { ...snapshot, description: snapshot.description ?? '',
          completionDefinitionId: completion.id, completionVersion: completion.currentVersion }
      } else {
        const occurredAt = postingInstant(snapshot.occurredAt, zone.timeZone)
        if (!occurredAt) return { status: 'rejected', code: 'validation', reason: title('date') }
        resolved = { ...snapshot, occurredAt }
      }
      return { status: 'noop', reason: 'alreadyApplied', output: {
        ...resolved, expectedRevision: String(row.revision),
      } }
    },
  })
  const findActionForTodo: W.WorkflowCommandContribution & W.WorkflowCommandHandler = {
    nameKey: title('findActionForTodo'), readOnly: true,
    inputSchema: { type: 'object', properties: { todoId: { type: 'string', minLength: 1, title: title('externalUri') } },
      required: ['todoId'], additionalProperties: false },
    outputSchema: { ...outputSchema, required: ['resourceUri', 'expectedRevision', 'externalUri'] },
    async execute(input, context) {
      const parsed = z.object({ todoId: z.string().min(1) }).strict().safeParse(input)
      if (!parsed.success) return invalid()
      context.signal.throwIfAborted()
      const externalUri = `tn://growth/todos/${encodeURIComponent(parsed.data.todoId)}`
      const rows = (await ctx.trueNorthTravel.snapshot()).trips.flatMap(trip => trip.actions)
        .filter(row => row.externalUri === externalUri)
      context.signal.throwIfAborted()
      if (!rows.length) return { status: 'notFound', uri: externalUri }
      const row = rows[0]
      if (!row || rows.length !== 1) return { status: 'rejected', code: 'precondition', reason: title('ambiguousLink') }
      return { status: 'noop', reason: 'alreadyApplied', output: {
        resourceUri: `tn://travel/actions/${encodeURIComponent(row.id)}`, expectedRevision: String(row.revision), externalUri,
      } }
    },
  }
  const resources: NonNullable<W.WorkflowProvider['resources']> = {}
  for (const [kind, collection] of [
    [
      'trip',
      'trips',
    ],
    [
      'leg',
      'legs',
    ],
    [
      'activity',
      'activities',
    ],
    [
      'purchase',
      'purchases',
    ],
    [
      'action',
      'actions',
    ],
  ] as const) {
    const records = async (): Promise<W.WorkflowResourceRecord[]> => {
      const trips = (await ctx.trueNorthTravel.snapshot()).trips
      return trips.flatMap((trip) => {
        const rows = recordsOf([trip], collection)
        return rows.map(row => ({
          id: brandString<W.WorkflowOwnerResourceId>(row.id),
          title: 'title' in row
            ? row.title
            : `${row.origin} → ${row.destination}`,
          detail: String(row.revision),
        }))
      })
    }
    resources[kind] = {
      nameKey: title(kind),
      async search(query, signal) {
        signal.throwIfAborted()
        const rows = (await records()).filter(row => row.title.toLowerCase().includes(query.text.toLowerCase()))
        signal.throwIfAborted()
        const items = rows.slice(query.offset, query.offset + query.limit)
        return {
          items,
          nextOffset: query.offset + items.length < rows.length
            ? query.offset + items.length
            : null,
        }
      },
      async resolve(id, signal) {
        signal.throwIfAborted()
        const row = (await records()).find(row => row.id === id)
        signal.throwIfAborted()
        return row
                    ?? null
      },
    }
  }
  const events: NonNullable<W.WorkflowProvider['events']> = {}
  for (const kind of [
    'tripCreated',
    'tripUpdated',
    'tripDeleted',
    'actionDispatchRequested',
    'purchasePostingRequested',
    'actionCompleted',
    'actionRestored',
    'externalLinkRecorded',
    'externalLinkCleared',
  ] as const)
    events[kind] = {
      nameKey: title(kind),
      payloadSchema: { ...outputSchema, required: ['resourceUri', 'expectedRevision',
        ...kind === 'actionDispatchRequested' ? ['title', 'description', 'dueDate', 'dueTime']
          : kind === 'purchasePostingRequested' ? ['title', 'amount', 'currency', 'occurredAt'] : []] },
    }
  ctx.effect(() => ctx.trueNorthWorkflow.registerProvider({ namespace: 'travel', resources, events,
    templates: { actionToTodo, purchaseToExpense, todoToActionCompletion },
    commands: {
      ...completionAssociationCommands({
        snapshot: () => ctx.trueNorthWorkflow.snapshot(),
        commandOrigin: key => ctx.trueNorthWorkflow.commandOrigin(key),
        associateOwned: (input, context) => ctx.trueNorthWorkflow.associateOwned(input, context),
        reverseAssociationOwned: (key, context) => ctx.trueNorthWorkflow.reverseAssociationOwned(key, context),
      }),
      readDispatchRequest: requestReader('actions'),
      readPostingRequest: requestReader('purchases'),
      findActionForTodo,
      createTrip: {
        nameKey: title('createTrip'),
        inputSchema: tripSchema,
        outputSchema,
        compensate: contribution('deleteTrip'),
        readCurrent,
        async execute(input, context) {
          context.signal.throwIfAborted()
          const parsed = tripInputSchema.safeParse(input)
          return parsed.success
            ? decision(await ctx.trueNorthTravel.execute({
              kind: 'createTrip',
              input: parsed.data,
            }, brandString<T.TravelCommandId>(context.idempotencyKey)))
            : invalid()
        },
      },
      deleteTrip: resourceCommand('deleteTrip'),
      requestActionDispatch: resourceCommand('requestActionDispatch'),
      requestPurchasePosting: resourceCommand('requestPurchasePosting'),
      recordExternalLink: {
        nameKey: title('recordExternalLink'),
        inputSchema: {
          ...resourceSchema,
          properties: {
            ...resourceSchema.properties as W.JsonSchemaObject,
            externalUri: {
              type: 'string',
              title: title('externalUri'),
            },
            externalRevision: {
              type: 'string',
              title: title('revision'),
            },
          },
          required: [
            'uri',
            'expectedRevision',
            'externalUri',
          ],
        },
        outputSchema,
        compensate: contribution('clearExternalLink'),
        readCurrent,
        async execute(input, context) {
          context.signal.throwIfAborted()
          const parsed = linkInput.safeParse(input)
          if (!parsed.success)
            return invalid()
          const resource = target(parsed.data.uri), revision = Number(parsed.data.expectedRevision)
          if (!resource
                        || resource.collection !== 'actions'
                            && resource.collection !== 'purchases'
                        || !Number.isSafeInteger(revision))
            return invalid()
          return decision(await ctx.trueNorthTravel.execute({
            kind: 'recordExternalLink',
            target: resource.collection,
            id: resource.id,
            expectedRevision: revision,
            externalUri: parsed.data.externalUri,
            ...(parsed.data.externalRevision
              ? {
                externalRevision: parsed.data.externalRevision,
              }
              : {}),
          }, brandString<T.TravelCommandId>(context.idempotencyKey)))
        },
      },
      clearExternalLink: resourceCommand('clearExternalLink'),
      completeActionFromExternal: {
        nameKey: title('completeActionFromExternal'),
        inputSchema: {
          ...resourceSchema,
          properties: {
            ...resourceSchema.properties as W.JsonSchemaObject,
            externalUri: {
              type: 'string',
              title: title('externalUri'),
            },
            completedAt: {
              type: 'string',
              title: title('date'),
            },
          },
          required: [
            'uri',
            'expectedRevision',
            'externalUri',
          ],
        },
        outputSchema,
        compensate: contribution('restoreActionFromExternal'),
        readCurrent,
        async execute(input, context) {
          context.signal.throwIfAborted()
          const parsed = completeInput.safeParse(input)
          if (!parsed.success)
            return invalid()
          const resource = target(parsed.data.uri), revision = Number(parsed.data.expectedRevision)
          if (!resource
                        || resource.collection !== 'actions'
                        || !Number.isSafeInteger(revision))
            return invalid()
          return decision(await ctx.trueNorthTravel.execute({
            kind: 'completeActionFromExternal',
            id: resource.id,
            expectedRevision: revision,
            externalUri: parsed.data.externalUri,
            completedAt: parsed.data.completedAt
                            ?? context.occurredAt,
          }, brandString<T.TravelCommandId>(context.idempotencyKey)))
        },
      },
      restoreActionFromExternal: {
        ...resourceCommand('restoreAction'), nameKey: title('restoreActionFromExternal'),
      },
    },
    workspaces: { suggestTrip: { nameKey: title('createTrip'), producesCommand: contribution('createTrip'), inputSchema: tripSchema } },
  }), 'travel: workflow capabilities')
  ctx.effect(() => {
    const relay = new TravelWorkflowRelay({
      pending: () => ctx.trueNorthTravel.pendingEvents(),
      acknowledge: id => ctx.trueNorthTravel.acknowledgeEvent(id),
      origin: key => ctx.trueNorthWorkflow.commandOrigin(key),
      emit: event => emitTravelWorkflowEvent(ctx.trueNorthWorkflow, event),
      report: (error) => {

        ctx.logger.error(new RemoteError('travel/workflow-delivery', 'Travel delivery is paused; pending facts are retained and will be retried', {}, {
          cause: error,
        }))
      },
    }, config.retryDelayMs)
    const unobserve = ctx.trueNorthTravel.observeChanges(() => { relay.notify() })
    relay.start()
    return async () => { unobserve(); await relay.close() }
  }, 'travel: durable workflow delivery')
}
