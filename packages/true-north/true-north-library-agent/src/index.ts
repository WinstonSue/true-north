/** Bounded library metadata reads and bookmark suggestions requiring human confirmation. */
import type { Context } from '@deepseek-ai/cordis'
import schema from '@deepseek-ai/schemastery'
import { brandString } from '@deepseek-ai/dsh-brand'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import { boundedPage } from '@deepseek-ai/dsh-tools/pipeline'
import { assertNever, type JsonValue } from '@deepseek-ai/dsh-util-values'
import type {} from '@deepseek-ai/dsh-true-north-library'
import type {} from '@deepseek-ai/dsh-true-north-business'
import type { LibraryCommandId, LibraryCommandResult, LibraryFolderId } from '@deepseek-ai/dsh-true-north-library/types'
import type { BusinessCommandResult, BusinessKindId } from '@deepseek-ai/dsh-true-north-business/types'
import { bookmarkInput } from './schemas.ts'

export const name = 'true-north-library-agent'
export const inject = ['tools', 'trueNorthLibrary', 'trueNorthBusiness']

/** Deployment-owned record and complete JSON response limits. */
export interface Config {
  /** Maximum metadata records considered by one read. */
  maxResults: number
  /** Complete UTF-8 response budget, including pagination and omitted identities. */
  maxOutputBytes: number
}
/** Validated model-facing metadata limits. */
export const Config: schema<Config> = schema.object({
  maxResults: schema.number().min(1).max(1000).step(1).default(50),
  maxOutputBytes: schema.number().min(1024).step(1).default(16384),
})
function outcome(value: LibraryCommandResult): BusinessCommandResult {
  switch (value.status) {
    case 'applied':
    case 'noop':
      return {
        status: value.status,
        resource: { uri: value.resource.uri, revision: String(value.resource.revision) },
        output: { ...value.output },
      }
    case 'conflict':
      return {
        status: 'conflict',
        expectedRevision: String(value.expectedRevision),
        actualRevision: String(value.actualRevision),
      }
    case 'notFound':
      return { status: 'notFound' }
    case 'rejected':
      return { status: 'rejected', code: value.code }
    default:
      return assertNever(value)
  }
}

/**
 * Register committed metadata reads and proposal-only bookmark authoring.
 * @param ctx - Lifecycle owner of tools and their shared Business confirmation kind.
 * @param config - Validated result count and complete-output byte limits.
 */
