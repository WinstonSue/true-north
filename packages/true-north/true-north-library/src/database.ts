/** Versioned fresh SQLite schema and strict JSON decoding for library records. */
import { z } from 'zod'
import type { EntityManager } from 'typeorm'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {
  LibraryDomainEvent,
  LibraryFolder,
  LibraryFolderId,
  LibraryItem,
  LibraryItemId,
  LibraryReceipt,
  LibraryEventId,
  LibraryCommandId,
} from './types.ts'

/** Only the fresh generation is supported; prior product databases remain untouched. */
export const LIBRARY_SCHEMA_VERSION = 2
/** Metadata, command receipts and event facts commit inside one SQLite transaction. */
export const LIBRARY_SCHEMA_SQL = [
  'CREATE TABLE IF NOT EXISTS library_item (id TEXT PRIMARY KEY, kind TEXT NOT NULL, revision INTEGER NOT NULL, folder_id TEXT, url TEXT, body_json TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0)',
  'CREATE INDEX IF NOT EXISTS library_item_url ON library_item(url, deleted)',
  'CREATE INDEX IF NOT EXISTS library_item_folder ON library_item(folder_id, deleted)',
  'CREATE TABLE IF NOT EXISTS library_folder (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, body_json TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0)',
  'CREATE TABLE IF NOT EXISTS library_receipt (command_id TEXT PRIMARY KEY, command_hash TEXT NOT NULL, body_json TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS library_event (id TEXT PRIMARY KEY, body_json TEXT NOT NULL, delivered INTEGER NOT NULL DEFAULT 0)',
] as const

const itemId = z.string().transform(value => brandString<LibraryItemId>(value))
const folderId = z.string().transform(value => brandString<LibraryFolderId>(value))
const metadata = { revision: z.number().int().positive(), createdAt: z.string(), updatedAt: z.string() }
/** Verified MP4 metadata stored alongside the item. */
export const videoMetadataSchema = z.object({
  byteLength: z.number().int().positive(),
  durationMs: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/u),
}).strict()
/** Complete persisted metadata; malformed durable values fail their read. */
export const itemSchema: z.ZodType<LibraryItem> = z
  .object({
    ...metadata,
    id: itemId,
    kind: z.enum(['bookmark', 'document', 'video']),
    title: z.string(),
    url: z.string().nullable(),
    excerpt: z.string(),
    tags: z.array(z.string()),
    folderId: folderId.nullable(),
    savedAt: z.string(),
    markdownPath: z.string().nullable(),
    articleDir: z.string().nullable(),
    fileStatus: z.enum(['ok', 'missing', 'unreadable', 'pending']),
    author: z.string().nullable(),
    publishedTime: z.string().nullable(),
    video: videoMetadataSchema.optional(),
  })
  .strict()
  .refine(item => item.kind === 'video'
    ? item.video !== undefined && item.markdownPath === null && item.articleDir === null
    : item.video === undefined)
  .transform(({ video, ...item }) => ({ ...item, ...(video === undefined ? {} : { video }) }))
/** Complete persisted folder with its optimistic revision. */
export const folderSchema: z.ZodType<LibraryFolder> = z
  .object({ ...metadata, id: folderId, name: z.string(), parentId: folderId.nullable() })
  .strict()
/** Successful retry result; failure decisions never acquire a receipt. */
export const receiptSchema: z.ZodType<LibraryReceipt> = z
  .object({
    status: z.enum(['applied', 'noop']),
    resource: z.object({ uri: z.string(), revision: z.number().int().positive() }).strict(),
    output: z
      .object({
        id: z
          .string()
          .transform(value => brandString<LibraryItemId | LibraryFolderId>(value))
          .optional(),
        affected: z.number().int().nonnegative().optional(),
      })
      .strict()
      .transform(({ id, affected }) => ({
        ...(id === undefined ? {} : { id }),
        ...(affected === undefined ? {} : { affected }),
      })),
  })
  .strict()
/** Complete immutable event delivered by the owning Workflow adapter. */
export const eventSchema: z.ZodType<LibraryDomainEvent> = z
  .object({
    id: z.string().transform(value => brandString<LibraryEventId>(value)),
    commandId: z.string().transform(value => brandString<LibraryCommandId>(value)),
    localId: z.enum(['bookmarkCreated', 'bookmarkUpdated', 'bookmarkDeleted', 'documentSaved']),
    occurredAt: z.string(),
    payload: z.object({ entityId: itemId, title: z.string() }).strict(),
    source: z.object({ uri: z.string(), revision: z.number().int().positive() }).strict(),
  })
  .strict()

/**
 * Decode JSON values selected from an owning metadata table.
 * @param manager - Transaction or database manager used by this operation.
 * @param table - Closed set of metadata owners.
 * @param schema - Complete DTO parser for the selected table.
 * @returns detached records, excluding soft-deleted rows.
 */
export async function readRecords<T>(
  manager: EntityManager,
  table: 'library_item' | 'library_folder',
  schema: z.ZodType<T>,
): Promise<T[]> {
  const values: unknown = await manager.query(`SELECT body_json FROM ${table} WHERE deleted = 0`)
  return z
    .array(z.object({ body_json: z.string() }))
    .parse(values)
    .map(row => schema.parse(JSON.parse(row.body_json)))
}
