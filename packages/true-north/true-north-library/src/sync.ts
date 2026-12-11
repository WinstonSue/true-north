/** Document catalog indexing and managed video import recovery for True North Library. */
import { createHash } from 'node:crypto'
import { mkdir, realpath } from 'node:fs/promises'
import { join, relative } from 'node:path'
import type { DataSource, EntityManager } from 'typeorm'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { catalogDocuments } from './catalog.ts'
import { folderSchema, itemSchema, readRecords } from './database.ts'
import { documentIntents } from './documents.ts'
import {
  createLibraryEvent,
  libraryAppliedResult,
  libraryItemUri,
  replayLibraryReceipt,
  writeLibraryItem,
  writeLibraryReceipt,
} from './mutations.ts'
import type * as T from './types.ts'
import { recoverableVideos, type VideoIntent } from './videos.ts'

/** Minimal error logger contract consumed by Library synchronization routines. */
export interface LibrarySyncLogger {
  error(error: unknown): void
}

/**
 * Commit one verified video capture intent and its idempotency receipt.
 * @param manager - Active SQLite transaction manager.
 * @param intent - Verified staged video import intent.
 * @returns committed Library receipt.
 */
export async function commitLibraryVideoImport(
  manager: EntityManager,
  intent: VideoIntent,
): Promise<T.LibraryReceipt> {
  const item = intent.item
  await writeLibraryItem(manager, item)
  const receipt = libraryAppliedResult(libraryItemUri(item), item.revision, { id: item.id })
  await writeLibraryReceipt(manager, intent.commandId, intent.commandHash, receipt)
  return receipt
}

/**
 * Recover any completed managed video imports missing from SQLite after a crash.
 * @param database - Initialized Library TypeORM DataSource.
 * @param documentsPath - Root directory storing managed documents and videos.
 * @param signal - Lifecycle cancellation signal.
 * @param logger - Error diagnostic sink.
 */
export async function recoverLibraryVideoImports(
  database: DataSource,
  documentsPath: string,
  signal: AbortSignal,
  logger: LibrarySyncLogger,
): Promise<void> {
  await database.transaction(async (manager) => {
    const raw: unknown = await manager.query('SELECT id FROM library_item')
    const registered = new Set(z.array(z.object({ id: z.string() })).parse(raw).map(row => row.id))
    const { intents, errors } = await recoverableVideos(documentsPath, registered, signal)
    const folders = await readRecords(manager, 'library_folder', folderSchema)
    for (const { id, error } of errors)
      logger.error(new RemoteError('library/file', `Video import recovery failed for ${id}`, {}, { cause: error }))
    for (const intent of intents) {
      if (await replayLibraryReceipt(manager, intent.commandId, intent.commandHash)) {
        logger.error(new RemoteError('library/storage', `Video import receipt conflicts with ${intent.item.id}`, {}))
        continue
      }
      const folder = folders.find(entry => entry.id === intent.item.folderId)
      await commitLibraryVideoImport(manager, { ...intent, item: { ...intent.item, folderId: folder?.id ?? null } })
    }
  })
}

/**
 * Index prepared captures and manually added Markdown files once without overwriting user metadata.
 * @param database - Initialized Library TypeORM DataSource.
 * @param documentsPath - Root directory storing managed Markdown files.
 * @param logger - Error diagnostic sink.
 * @returns synchronization summary and whether any catalog failures occurred.
 */
export async function synchronizeLibraryDocuments(
  database: DataSource,
  documentsPath: string,
  logger: LibrarySyncLogger,
): Promise<T.LibraryDocumentSyncResult> {
  let captures: Awaited<ReturnType<typeof documentIntents>>['captures'],
    catalog: Awaited<ReturnType<typeof catalogDocuments>>,
    canonicalRoot: string
  try {
    await mkdir(documentsPath, { recursive: true, mode: 0o700 })
    canonicalRoot = await realpath(documentsPath)
    const prepared = await documentIntents(documentsPath)
    captures = prepared.captures
    catalog = await catalogDocuments(documentsPath, prepared.managedPaths)
    catalog.failures.push(...prepared.failures)
  } catch (error) {
    throw new RemoteError(
      'library/file',
      'Captured document indexing failed; URL bookmarks remain available and indexing can be retried',
      {},
      { cause: error },
    )
  }
  const outcome = await database.transaction(async (manager) => {
    const raw: unknown = await manager.query('SELECT id, body_json FROM library_item')
    const allRecords = z.array(z.object({ id: z.string(), body_json: z.string() })).parse(raw)
    const existing = new Set(allRecords.map(row => row.id))
    const registeredPaths = new Set(
      allRecords.flatMap((row) => {
        const path = itemSchema.parse(JSON.parse(row.body_json)).markdownPath
        return path ? [path, join(canonicalRoot, relative(documentsPath, path))] : []
      }),
    )
    for (const found of catalog.documents) {
      if (registeredPaths.has(found.markdownPath)) continue
      const digest = createHash('sha256').update(found.markdownPath).digest('hex'),
        commandId = brandString<T.LibraryCommandId>(`catalog:${digest}`),
        item: T.LibraryItem & { kind: 'document'; markdownPath: string; articleDir: string } = {
          ...found,
          id: brandString<T.LibraryItemId>(`library-file-${digest.slice(0, 32)}`),
          kind: 'document',
          revision: 1,
          folderId: null,
          excerpt: '',
          tags: [],
          fileStatus: 'ok',
          author: null,
          publishedTime: null,
          createdAt: found.savedAt,
          updatedAt: found.savedAt,
        }
      captures.push({
        intent: {
          version: 1,
          commandId,
          commandHash: digest,
          item,
          event: createLibraryEvent('documentSaved', item, commandId),
        },
        available: true,
      })
    }
    const folders = await readRecords(manager, 'library_folder', folderSchema)
    let imported = 0,
      missing = 0
    for (const { intent, available } of captures) {
      if (existing.has(intent.item.id)) continue
      if (!available) {
        missing++
        continue
      }
      const stored: unknown = await manager.query('SELECT command_id FROM library_receipt WHERE command_id = ?', [
        intent.commandId,
      ])
      if (z.array(z.object({ command_id: z.string() })).parse(stored).length)
        throw new RemoteError('library/storage', 'A capture receipt has no corresponding library record', {})
      const item =
        intent.item.folderId && !folders.some(folder => folder.id === intent.item.folderId)
          ? { ...intent.item, folderId: null }
          : intent.item
      await writeLibraryItem(manager, item)
      const receipt = libraryAppliedResult(libraryItemUri(item), item.revision, { id: item.id })
      await manager.query('INSERT INTO library_receipt (command_id, command_hash, body_json) VALUES (?, ?, ?)', [
        intent.commandId,
        intent.commandHash,
        JSON.stringify(receipt),
      ])
      await manager.query('INSERT INTO library_event (id, body_json) VALUES (?, ?)', [
        intent.event.id,
        JSON.stringify(intent.event),
      ])
      existing.add(item.id)
      imported++
    }
    return { available: true as const, imported, missing, skipped: catalog.failures.length }
  })
  for (const failure of catalog.failures)
    logger.error(
      new RemoteError('library/file', `Document indexing failed for ${failure.path}`, {}, { cause: failure.error }),
    )
  return outcome
}
