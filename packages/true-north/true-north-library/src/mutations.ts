/** Transactional command execution, validation, and receipt helpers for True North Library. */
import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { EntityManager } from 'typeorm'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { prepareCaptureAssets } from './assets.ts'
import { folderSchema, itemSchema, readRecords, receiptSchema } from './database.ts'
import { prepareDocument } from './documents.ts'
import { libraryExtractionRule, toLibraryMarkdown } from './extraction.ts'
import { descendantIds, queryItems } from './organization.ts'
import type * as T from './types.ts'

/** Mutation-relevant subset of Library runtime configuration. */
export interface LibraryMutationConfig {
  readonly documentsPath: string
  readonly maxBatchItems: number
  readonly maxDocumentBytes: number
  readonly maxCaptureBytes: number
  readonly maxCaptureAssets: number
}

/**
 * Compute a stable SHA-256 fingerprint over a Library command for idempotency checks.
 * @param command - Library command or video capture review payload.
 * @returns hex-encoded SHA-256 digest.
 */
export function fingerprintLibraryCommand(
  command:
    | T.LibraryCommand
    | { kind: 'saveVideo'; capture: Omit<T.LibraryStagedVideo, 'path'>; review: T.LibraryVideoReview },
): string {
  return createHash('sha256')
    .update(
      JSON.stringify(command, (_key, value: unknown) =>
        value !== null && typeof value === 'object' && !Array.isArray(value)
          ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
          : value,
      ),
    )
    .digest('hex')
}

/**
 * Derive a deterministic 32-char hex identity fragment from one command id.
 * @param id - Stable command identity.
 * @returns 32-character hex fragment.
 */
export function libraryCommandIdentity(id: T.LibraryCommandId): string {
  return createHash('sha256').update(id).digest('hex').slice(0, 32)
}

/**
 * Build the canonical `tn://library/...` URI for an item.
 * @param item - Item id and kind.
 * @returns canonical True North Library URI.
 */
export function libraryItemUri(item: Pick<T.LibraryItem, 'id' | 'kind'>): string {
  return `tn://library/${item.kind}s/${item.id}`
}

/**
 * Construct an applied Library command receipt.
 * @param uri - Canonical resource URI.
 * @param revision - Committed resource revision.
 * @param output - Structured receipt output fields.
 * @returns applied receipt.
 */
export function libraryAppliedResult(
  uri: string,
  revision: number,
  output: T.LibraryReceipt['output'],
): T.LibraryReceipt {
  return { status: 'applied', resource: { uri, revision }, output }
}

/**
 * Construct a rejected Library domain failure.
 * @param code - Structured rejection code.
 * @returns rejected failure.
 */
export function libraryRejected(code: T.LibraryRejectionCode): T.LibraryFailure {
  return { status: 'rejected', code }
}

/**
 * Validate a Library item or folder title.
 * @param value - Raw title text.
 * @returns rejection failure when invalid, or `null` when valid.
 */
export function libraryTitleIssue(value: string): T.LibraryFailure | null {
  return !value.trim() ? libraryRejected('titleRequired') : value.trim().length > 255 ? libraryRejected('invalidTitle') : null
}

/**
 * Validate and normalize an HTTP/HTTPS URL within length bounds.
 * @param value - Raw URL string.
 * @returns trimmed valid URL or `null`.
 */
export function normalizeLibraryWebUrl(value: string): string | null {
  try {
    const url = new URL(value.trim())
    return value.trim().length <= 2048 && (url.protocol === 'https:' || url.protocol === 'http:') ? value.trim() : null
  } catch (_error) {
    return null
  }
}

/**
 * Compare expected and actual revision numbers for CAS updates.
 * @param expected - Client-supplied expected revision.
 * @param actual - Persisted current revision.
 * @returns conflict failure on mismatch, or `null`.
 */
export function libraryVersionIssue(expected: number, actual: number): T.LibraryFailure | null {
  return expected === actual ? null : { status: 'conflict', expectedRevision: expected, actualRevision: actual }
}