export function apply(ctx: Context, config: Config): void {
  const kind = brandString<BusinessKindId>('library.create-bookmark')
  ctx.effect(
    () =>
      ctx.trueNorthBusiness.registerKind({
        id: kind,
        schema: bookmarkInput,
        async execute(input, id) {
          return outcome(
            await ctx.trueNorthLibrary.execute(
              {
                kind: 'createBookmark',
                input: {
                  title: input.title,
                  url: input.url,
                  excerpt: input.note ?? '',
                  tags: input.tags ?? [],
                  ...(input.folderId ? { folderId: brandString<LibraryFolderId>(input.folderId) } : {}),
                },
              },
              brandString<LibraryCommandId>(id),
            ),
          )
        },
      }),
    'library: bookmark confirmation kind',
  )
  ctx.tools.register(
    defineTool({
      name: 'read_library',
      description:
        'Read saved bookmarks, document metadata or folders. Search titles, URLs, excerpts and tags; use nextOffset to continue. Full document bodies and oversized records remain available in Library.',
      parameters: {
        collection: { type: 'string', enum: ['items', 'bookmarks', 'documents', 'folders'], required: true },
        query: { type: 'string', description: 'Case-insensitive metadata search; omitted means all records.' },
        folderId: {
          type: 'string',
          description: 'Existing folder id; includes its descendants. Omit to include every folder.',
        },
        offset: { type: 'integer', description: 'Nonnegative result offset; defaults to zero.' },
        limit: {
          type: 'integer',
          description: `Maximum records, from 1 to ${config.maxResults}; defaults to ${config.maxResults}.`,
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            collection: { type: 'string', required: true },
            total: { type: 'integer', required: true },
            offset: { type: 'integer', required: true },
            nextOffset: { oneOf: [{ type: 'integer' }, { type: 'null' }], required: true },
            records: { type: 'array', items: { type: 'json' }, required: true },
            omittedIds: { type: 'array', items: { type: 'string' }, required: true },
          },
        },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
      },
      async execute(args) {
        const offset = args.offset ?? 0,
          limit = args.limit ?? config.maxResults
        if (
          !Number.isSafeInteger(offset) ||
          offset < 0 ||
          !Number.isSafeInteger(limit) ||
          limit < 1 ||
          limit > config.maxResults
        )
          throw new ToolArgsError([
            `offset must be a nonnegative safe integer and limit must be from 1 to ${config.maxResults}.`,
          ])
        const snapshot = await ctx.trueNorthLibrary.snapshot({
          ...(args.query === undefined ? {} : { keyword: args.query }),
          ...(args.collection === 'bookmarks'
            ? { kind: 'bookmark' as const }
            : args.collection === 'documents'
              ? { kind: 'document' as const }
              : {}),
          ...(args.folderId ? { folderId: brandString<LibraryFolderId>(args.folderId) } : {}),
        })
        const needle = args.query?.trim().toLocaleLowerCase()
        const records: { id: string; value: JsonValue }[] =
          args.collection === 'folders'
            ? snapshot.folders
              .filter(
                folder => !needle || folder.name.toLocaleLowerCase().includes(needle) || folder.id.includes(needle),
              )
              .map(folder => ({
                id: folder.id,
                value: { id: folder.id, name: folder.name, parentId: folder.parentId, revision: folder.revision },
              }))
            : snapshot.items.filter(item => item.kind !== 'video').map(item => ({
              id: item.id,
              value: {
                id: item.id,
                kind: item.kind,
                title: item.title,
                url: item.url,
                excerpt: item.excerpt,
                tags: item.tags,
                folderId: item.folderId,
                revision: item.revision,
                savedAt: item.savedAt,
                fileStatus: item.fileStatus,
                author: item.author,
                publishedTime: item.publishedTime,
              },
            }))
        return boundedPage(records, args.collection, offset, limit, config.maxOutputBytes, 'library')
      },
      presentCall: args => ({
        card: 'generic',
        title: 'Read library',
        kind: 'read',
        rawInput: args.query ?? args.collection,
      }),
      presentResult: () => ({ card: 'generic', title: 'Library records' }),
      isConcurrencySafe: () => true,
    }),
  )
  ctx.tools.register(
    defineTool({
      name: 'suggest_bookmark',
      description:
        'Propose saving a URL for the user to review and confirm. The suggestion leaves Library unchanged until confirmation.',
      parameters: {
        title: { type: 'string', required: true, description: 'Bookmark title, at most 255 characters.' },
        url: { type: 'string', required: true, description: 'HTTP or HTTPS URL to save.' },
        note: { type: 'string', description: 'Optional explanation or excerpt.' },
        tags: { type: 'array', items: { type: 'string' } },
        folderId: { type: 'string', description: 'Existing Library folder id; omit to save at the root.' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            suggestionId: { type: 'string', required: true },
            state: { type: 'string', const: 'awaiting_confirmation', required: true },
          },
        },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
      },
      async execute(args, execution) {
        const parsed = bookmarkInput.safeParse(args)
        if (!parsed.success) throw new ToolArgsError([parsed.error.message])
        const input = parsed.data
        const fields = {
          title: input.title,
          url: input.url,
          ...(input.note === undefined ? {} : { note: input.note }),
          ...(input.tags === undefined ? {} : { tags: input.tags }),
          ...(input.folderId === undefined ? {} : { folderId: input.folderId }),
        }
        const proposal = await ctx.trueNorthBusiness.propose(kind, input.title, fields, execution)
        return { suggestionId: proposal.id, state: 'awaiting_confirmation' as const }
      },
      presentCall: args => ({ card: 'generic', title: 'Suggest bookmark', kind: 'other', rawInput: args.title }),
      presentResult: () => ({ card: 'generic', title: 'Bookmark suggestion ready for review' }),
    }),
  )
}
