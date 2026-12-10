/** Library actions, reviewed inverse commands and source-owned durable event delivery. */
import type { Context } from '@deepseek-ai/cordis'
import schema from '@deepseek-ai/schemastery'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-true-north-library'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type {
  LibraryCommandId,
  LibraryCommandResult,
  LibraryItem,
  LibraryItemId,
} from '@deepseek-ai/dsh-true-north-library/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { LibraryWorkflowRelay, type RelayConfig } from './relay.ts'

export const name = 'true-north-library-workflow'
export const inject = ['trueNorthLibrary', 'trueNorthWorkflow']
/** Delivery consumer limits; Library retains committed facts until acceptance. */
export interface Config extends RelayConfig {}
/** Validated event batching and failure retry pacing. */
export const Config: schema<Config> = schema.object({
  eventBatchSize: schema.number().min(1).step(1).default(100),
  retryDelayMs: schema.number().min(1).step(1).default(1000),
})

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Pending facts remain stored while durable Workflow delivery fails. */
    'library/workflow-delivery': Record<string, never>
  }
}
const title = (key: string) => `trueNorthLibrary.${key}`
const contribution = (id: string) => brandString<W.WorkflowContributionId>(`library.${id}`)
const createInput = z
  .object({
    title: z.string().trim().min(1).max(255),
    url: z.string().trim().min(1).max(2048),
    note: z.string().optional(),
    tags: z.array(z.string()).optional(),
  })
  .strict()