/**
 * Create an immutable domain event for a committed item change.
 * @param localId - Event kind.
 * @param item - Post-mutation item snapshot.
 * @param commandId - Owning command identity.
 * @returns domain event ready for outbox insertion.
 */
export function createLibraryEvent(
  localId: T.LibraryDomainEvent['localId'],
  item: T.LibraryItem,
  commandId: T.LibraryCommandId,
): T.LibraryDomainEvent {
  return {
    id: brandString<T.LibraryEventId>(randomUUID()),
    commandId,
    localId,
    occurredAt: item.updatedAt,
    payload: { entityId: item.id, title: item.title },
    source: { uri: libraryItemUri(item), revision: item.revision },
  }
}

/**
 * Look up an existing idempotency receipt for `commandId`.
 * @param manager - Active SQLite transaction manager.
 * @param commandId - Command identity.
 * @param hash - Fingerprint of the incoming command payload.
 * @returns noop replay receipt, idempotencyCollision failure, or `undefined` when unseen.
 */
export async function replayLibraryReceipt(
  manager: EntityManager,
  commandId: T.LibraryCommandId,
  hash: string,
): Promise<T.LibraryCommandResult | undefined> {
  const stored: unknown = await manager.query(
    'SELECT command_hash, body_json FROM library_receipt WHERE command_id = ?',
    [commandId],
  )
  const previous = z.array(z.object({ command_hash: z.string(), body_json: z.string() })).parse(stored)[0]
  if (previous)
    return previous.command_hash === hash
      ? { ...receiptSchema.parse(JSON.parse(previous.body_json)), status: 'noop' }
      : libraryRejected('idempotencyCollision')
}

/**
 * Persist an idempotency receipt inside the owning transaction.
 * @param manager - Active SQLite transaction manager.
 * @param commandId - Command identity.
 * @param hash - Command payload fingerprint.
 * @param receipt - Committed receipt to store.
 */
export async function writeLibraryReceipt(
  manager: EntityManager,
  commandId: T.LibraryCommandId,
  hash: string,
  receipt: T.LibraryReceipt,
): Promise<void> {
  await manager.query('INSERT INTO library_receipt (command_id, command_hash, body_json) VALUES (?, ?, ?)', [
    commandId,
    hash,
    JSON.stringify(receipt),
  ])
}

/**
 * Upsert one Library item record inside the active transaction.
 * @param manager - Active SQLite transaction manager.
 * @param item - Complete validated item record.
 */
export async function writeLibraryItem(manager: EntityManager, item: T.LibraryItem): Promise<void> {
  await manager.query(
    'INSERT INTO library_item (id, kind, revision, folder_id, url, body_json) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET revision = excluded.revision, folder_id = excluded.folder_id, url = excluded.url, body_json = excluded.body_json',
    [item.id, item.kind, item.revision, item.folderId, item.url, JSON.stringify(item)],
  )
}

/**
 * Upsert one Library folder record inside the active transaction.
 * @param manager - Active SQLite transaction manager.
 * @param folder - Complete validated folder record.
 */
export async function writeLibraryFolder(manager: EntityManager, folder: T.LibraryFolder): Promise<void> {
  await manager.query(
    'INSERT INTO library_folder (id, revision, body_json) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET revision = excluded.revision, body_json = excluded.body_json',
    [folder.id, folder.revision, JSON.stringify(folder)],
  )
}

/**
 * Apply one reviewed Library mutation command inside an open SQLite transaction.
 * @param manager - Active SQLite transaction manager.
 * @param config - Validated document and batch limits.
 * @param command - User-confirmed library mutation command.
 * @param commandId - Stable retry identity.
 * @param events - Output collector for domain events to insert into the outbox.
 * @returns applied receipt, noop replay, or no-write domain failure.
 */
export async function applyLibraryCommand(
  manager: EntityManager,
  config: LibraryMutationConfig,
  command: T.LibraryCommand,
  commandId: T.LibraryCommandId,
  events: T.LibraryDomainEvent[],
): Promise<T.LibraryCommandResult> {
  const items = await readRecords(manager, 'library_item', itemSchema)
  const folders = await readRecords(manager, 'library_folder', folderSchema)
  const now = new Date().toISOString()
  const requireFolder = (id: T.LibraryFolderId | null | undefined): T.LibraryFailure | null =>
    id && !folders.some(folder => folder.id === id) ? libraryRejected('folderMissing') : null
  switch (command.kind) {
    case 'linkDocument': {
      const item = items.find(value => value.id === command.id && value.kind === 'bookmark')
      if (!item) return { status: 'notFound', id: command.id }
      const conflict = libraryVersionIssue(command.expectedRevision, item.revision)
      if (conflict) return conflict
      const selected = command.document
        ? items.find(value => value.id === command.document?.id && value.kind === 'document')
        : null
      if (command.document && !selected) return { status: 'notFound', id: command.document.id }
      if (selected && command.document) {
        const stale = libraryVersionIssue(command.document.expectedRevision, selected.revision)
        if (stale) return stale
      }
      const next: T.LibraryItem = {
        ...item,
        markdownPath: selected?.markdownPath ?? null,
        articleDir: selected?.articleDir ?? null,
        fileStatus: selected?.fileStatus ?? 'pending',
        revision: item.revision + 1,
        updatedAt: now,
      }
      await writeLibraryItem(manager, next)
      events.push(createLibraryEvent('bookmarkUpdated', next, commandId))
      return libraryAppliedResult(libraryItemUri(next), next.revision, { id: next.id })
    }
    case 'saveUrlBookmark':
      return applyLibraryCommand(
        manager,
        config,
        {
          kind: 'createBookmark',
          input: {
            title: command.title?.trim() || command.url.trim(),
            url: command.url,
            ...(command.folderId === undefined ? {} : { folderId: command.folderId }),
          },
          duplicate: 'keepExisting',
        },
        commandId,
        events,
      )
    case 'createBookmark': {
      const input = command.input,
        title = input.title.trim(),
        url = normalizeLibraryWebUrl(input.url)
      const invalid =
        libraryTitleIssue(title) ?? (url === null ? libraryRejected('invalidUrl') : null) ?? requireFolder(input.folderId)
      if (invalid || url === null) return invalid ?? libraryRejected('invalidUrl')
      const existing = queryItems(
        items.filter(item => item.kind === 'bookmark' && item.url === url),
        folders,
        {},
      )[0]
      if (existing && command.duplicate !== 'saveAs')
        return command.duplicate === 'keepExisting'
          ? {
            status: 'noop',
            resource: { uri: libraryItemUri(existing), revision: existing.revision },
            output: { id: existing.id },
          }
          : { status: 'rejected', code: 'duplicateUrl', existingId: existing.id }
      const item: T.LibraryItem = {
        id: brandString<T.LibraryItemId>(`library-item-${libraryCommandIdentity(commandId)}`),
        kind: 'bookmark',
        title,
        url,
        excerpt: input.excerpt ?? '',
        tags: [...new Set(input.tags ?? [])],
        folderId: input.folderId ?? null,
        savedAt: now,
        markdownPath: null,
        articleDir: null,
        fileStatus: 'pending',
        author: null,
        publishedTime: null,
        revision: 1,
        createdAt: now,
        updatedAt: now,
      }
      await writeLibraryItem(manager, item)
      events.push(createLibraryEvent('bookmarkCreated', item, commandId))
      return libraryAppliedResult(libraryItemUri(item), item.revision, { id: item.id })
    }
    case 'updateBookmark': {
      const item = items.find(value => value.id === command.id && value.kind === 'bookmark')
      if (!item) return { status: 'notFound', id: command.id }
      const stale = libraryVersionIssue(command.expectedRevision, item.revision)
      if (stale) return stale
      const input = command.input,
        title = input.title === undefined ? item.title : input.title.trim()
      const url = input.url === undefined ? item.url : normalizeLibraryWebUrl(input.url)
      const invalid =
        libraryTitleIssue(title) ?? (url === null ? libraryRejected('invalidUrl') : null) ?? requireFolder(input.folderId)
      if (invalid) return invalid
      const duplicate = items.find(value => value.kind === 'bookmark' && value.id !== item.id && value.url === url)
      if (duplicate && url !== item.url) return { status: 'rejected', code: 'duplicateUrl', existingId: duplicate.id }
      const next = {
        ...item,
        title,
        url,
        excerpt: input.excerpt ?? item.excerpt,
        tags: input.tags === undefined ? item.tags : [...new Set(input.tags)],
        folderId: input.folderId === undefined ? item.folderId : input.folderId,
        revision: item.revision + 1,
        updatedAt: now,
      }
      await writeLibraryItem(manager, next)
      events.push(createLibraryEvent('bookmarkUpdated', next, commandId))
      return libraryAppliedResult(libraryItemUri(next), next.revision, { id: next.id })
    }
    case 'deleteItem': {
      const item = items.find(value => value.id === command.id)
      if (!item) return { status: 'notFound', id: command.id }
      const stale = libraryVersionIssue(command.expectedRevision, item.revision)
      if (stale) return stale
      const next = { ...item, revision: item.revision + 1, updatedAt: now }
      await writeLibraryItem(manager, next)
      await manager.query('UPDATE library_item SET deleted = 1 WHERE id = ?', [item.id])
      if (item.kind === 'bookmark') events.push(createLibraryEvent('bookmarkDeleted', next, commandId))
      return libraryAppliedResult(libraryItemUri(item), next.revision, { id: item.id })
    }
    case 'createFolder':
    case 'updateFolder': {
      const current = command.kind === 'updateFolder' ? folders.find(value => value.id === command.id) : null
      if (command.kind === 'updateFolder' && !current) return { status: 'notFound', id: command.id }
      if (command.kind === 'updateFolder' && current) {
        const stale = libraryVersionIssue(command.expectedRevision, current.revision)
        if (stale) return stale
      }
      const title = command.name.trim(),
        parentId = command.parentId === undefined ? (current?.parentId ?? null) : command.parentId
      const invalid = libraryTitleIssue(title) ?? requireFolder(parentId)
      if (invalid) return invalid
      if (current && parentId && descendantIds(folders, current.id).has(parentId)) return libraryRejected('folderCycle')
      const folder: T.LibraryFolder = {
        id: current?.id ?? brandString<T.LibraryFolderId>(`library-folder-${libraryCommandIdentity(commandId)}`),
        name: title,
        parentId,
        revision: (current?.revision ?? 0) + 1,
        createdAt: current?.createdAt ?? now,
        updatedAt: now,
      }
      await writeLibraryFolder(manager, folder)
      return libraryAppliedResult(`tn://library/folders/${folder.id}`, folder.revision, { id: folder.id })
    }
    case 'deleteFolder': {
      const folder = folders.find(value => value.id === command.id)
      if (!folder) return { status: 'notFound', id: command.id }
      const stale = libraryVersionIssue(command.expectedRevision, folder.revision)
      if (stale) return stale
      const descendants = descendantIds(folders, folder.id)
      for (const item of items)
        if (item.folderId && descendants.has(item.folderId))
          await writeLibraryItem(manager, { ...item, folderId: null, revision: item.revision + 1, updatedAt: now })
      for (const id of descendants) await manager.query('UPDATE library_folder SET deleted = 1 WHERE id = ?', [id])
      return libraryAppliedResult(`tn://library/folders/${folder.id}`, folder.revision + 1, {
        id: folder.id,
        affected: descendants.size,
      })
    }
    case 'batch': {
      if (
        !command.items.length ||
        command.items.length > config.maxBatchItems ||
        new Set(command.items.map(value => value.id)).size !== command.items.length
      )
        return libraryRejected('invalidBatch')
      if (command.action === 'move') {
        const invalid = requireFolder(command.folderId)
        if (invalid) return invalid
      }
      const selected: T.LibraryItem[] = []
      for (const selection of command.items) {
        const item = items.find(value => value.id === selection.id && value.kind === selection.kind)
        if (!item) return { status: 'notFound', id: selection.id }
        const stale = libraryVersionIssue(selection.expectedRevision, item.revision)
        if (stale) return stale
        selected.push(item)
      }
      for (const item of selected) {
        const next = {
          ...item,
          revision: item.revision + 1,
          updatedAt: now,
          folderId: command.action === 'move' ? (command.folderId ?? null) : item.folderId,
        }
        await writeLibraryItem(manager, next)
        if (command.action === 'delete')
          await manager.query('UPDATE library_item SET deleted = 1 WHERE id = ?', [item.id])
        if (item.kind === 'bookmark')
          events.push(
            createLibraryEvent(command.action === 'delete' ? 'bookmarkDeleted' : 'bookmarkUpdated', next, commandId),
          )
      }
      return libraryAppliedResult(`tn://library/batches/${libraryCommandIdentity(commandId)}`, 1, {
        affected: selected.length,
      })
    }
    case 'renameDocument':
    case 'renameVideo': {
      const kind = command.kind === 'renameDocument' ? 'document' : 'video'
      const item = items.find(value => value.id === command.id && value.kind === kind)
      if (!item) return { status: 'notFound', id: command.id }
      const invalid = libraryVersionIssue(command.expectedRevision, item.revision) ?? libraryTitleIssue(command.title)
      if (invalid) return invalid
      const next = { ...item, title: command.title.trim(), revision: item.revision + 1, updatedAt: now }
      await writeLibraryItem(manager, next)
      return libraryAppliedResult(libraryItemUri(next), next.revision, { id: next.id })
    }
    case 'saveDocument': {
      const document = command.document,
        title = command.title?.trim() || document.title?.trim() || ''
      const invalid = libraryTitleIssue(title) ?? requireFolder(command.folderId)
      if (invalid) return invalid
      const rule = libraryExtractionRule(document.url)
      if (
        !rule ||
        rule.loginRequired ||
        rule.id !== document.ruleId ||
        document.status !== 'ok' ||
        !document.contentMarkdown?.trim()
      )
        return libraryRejected('invalidDocument')
      const capture = prepareCaptureAssets({ ...document, title }, command.assets ?? [], config)
      if (capture.status === 'rejected') return libraryRejected(capture.code)
      const markdown = toLibraryMarkdown(capture.document)
      if (Buffer.byteLength(markdown, 'utf8') > config.maxDocumentBytes) return libraryRejected('documentTooLarge')
      if (
        Buffer.byteLength(markdown, 'utf8') + capture.assets.reduce((sum, asset) => sum + asset.bytes.length, 0) >
        config.maxCaptureBytes
      )
        return libraryRejected('documentTooLarge')
      const id = brandString<T.LibraryItemId>(`library-item-${libraryCommandIdentity(commandId)}`),
        articleDir = join(config.documentsPath, id),
        markdownPath = join(articleDir, 'index.md')
      const item: T.LibraryItem & { kind: 'document'; markdownPath: string; articleDir: string } = {
        id,
        kind: 'document',
        title,
        url: document.url,
        excerpt: '',
        tags: [],
        folderId: command.folderId ?? null,
        savedAt: now,
        markdownPath,
        articleDir,
        fileStatus: 'ok',
        author: document.author,
        publishedTime: document.publishedTime,
        revision: 1,
        createdAt: now,
        updatedAt: now,
      }
      const event = createLibraryEvent('documentSaved', item, commandId)
      let prepared: Awaited<ReturnType<typeof prepareDocument>>
      try {
        prepared = await prepareDocument(
          config.documentsPath,
          {
            version: 1,
            commandId,
            commandHash: fingerprintLibraryCommand(command),
            item,
            event,
            assets: capture.assets.map(asset => asset.relativePath),
          },
          markdown,
          capture.assets,
        )
      } catch (error) {
        throw new RemoteError(
          'library/file',
          'The captured document could not be prepared; retry with the same command identity',
          {},
          { cause: error },
        )
      }
      if (prepared.status === 'collision') return libraryRejected('idempotencyCollision')
      await writeLibraryItem(manager, prepared.intent.item)
      events.push(prepared.intent.event)
      return libraryAppliedResult(libraryItemUri(item), 1, { id })
    }
    default:
      return assertNever(command)
  }
}