const inverseInput = z.object({ uri: z.string(), expectedRevision: z.string().regex(/^[1-9]\d*$/u) }).strict()
const inputSchema: W.JsonSchemaObject = {
  type: 'object',
  properties: {
    title: { type: 'string', minLength: 1, maxLength: 255, title: title('titleLabel') },
    url: { type: 'string', minLength: 1, maxLength: 2048, title: title('url') },
    note: { type: 'string', title: title('excerpt') },
    tags: { type: 'array', items: { type: 'string' }, title: title('tags') },
  },
  required: ['title', 'url'],
  additionalProperties: false,
}
const inverseSchema: W.JsonSchemaObject = {
  type: 'object',
  properties: {
    uri: { type: 'string', minLength: 1, title: title('resource') },
    expectedRevision: { type: 'string', pattern: '^[1-9][0-9]*$', title: title('revision') },
  },
  required: ['uri', 'expectedRevision'],
  additionalProperties: false,
}
function bookmarkId(uri: string): LibraryItemId | null {
  const match = /^tn:\/\/library\/bookmarks\/([^/?#]+)$/u.exec(uri)
  return match?.[1] ? brandString<LibraryItemId>(match[1]) : null
}
function outcome(value: LibraryCommandResult, uri?: string): W.WorkflowCommandResult {
  switch (value.status) {
    case 'applied':
    case 'noop':
      return {
        ...(value.status === 'applied'
          ? { status: 'applied' as const }
          : { status: 'noop' as const, reason: 'idempotentReplay' }),
        resource: { uri: value.resource.uri, revision: String(value.resource.revision) },
        output: { ...value.output },
      }
    case 'conflict':
      return {
        status: 'conflict',
        reason: title('conflict'),
        expectedRevision: String(value.expectedRevision),
        actualRevision: String(value.actualRevision),
        ...(uri ? { resource: { uri, revision: String(value.actualRevision) } } : {}),
      }
    case 'notFound':
      return { status: 'notFound', ...(uri ? { uri } : {}) }
    case 'rejected':
      return {
        status: 'rejected',
        code: value.code === 'idempotencyCollision' ? 'idempotencyCollision' : 'validation',
        reason: title(value.code),
      }
    default:
      return assertNever(value)
  }
}
function resource(item: LibraryItem): W.WorkflowResourceRecord {
  return {
    id: brandString<W.WorkflowOwnerResourceId>(item.id),
    title: item.title,
    ...(item.url ? { detail: item.url } : {}),
  }
}

/**
 * Register source-owned Library capabilities and their durable event delivery.
 * @param ctx - Lifecycle owner of the provider, delivery observation and worker.
 * @param config - Validated bounded delivery and retry settings.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.effect(
    () =>
      ctx.trueNorthWorkflow.registerProvider({
        namespace: 'library',
        resources: {
          library: {
            nameKey: title('title'),
            search(query, signal) {
              signal.throwIfAborted()
              return Promise.resolve({
                items:
                  query.offset === 0
                    ? [{ id: brandString<W.WorkflowOwnerResourceId>('personal'), title: '', titleKey: title('title') }]
                    : [],
                nextOffset: null,
              })
            },
            resolve(id, signal) {
              signal.throwIfAborted()
              return Promise.resolve(id === 'personal' ? { id, title: '', titleKey: title('title') } : null)
            },
          },
          bookmark: {
            nameKey: title('bookmarks'),
            async search(query, signal) {
              signal.throwIfAborted()
              const page = await ctx.trueNorthLibrary.searchItems(
                { kind: 'bookmark', keyword: query.text },
                query.offset,
                query.limit,
              )
              return { items: page.items.map(resource), nextOffset: page.nextOffset }
            },
            async resolve(id, signal) {
              signal.throwIfAborted()
              const item = await ctx.trueNorthLibrary.item(brandString<LibraryItemId>(id))
              return item?.kind === 'bookmark' ? resource(item) : null
            },
          },
          document: {
            nameKey: title('documents'),
            async search(query, signal) {
              signal.throwIfAborted()
              const page = await ctx.trueNorthLibrary.searchItems(
                { kind: 'document', keyword: query.text },
                query.offset,
                query.limit,
              )
              return { items: page.items.map(resource), nextOffset: page.nextOffset }
            },
            async resolve(id, signal) {
              signal.throwIfAborted()
              const item = await ctx.trueNorthLibrary.item(brandString<LibraryItemId>(id))
              return item?.kind === 'document' ? resource(item) : null
            },
          },
        },
        events: {
          bookmarkCreated: {
            nameKey: title('bookmarkCreated'),
            payloadSchema: {
              type: 'object',
              properties: { title: { type: 'string', title: title('titleLabel') } },
              required: ['title'],
              additionalProperties: false,
            },
          },
          bookmarkUpdated: {
            nameKey: title('bookmarkUpdated'),
            payloadSchema: {
              type: 'object',
              properties: { title: { type: 'string', title: title('titleLabel') } },
              required: ['title'],
              additionalProperties: false,
            },
          },
          bookmarkDeleted: {
            nameKey: title('bookmarkDeleted'),
            payloadSchema: {
              type: 'object',
              properties: { entityId: { type: 'string', title: title('resource') } },
              required: ['entityId'],
              additionalProperties: false,
            },
          },
          documentSaved: {
            nameKey: title('documentSaved'),
            payloadSchema: {
              type: 'object',
              properties: { title: { type: 'string', title: title('titleLabel') } },
              required: ['title'],
              additionalProperties: false,
            },
          },
        },
        workspaces: {
          draftBookmark: {
            nameKey: title('bookmarkReview'),
            producesCommand: contribution('createBookmark'),
            inputSchema: { ...inputSchema, required: [] },
          },
        },
        commands: {
          createBookmark: {
            nameKey: title('createBookmark'),
            inputSchema,
            outputSchema: {
              type: 'object',
              properties: { id: { type: 'string', title: title('resource') } },
              required: ['id'],
              additionalProperties: false,
            },
            compensate: contribution('deleteBookmark'),
            async execute(input, context) {
              const parsed = createInput.safeParse(input)
              if (!parsed.success) return { status: 'rejected', code: 'validation', reason: title('invalidInput') }
              return outcome(
                await ctx.trueNorthLibrary.execute(
                  {
                    kind: 'createBookmark',
                    input: {
                      title: parsed.data.title,
                      url: parsed.data.url,
                      excerpt: parsed.data.note ?? '',
                      tags: parsed.data.tags ?? [],
                    },
                  },
                  brandString<LibraryCommandId>(context.idempotencyKey),
                ),
              )
            },
            async readCurrent(uri) {
              const id = bookmarkId(uri)
              if (!id) return null
              const item = await ctx.trueNorthLibrary.item(id)
              return item?.kind === 'bookmark'
                ? { resource: { uri, revision: String(item.revision) }, output: { id: item.id } }
                : null
            },
          },
          deleteBookmark: {
            nameKey: title('deleteBookmark'),
            inputSchema: inverseSchema,
            outputSchema: {
              type: 'object',
              properties: { id: { type: 'string', title: title('resource') } },
              additionalProperties: false,
            },
            async execute(input, context) {
              const parsed = inverseInput.safeParse(input)
              if (!parsed.success) return { status: 'rejected', code: 'validation', reason: title('revision') }
              const id = bookmarkId(parsed.data.uri),
                revision = Number(parsed.data.expectedRevision)
              if (!id || !Number.isSafeInteger(revision))
                return { status: 'rejected', code: 'validation', reason: title('resource') }
              const item = await ctx.trueNorthLibrary.item(id)
              if (item && item.kind !== 'bookmark') return { status: 'notFound', uri: parsed.data.uri }
              return outcome(
                await ctx.trueNorthLibrary.execute(
                  { kind: 'deleteItem', id, expectedRevision: revision },
                  brandString<LibraryCommandId>(context.idempotencyKey),
                ),
                parsed.data.uri,
              )
            },
          },
          readBookmark: {
            nameKey: title('readBookmark'),
            readOnly: true,
            inputSchema: {
              type: 'object',
              properties: { id: { type: 'string', minLength: 1, title: title('resource') } },
              required: ['id'],
              additionalProperties: false,
            },
            outputSchema: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                title: { type: 'string' },
                url: { type: 'string' },
                revision: { type: 'integer' },
              },
              required: ['id', 'title', 'url', 'revision'],
              additionalProperties: false,
            },
            async execute(input) {
              const parsed = z
                .object({ id: z.string().min(1) })
                .strict()
                .safeParse(input)
              if (!parsed.success) return { status: 'rejected', code: 'validation', reason: title('resource') }
              const item = await ctx.trueNorthLibrary.item(brandString<LibraryItemId>(parsed.data.id))
              return item?.kind === 'bookmark' && item.url
                ? {
                  status: 'applied',
                  resource: { uri: `tn://library/bookmarks/${item.id}`, revision: String(item.revision) },
                  output: { id: item.id, title: item.title, url: item.url, revision: item.revision },
                }
                : { status: 'notFound' }
            },
          },
        },
      }),
    'library: workflow capabilities',
  )
  ctx.effect(() => {
    const relay = new LibraryWorkflowRelay(
      {
        pending: limit => ctx.trueNorthLibrary.pendingEvents(limit),
        acknowledge: id => ctx.trueNorthLibrary.acknowledgeEvent(id),
        origin: key => ctx.trueNorthWorkflow.commandOrigin(key),
        emit: event => ctx.trueNorthWorkflow.emit(event),
        report: (error) => {
          ctx.logger.error(
            new RemoteError(
              'library/workflow-delivery',
              'Library event delivery is paused; pending facts remain stored for retry',
              {},
              { cause: error },
            ),
          )
        },
      },
      config,
    )
    const unobserve = ctx.trueNorthLibrary.observeChanges(() => {
      relay.notify()
    })
    relay.start()
    return async () => {
      unobserve()
      await relay.close()
    }
  }, 'library: durable workflow event delivery')
}
