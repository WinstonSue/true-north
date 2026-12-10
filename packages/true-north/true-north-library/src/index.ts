/** Library metadata and managed artifacts with atomic command receipts. */
import { createHash, randomUUID } from 'node:crypto'
import { EventEmitter, on } from 'node:events'
import { chmod, mkdir, open, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import schema from '@deepseek-ai/schemastery'
import { brandString } from '@deepseek-ai/dsh-brand'
import { canOpenNativePath, openNativeAssociatedPath, revealNativePath } from '@deepseek-ai/dsh-native-command'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { Remote, RemoteError, remoteErrorOf, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { DataSource, type EntityManager } from 'typeorm'
import { z } from 'zod'
import {
  LIBRARY_SCHEMA_SQL,
  LIBRARY_SCHEMA_VERSION,
  eventSchema,
  folderSchema,
  itemSchema,
  readRecords,
  receiptSchema,
  videoMetadataSchema,
} from './database.ts'
import { descendantIds, queryItems } from './organization.ts'
import { libraryExtractionRule, toLibraryMarkdown } from './extraction.ts'
import { documentIntents, prepareDocument } from './documents.ts'
import { prepareCaptureAssets } from './assets.ts'
import { catalogDocuments, resolveLibraryMarkdown } from './catalog.ts'
import { readLibraryDocumentImages, readLibraryFile } from './document-images.ts'
import { isMissingVideoFile, prepareVideo, recoverableVideos, resolveLibraryVideo, videoId, type VideoIntent } from './videos.ts'
import type * as T from './types.ts'

/** Fresh storage locations and complete-document and atomic-selection limits. */
export interface Config {
  /** Absolute SQLite path in the product's independent data home. */
  databasePath: string
  /** Absolute directory for Markdown documents and managed videos. */
  documentsPath: string
  /** Maximum distinct item versions accepted by one batch. */
  maxBatchItems: number
  /** Maximum complete serialized Markdown bytes accepted for a captured document. */
  maxDocumentBytes: number
  /** Maximum complete Markdown and decoded image bytes accepted by one capture. */
  maxCaptureBytes: number
  /** Maximum image values admitted from the authenticated browser owner. */
  maxCaptureAssets: number
  /** Maximum safe-integer bytes in a complete video; omission admits up to 2 GiB. */
  maxVideoBytes?: number
  /** Override native opening; omission uses the serving Host's platform support. */
  nativeOpen?: boolean
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Bookmarks, nested folders, managed documents and durable mutation receipts. */
    trueNorthLibrary: TrueNorthLibrary
    /** Cordis-owned per-file serializer for domains sharing one SQLite database. */
    trueNorthSqliteLock: { serialize<T>(databasePath: string, work: () => Promise<T>): Promise<T> }
  }
}

function fingerprint(command: T.LibraryCommand | { kind: 'saveVideo'; capture: Omit<T.LibraryStagedVideo, 'path'>; review: T.LibraryVideoReview }): string {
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
function identity(id: T.LibraryCommandId): string {
  return createHash('sha256').update(id).digest('hex').slice(0, 32)
}
function itemUri(item: Pick<T.LibraryItem, 'id' | 'kind'>): string {
  return `tn://library/${item.kind}s/${item.id}`
}
function result(uri: string, revision: number, output: T.LibraryReceipt['output']): T.LibraryReceipt {
  return { status: 'applied', resource: { uri, revision }, output }
}
function rejected(code: T.LibraryRejectionCode): T.LibraryFailure {
  return { status: 'rejected', code }
}
function titleIssue(value: string): T.LibraryFailure | null {
  return !value.trim() ? rejected('titleRequired') : value.trim().length > 255 ? rejected('invalidTitle') : null
}
function webUrl(value: string): string | null {
  try {
    const url = new URL(value.trim())
    return value.trim().length <= 2048 && (url.protocol === 'https:' || url.protocol === 'http:') ? value.trim() : null
  } catch (_error) {
    return null
  }
}
function versionIssue(expected: number, actual: number): T.LibraryFailure | null {
  return expected === actual ? null : { status: 'conflict', expectedRevision: expected, actualRevision: actual }
}
const DEFAULT_VIDEO_BYTE_LIMIT = 2 * 1024 * 1024 * 1024
async function replayReceipt(
  manager: EntityManager, commandId: T.LibraryCommandId, hash: string,
): Promise<T.LibraryCommandResult | undefined> {
  const stored: unknown = await manager.query(
    'SELECT command_hash, body_json FROM library_receipt WHERE command_id = ?',
    [commandId],
  )
  const previous = z.array(z.object({ command_hash: z.string(), body_json: z.string() })).parse(stored)[0]
  if (previous) return previous.command_hash === hash
    ? { ...receiptSchema.parse(JSON.parse(previous.body_json)), status: 'noop' }
    : rejected('idempotencyCollision')
}
async function writeReceipt(
  manager: EntityManager, commandId: T.LibraryCommandId, hash: string, receipt: T.LibraryReceipt,
): Promise<void> {
  await manager.query('INSERT INTO library_receipt (command_id, command_hash, body_json) VALUES (?, ?, ?)', [
    commandId, hash, JSON.stringify(receipt),
  ])
}

/** Own every library write, its retry identity and its durable domain facts in one transaction. */
export class TrueNorthLibrary extends TypertRemoteService {
  static Config: schema<Config> = schema.object({
    databasePath: schema.string().required(),
    documentsPath: schema.string().required(),
    maxBatchItems: schema.number().min(1).step(1).default(10000),
    maxDocumentBytes: schema
      .number()
      .min(1)
      .step(1)
      .default(5 * 1024 * 1024),
    maxCaptureBytes: schema
      .number()
      .min(1)
      .step(1)
      .default(20 * 1024 * 1024),
    maxCaptureAssets: schema.number().min(0).step(1).default(100),
    maxVideoBytes: schema.number().min(1).max(Number.MAX_SAFE_INTEGER).step(1).default(DEFAULT_VIDEO_BYTE_LIMIT),
    nativeOpen: schema.boolean(),
  })
  private readonly database: DataSource
  private readonly lifetime = new AbortController()
  private readonly changes = new EventEmitter()
  private operations: Promise<void> = Promise.resolve()
  private readonly nativeOpen: boolean
  private readonly maxVideoBytes: number
  private documentSync: 'ready' | 'failed' = 'ready'

  /**
   * @param ctx - Lifecycle owner of storage, streams and admitted operations.
   * @param config - Validated independent storage and mutation limits.
   */
  constructor(
    ctx: Context,
    private readonly config: Config,
  ) {
    super(ctx, 'trueNorthLibrary')
    if (!isAbsolute(config.databasePath) || !isAbsolute(config.documentsPath))
      throw new RemoteError('library/configuration', 'Library storage paths must be absolute', {})
    this.changes.setMaxListeners(0)
    this.database = new DataSource({ type: 'sqlite', database: config.databasePath, entities: [], synchronize: false })
    this.nativeOpen = config.nativeOpen ?? canOpenNativePath()
    this.maxVideoBytes = config.maxVideoBytes ?? DEFAULT_VIDEO_BYTE_LIMIT
    ctx.effect(
      () => async () => {
        this.lifetime.abort()
        await this.operations
        if (this.database.isInitialized) await this.database.destroy()
      },
      'library: drain operations and close storage',
    )
  }

  private withDbLock<V>(work: () => Promise<V>): Promise<V> {
    const lock = this.ctx.get('trueNorthSqliteLock')
    return lock ? lock.serialize(this.config.databasePath, work) : work()
  }

  /** Initialize the fresh schema and reject future storage generations before exposing operations. */
  async [Service.init](): Promise<void> {
    try {
      await this.withDbLock(async () => {
        await mkdir(dirname(this.config.databasePath), { recursive: true, mode: 0o700 })
        await open(this.config.databasePath, 'wx', 0o600).then(h => h.close()).catch(() => undefined)
        if (process.platform !== 'win32') await chmod(this.config.databasePath, 0o600).catch(() => undefined)
        await this.database.initialize()
        await this.database.query('PRAGMA busy_timeout = 5000')
        await this.database.query('PRAGMA journal_mode = WAL')
        await this.database.query('PRAGMA foreign_keys = ON')
        await this.database.query('PRAGMA synchronous = NORMAL')
        let shared = false
        const current: unknown = await this.database.query('PRAGMA user_version')
        let version = z.array(z.object({ user_version: z.number().int() })).parse(current)[0]?.user_version
        const metaTables: unknown = await this.database.query(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'true_north_domain_meta'",
        )
        if (z.array(z.object({ name: z.string() })).parse(metaTables).length) {
          const rawMeta: unknown = await this.database.query('SELECT domain, version FROM true_north_domain_meta')
          const metaRows = z.array(z.object({ domain: z.string(), version: z.number().int() })).parse(rawMeta)
          shared = metaRows.some(row => row.domain !== 'library')
          if (shared) version = metaRows.find(row => row.domain === 'library')?.version ?? 0
        }
        if (version !== LIBRARY_SCHEMA_VERSION) {
          if (version !== 0 && version !== 1)
            throw new RemoteError('library/storage', 'Library database uses an unsupported schema version', {})
          await this.database.transaction(async (manager) => {
            await manager.query(
              'CREATE TABLE IF NOT EXISTS true_north_domain_meta (domain TEXT PRIMARY KEY NOT NULL, version INTEGER NOT NULL)',
            )
            if (version === 0) for (const sql of LIBRARY_SCHEMA_SQL) await manager.query(sql)
            await manager.query(
              `INSERT OR REPLACE INTO true_north_domain_meta (domain, version) VALUES ('library', ${LIBRARY_SCHEMA_VERSION})`,
            )
            if (!shared) await manager.query(`PRAGMA user_version = ${LIBRARY_SCHEMA_VERSION}`)
          })
        }
        await this.database.query('CREATE INDEX IF NOT EXISTS library_event_delivered ON library_event(delivered)')
      })
      try {
        await this.synchronizeDocuments()
      } catch (error) {
        if (remoteErrorOf(error)?.code !== 'library/file') throw error
        this.ctx.logger.error(error)
      }
      try {
        await this.recoverVideoImports()
      } catch (error) {
        this.ctx.logger.error(new RemoteError('library/file', 'Managed video recovery failed', {}, { cause: error }))
      }
    } catch (error) {
      if (remoteErrorOf(error)) throw error
      throw new RemoteError('library/storage', 'Library storage could not be opened', {}, { cause: error })
    }
  }

  /**
   * Read one committed library view, including descendant folders when selected.
   * @param query - Omitted filters include all content; null folder means unfiled items.
   * @returns detached metadata and complete native-form limits.
   */
  @Remote
  snapshot(query: T.LibraryQuery): Promise<T.LibrarySnapshot> {
    return this.run(async () => {
      const folders = await readRecords(this.database.manager, 'library_folder', folderSchema)
      const items = await Promise.all(
        (await readRecords(this.database.manager, 'library_item', itemSchema)).map(item => this.withFileStatus(item)),
      )
      return {
        folders: folders.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
        documentSync: this.documentSync,
        items: queryItems(items, folders, query),
        limits: {
          maxBatchItems: this.config.maxBatchItems,
          maxDocumentBytes: this.config.maxDocumentBytes,
          maxCaptureBytes: this.config.maxCaptureBytes,
          maxCaptureAssets: this.config.maxCaptureAssets,
          canOpenDocuments: this.nativeOpen,
        },
      }
    })
  }

  /**
   * Read one current bookmark or managed document without restoring deleted metadata.
   * @param id - Exact library item identity.
   * @returns detached current metadata or absence.
   */
  @Remote
  item(id: T.LibraryItemId): Promise<T.LibraryItem | null> {
    return this.run(async () => {
      const item = (await readRecords(this.database.manager, 'library_item', itemSchema)).find(
        value => value.id === id,
      )
      return item ? this.withFileStatus(item) : null
    })
  }

  /**
   * Find a current URL without modifying its title, excerpt, folder or document association.
   * @param url - Trimmed HTTP or HTTPS URL; invalid URLs have no match.
   * @returns the newest saved matching bookmark, or absence.
   */
  @Remote
  findByUrl(url: string): Promise<T.LibraryItem | null> {
    return this.run(async () => {
      const admitted = webUrl(url)
      if (admitted === null) return null
      const items = await readRecords(this.database.manager, 'library_item', itemSchema)
      return (
        queryItems(
          items.filter(value => value.kind === 'bookmark' && value.url === admitted),
          [],
          {},
        )[0] ?? null
      )
    })
  }

  /**
   * Read a bounded page for native resource pickers and model-facing reads.
   * @param query - Metadata filters with descendant-folder semantics.
   * @param offset - Nonnegative result offset.
   * @param limit - Positive result count selected by a validated consumer.
   * @returns current metadata with continuation and total count.
   */
  async searchItems(query: T.LibraryQuery, offset: number, limit: number): Promise<T.LibraryItemPage> {
    const { items } = await this.snapshot(query)
    const end = Math.min(items.length, offset + limit)
    return { items: items.slice(offset, end), total: items.length, offset, nextOffset: end < items.length ? end : null }
  }

  /**
   * Read a document's committed Markdown; arbitrary paths never enter this API.
   * @param id - Exact document or locally linked bookmark identity.
   * @returns stored content or an explicit missing/unreadable artifact result.
   */
  @Remote
  document(id: T.LibraryItemId): Promise<T.LibraryDocumentContent> {
    return this.run(async () => {
      const item = (await readRecords(this.database.manager, 'library_item', itemSchema)).find(
        value => value.id === id,
      )
      if (!item?.markdownPath) return { status: 'notFound' }
      const file = await readLibraryFile(
        this.config.documentsPath,
        item.markdownPath,
        this.config.maxDocumentBytes,
        this.lifetime.signal,
      )
      if (file.status !== 'ready')
        return {
          status: 'unavailable',
          reason: file.reason === 'missing' || file.reason === 'tooLarge' ? file.reason : 'unreadable',
        }
      return {
        status: 'ready',
        item: { ...item, fileStatus: 'ok' },
        markdown: file.bytes.toString('utf8'),
        contentHash: createHash('sha256').update(file.bytes).digest('hex'),
      }
    })
  }

  /**
   * Read only raster images authored by the exact currently previewed document or linked bookmark.
   * @param id - Current registered identity; filesystem paths are never accepted from the caller.
   * @param revision - Exact metadata revision returned with the Markdown preview.
   * @param contentHash - Exact Markdown byte hash from that same content response.
   * @param signal - Caller cancellation; admitted reads and handles drain before shutdown.
   * @returns bounded validated bytes, individual visible failures, or an unavailable/changed document result.
   */
  @Remote
  documentImages(
    id: T.LibraryItemId,
    revision: number,
    contentHash: string,
    signal: AbortSignal,
  ): Promise<T.LibraryDocumentImagesResult> {
    return this.run(async () => {
      const combined = AbortSignal.any([signal, this.lifetime.signal])
      combined.throwIfAborted()
      const item = (await readRecords(this.database.manager, 'library_item', itemSchema)).find(
        value => value.id === id,
      )
      if (!item?.markdownPath) return { status: 'notFound' }
      if (item.revision !== revision) return { status: 'conflict', actualRevision: item.revision }
      if (!/^[a-f0-9]{64}$/u.test(contentHash)) return { status: 'unavailable', reason: 'changed' }
      return readLibraryDocumentImages(this.config.documentsPath, item, contentHash, this.config, combined)
    })
  }

  /**
   * Register prepared captures and manually added Markdown once, retaining deleted identities and user metadata.
   * @returns imported, incomplete and skipped entry counts; missing registered files remain visible in snapshots.
   */
  @Remote
  syncDocuments(): Promise<T.LibraryDocumentSyncResult> {
    return this.run(() => this.synchronizeDocuments())
  }

  /**
   * Open a managed document in its associated application or reveal it in the file manager.
   * @param id - Current document or linked bookmark identity; callers never supply a path.
   * @param reveal - True selects the file-manager action; false selects the associated application.
   * @param signal - Remote caller lifetime; service removal also cancels native work.
   * @returns accepted native action or an explicit unavailable decision.
   */
  @Remote
  openDocument(id: T.LibraryItemId, reveal: boolean, signal: AbortSignal): Promise<T.LibraryDocumentOpenResult> {
    return this.run(async () => {
      if (!this.nativeOpen) return { status: 'unavailable', reason: 'unsupported' }
      const item = (await readRecords(this.database.manager, 'library_item', itemSchema)).find(
        value => value.id === id,
      )
      if (!item?.markdownPath) return { status: 'unavailable', reason: 'notFound' }
      const lifetime = AbortSignal.any([signal, this.lifetime.signal])
      lifetime.throwIfAborted()
      let path: string
      try {
        path = await resolveLibraryMarkdown(this.config.documentsPath, item.markdownPath)
      } catch (error) {
        if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT')
          return { status: 'unavailable', reason: 'missing' }
        throw new RemoteError(
          'library/file',
          'The stored document is unreadable or outside the Library directory',
          {},
          { cause: error },
        )
      }
      if (reveal) await revealNativePath(path, lifetime)
      else await openNativeAssociatedPath(path, lifetime)
      return { status: reveal ? 'revealed' : 'opened' }
    })
  }

  /**
   * Open or reveal the MP4 of a current Library video.
   * @param id - Registered video identity.
   * @param reveal - Select the file manager when true and the associated player otherwise.
   * @param signal - Remote caller lifetime.
   * @returns Native action or an explicit unavailable result.
   */
  @Remote
  openVideo(id: T.LibraryItemId, reveal: boolean, signal: AbortSignal): Promise<T.LibraryDocumentOpenResult> {
    return this.run(async () => {
      if (!this.nativeOpen) return { status: 'unavailable', reason: 'unsupported' }
      const item = (await readRecords(this.database.manager, 'library_item', itemSchema)).find(value => value.id === id)
      if (item?.kind !== 'video' || !item.video) return { status: 'unavailable', reason: 'notFound' }
      const lifetime = AbortSignal.any([signal, this.lifetime.signal])
      lifetime.throwIfAborted()
      let path: string
      try {
        path = await resolveLibraryVideo(this.config.documentsPath, id, item.video.byteLength)
      } catch (error) {
        if (isMissingVideoFile(error)) return { status: 'unavailable', reason: 'missing' }
        throw new RemoteError('library/file', 'The managed video is unreadable', {}, { cause: error })
      }
      if (reveal) await revealNativePath(path, lifetime)
      else await openNativeAssociatedPath(path, lifetime)
      return { status: reveal ? 'revealed' : 'opened' }
    })
  }

  /**
   * Supply the acquisition budget to the Desktop Host control.
   * @returns Maximum complete video bytes that the current Library will import.
   */
  videoByteLimit(): number {
    return this.maxVideoBytes
  }

  /**
   * Copy a verified Desktop-owned file and publish its approved Library record.
   * @param staged - Metadata and a file path admitted by the private Desktop Host control.
   * @param review - Exact user-confirmed title and folder.
   * @param commandId - Stable identity used for retries after an unknown outcome.
   * @returns A durable receipt or an explicit decision with no write.
   */
  saveCapturedVideo(
    staged: T.LibraryStagedVideo, review: T.LibraryVideoReview, commandId: T.LibraryCommandId,
  ): Promise<T.LibraryCommandResult> {
    return this.run(async () => {
      const { path, ...capture } = staged
      const hash = fingerprint({ kind: 'saveVideo', capture, review })
      const outcome = await this.database.transaction(async (manager) => {
        const previous = await replayReceipt(manager, commandId, hash)
        if (previous) return previous
        const title = review.title.trim(), url = webUrl(capture.sourceUrl)
        const invalid = titleIssue(title)
        if (invalid) return invalid
        if (url === null || new URL(url).username || new URL(url).password) return rejected('invalidUrl')
        if (review.folderId !== null) {
          const folders = await readRecords(manager, 'library_folder', folderSchema)
          if (!folders.some(folder => folder.id === review.folderId)) return rejected('folderMissing')
        }
        const { byteLength, durationMs, sha256 } = capture
        const video = videoMetadataSchema.parse({ byteLength, durationMs, sha256 })
        if (byteLength > this.maxVideoBytes) throw new RemoteError('library/file', 'The video exceeds the Library import limit', {})
        const now = new Date().toISOString()
        const candidate: VideoIntent = {
          version: 1, commandId, commandHash: hash,
          item: {
            id: videoId(commandId), kind: 'video', title, url, video, revision: 1,
            createdAt: now, updatedAt: now, savedAt: now, folderId: review.folderId,
            excerpt: '', tags: [], fileStatus: 'ok', markdownPath: null, articleDir: null,
            author: null, publishedTime: null,
          },
        }
        let prepared: VideoIntent | null
        try {
          prepared = await prepareVideo(this.config.documentsPath, candidate, path, this.lifetime.signal)
        } catch (error) {
          throw new RemoteError('library/file', 'The managed video could not be prepared', {}, { cause: error })
        }
        if (prepared === null) return rejected('idempotencyCollision')
        return this.commitVideoImport(manager, prepared)
      })
      if (outcome.status === 'applied') this.changes.emit('changed')
      return outcome
    })
  }

  /**
   * Apply an exact reviewed command; successful retries return its original resource and output.
   * @param command - User-confirmed library mutation, including every reviewed record version.
   * @param commandId - Stable identity reused unchanged after an uncertain response.
   * @returns an atomic receipt or a no-write domain decision.
   */
  @Remote
  execute(command: T.LibraryCommand, commandId: T.LibraryCommandId): Promise<T.LibraryCommandResult> {
    return this.run(async () => {
      const hash = fingerprint(command)
      const value = await this.database.transaction(async (manager) => {
        const previous = await replayReceipt(manager, commandId, hash)
        if (previous) return previous
        const events: T.LibraryDomainEvent[] = []
        const outcome = await this.mutate(manager, command, commandId, events)
        if (outcome.status === 'applied' || outcome.status === 'noop') {
          await writeReceipt(manager, commandId, hash, outcome)
          for (const event of events)
            await manager.query('INSERT INTO library_event (id, body_json) VALUES (?, ?)', [
              event.id,
              JSON.stringify(event),
            ])
        }
        return outcome
      })
      if (value.status === 'applied') this.changes.emit('changed')
      return value
    })
  }

  /**
   * Observe committed changes; delivery consumers remove their callback before releasing their worker.
   * @param listener - Coalescing wake-up callback which does not throw or perform synchronous business work.
   * @returns a disposer owned by the subscribing plugin.
   */
  observeChanges(listener: () => void): () => void {
    if (this.lifetime.signal.aborted) throw new RemoteError('library/unavailable', 'Library service is stopping', {})
    this.changes.on('changed', listener)
    return () => {
      this.changes.off('changed', listener)
    }
  }

  /**
   * Read committed facts still awaiting durable delivery.
   * @param limit - Positive batch size from the delivery consumer's validated configuration.
   * @returns immutable event values ordered by commit insertion.
   */
  pendingEvents(limit: number): Promise<T.LibraryDomainEvent[]> {
    return this.run(async () => {
      const raw: unknown = await this.database.query(
        'SELECT body_json FROM library_event WHERE delivered = 0 ORDER BY rowid LIMIT ?',
        [limit],
      )
      return z
        .array(z.object({ body_json: z.string() }))
        .parse(raw)
        .map(row => eventSchema.parse(JSON.parse(row.body_json)))
    })
  }

  /**
   * Acknowledge only an identity accepted by the durable consumer.
   * @param id - Exact committed library event identity.
   * @returns whether this operation acknowledged an outstanding fact.
   */
  acknowledgeEvent(id: T.LibraryEventId): Promise<boolean> {
    return this.run(async () => {
      const rows: unknown = await this.database.query('SELECT id FROM library_event WHERE id = ? AND delivered = 0', [
        id,
      ])
      if (z.array(z.object({ id: z.string() })).parse(rows).length === 0) return false
      await this.database.query('DELETE FROM library_event WHERE id = ?', [id])
      return true
    })
  }

  /**
   * Stream committed views without owning a second metadata cache.
   * @param query - The same explicit filters as the unary snapshot.
   * @param signal - Remote observer lifetime.
   * @returns a baseline and complete views after committed mutations.
   */
  @Remote({ mode: 'stream' })
  async *watch(query: T.LibraryQuery, signal: AbortSignal): AsyncIterable<T.LibrarySnapshot> {
    const linked = AbortSignal.any([signal, this.lifetime.signal])
    const events = on(this.changes, 'changed', { signal: linked })
    try {
      yield await this.snapshot(query)
      for await (const _ of events) yield await this.snapshot(query)
    } catch (error) {
      if (!linked.aborted) throw error
    } finally {
      await events.return?.()
    }
  }

  private run<V>(operation: () => Promise<V>): Promise<V> {
    if (this.lifetime.signal.aborted)
      return Promise.reject(new RemoteError('library/unavailable', 'Library service is stopping', {}))
    const admitted = this.operations.then(async () => {
      try {
        return await this.withDbLock(operation)
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error
        if (remoteErrorOf(error)) throw error
        throw new RemoteError(
          'library/storage',
          'Library operation failed; retry an uncertain write with the same command identity',
          {},
          { cause: error },
        )
      }
    })
    this.operations = admitted.then(
      () => {},
      () => {},
    )
    return admitted
  }

  private async withFileStatus(item: T.LibraryItem): Promise<T.LibraryItem> {
    if (!item.markdownPath && !item.video) return item
    try {
      if (item.video) await resolveLibraryVideo(this.config.documentsPath, item.id, item.video.byteLength)
      else if (item.markdownPath) await resolveLibraryMarkdown(this.config.documentsPath, item.markdownPath)
      return { ...item, fileStatus: 'ok' }
    } catch (error) {
      return {
        ...item,
        fileStatus:
          typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
            ? 'missing'
            : 'unreadable',
      }
    }
  }

  private async commitVideoImport(manager: EntityManager, intent: VideoIntent): Promise<T.LibraryReceipt> {
    const item = intent.item
    await this.writeItem(manager, item)
    const receipt = result(itemUri(item), item.revision, { id: item.id })
    await writeReceipt(manager, intent.commandId, intent.commandHash, receipt)
    return receipt
  }

  private async recoverVideoImports(): Promise<void> {
    await this.database.transaction(async (manager) => {
      const raw: unknown = await manager.query('SELECT id FROM library_item')
      const registered = new Set(z.array(z.object({ id: z.string() })).parse(raw).map(row => row.id))
      const { intents, errors } = await recoverableVideos(this.config.documentsPath, registered, this.lifetime.signal)
      const folders = await readRecords(manager, 'library_folder', folderSchema)
      for (const { id, error } of errors)
        this.ctx.logger.error(new RemoteError('library/file', `Video import recovery failed for ${id}`, {}, { cause: error }))
      for (const intent of intents) {
        if (await replayReceipt(manager, intent.commandId, intent.commandHash)) {
          this.ctx.logger.error(new RemoteError('library/storage', `Video import receipt conflicts with ${intent.item.id}`, {}))
          continue
        }
        const folder = folders.find(entry => entry.id === intent.item.folderId)
        await this.commitVideoImport(manager, { ...intent, item: { ...intent.item, folderId: folder?.id ?? null } })
      }
    })
  }

  private async writeItem(manager: EntityManager, item: T.LibraryItem): Promise<void> {
    await manager.query(
      'INSERT INTO library_item (id, kind, revision, folder_id, url, body_json) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET revision = excluded.revision, folder_id = excluded.folder_id, url = excluded.url, body_json = excluded.body_json',
      [item.id, item.kind, item.revision, item.folderId, item.url, JSON.stringify(item)],
    )
  }
  private async writeFolder(manager: EntityManager, folder: T.LibraryFolder): Promise<void> {
    await manager.query(
      'INSERT INTO library_folder (id, revision, body_json) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET revision = excluded.revision, body_json = excluded.body_json',
      [folder.id, folder.revision, JSON.stringify(folder)],
    )
  }
  private async synchronizeDocuments(): Promise<T.LibraryDocumentSyncResult> {
    let captures: Awaited<ReturnType<typeof documentIntents>>['captures'],
      catalog: Awaited<ReturnType<typeof catalogDocuments>>,
      canonicalRoot: string
    try {
      await mkdir(this.config.documentsPath, { recursive: true, mode: 0o700 })
      canonicalRoot = await realpath(this.config.documentsPath)
      const prepared = await documentIntents(this.config.documentsPath)
      captures = prepared.captures
      catalog = await catalogDocuments(this.config.documentsPath, prepared.managedPaths)
      catalog.failures.push(...prepared.failures)
    } catch (error) {
      this.documentSync = 'failed'
      this.changes.emit('changed')
      throw new RemoteError(
        'library/file',
        'Captured document indexing failed; URL bookmarks remain available and indexing can be retried',
        {},
        { cause: error },
      )
    }
    const outcome = await this.database.transaction(async (manager) => {
      const raw: unknown = await manager.query('SELECT id, body_json FROM library_item')
      const allRecords = z.array(z.object({ id: z.string(), body_json: z.string() })).parse(raw)
      const existing = new Set(allRecords.map(row => row.id))
      const registeredPaths = new Set(
        allRecords.flatMap((row) => {
          const path = itemSchema.parse(JSON.parse(row.body_json)).markdownPath
          return path ? [path, join(canonicalRoot, relative(this.config.documentsPath, path))] : []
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
            event: this.event('documentSaved', item, commandId),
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
        await this.writeItem(manager, item)
        const receipt = result(itemUri(item), item.revision, { id: item.id })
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
    const changed = this.documentSync === 'failed'
    this.documentSync = outcome.skipped ? 'failed' : 'ready'
    for (const failure of catalog.failures)
      this.ctx.logger.error(
        new RemoteError('library/file', `Document indexing failed for ${failure.path}`, {}, { cause: failure.error }),
      )
    if (outcome.imported || changed || outcome.skipped) this.changes.emit('changed')
    return outcome
  }
  private event(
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
      source: { uri: itemUri(item), revision: item.revision },
    }
  }

  private async mutate(
    manager: EntityManager,
    command: T.LibraryCommand,
    commandId: T.LibraryCommandId,
    events: T.LibraryDomainEvent[],
  ): Promise<T.LibraryCommandResult> {
    const items = await readRecords(manager, 'library_item', itemSchema)
    const folders = await readRecords(manager, 'library_folder', folderSchema)
    const now = new Date().toISOString()
    const requireFolder = (id: T.LibraryFolderId | null | undefined): T.LibraryFailure | null =>
      id && !folders.some(folder => folder.id === id) ? rejected('folderMissing') : null
    switch (command.kind) {
      case 'linkDocument': {
        const item = items.find(value => value.id === command.id && value.kind === 'bookmark')
        if (!item) return { status: 'notFound', id: command.id }
        const conflict = versionIssue(command.expectedRevision, item.revision)
        if (conflict) return conflict
        const selected = command.document
          ? items.find(value => value.id === command.document?.id && value.kind === 'document')
          : null
        if (command.document && !selected) return { status: 'notFound', id: command.document.id }
        if (selected && command.document) {
          const stale = versionIssue(command.document.expectedRevision, selected.revision)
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
        await this.writeItem(manager, next)
        events.push(this.event('bookmarkUpdated', next, commandId))
        return result(itemUri(next), next.revision, { id: next.id })
      }

      case 'saveUrlBookmark':
        return this.mutate(
          manager,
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
          url = webUrl(input.url)
        const invalid =
          titleIssue(title) ?? (url === null ? rejected('invalidUrl') : null) ?? requireFolder(input.folderId)
        if (invalid || url === null) return invalid ?? rejected('invalidUrl')
        const existing = queryItems(
          items.filter(item => item.kind === 'bookmark' && item.url === url),
          folders,
          {},
        )[0]
        if (existing && command.duplicate !== 'saveAs')
          return command.duplicate === 'keepExisting'
            ? {
              status: 'noop',
              resource: { uri: itemUri(existing), revision: existing.revision },
              output: { id: existing.id },
            }
            : { status: 'rejected', code: 'duplicateUrl', existingId: existing.id }
        const item: T.LibraryItem = {
          id: brandString<T.LibraryItemId>(`library-item-${identity(commandId)}`),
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
        await this.writeItem(manager, item)
        events.push(this.event('bookmarkCreated', item, commandId))
        return result(itemUri(item), item.revision, { id: item.id })
      }
      case 'updateBookmark': {
        const item = items.find(value => value.id === command.id && value.kind === 'bookmark')
        if (!item) return { status: 'notFound', id: command.id }
        const stale = versionIssue(command.expectedRevision, item.revision)
        if (stale) return stale
        const input = command.input,
          title = input.title === undefined ? item.title : input.title.trim()
        const url = input.url === undefined ? item.url : webUrl(input.url)
        const invalid =
          titleIssue(title) ?? (url === null ? rejected('invalidUrl') : null) ?? requireFolder(input.folderId)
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
        await this.writeItem(manager, next)
        events.push(this.event('bookmarkUpdated', next, commandId))
        return result(itemUri(next), next.revision, { id: next.id })
      }
      case 'deleteItem': {
        const item = items.find(value => value.id === command.id)
        if (!item) return { status: 'notFound', id: command.id }
        const stale = versionIssue(command.expectedRevision, item.revision)
        if (stale) return stale
        const next = { ...item, revision: item.revision + 1, updatedAt: now }
        await this.writeItem(manager, next)
        await manager.query('UPDATE library_item SET deleted = 1 WHERE id = ?', [item.id])
        if (item.kind === 'bookmark') events.push(this.event('bookmarkDeleted', next, commandId))
        return result(itemUri(item), next.revision, { id: item.id })
      }
      case 'createFolder':
      case 'updateFolder': {
        const current = command.kind === 'updateFolder' ? folders.find(value => value.id === command.id) : null
        if (command.kind === 'updateFolder' && !current) return { status: 'notFound', id: command.id }
        if (command.kind === 'updateFolder' && current) {
          const stale = versionIssue(command.expectedRevision, current.revision)
          if (stale) return stale
        }
        const title = command.name.trim(),
          parentId = command.parentId === undefined ? (current?.parentId ?? null) : command.parentId
        const invalid = titleIssue(title) ?? requireFolder(parentId)
        if (invalid) return invalid
        if (current && parentId && descendantIds(folders, current.id).has(parentId)) return rejected('folderCycle')
        const folder: T.LibraryFolder = {
          id: current?.id ?? brandString<T.LibraryFolderId>(`library-folder-${identity(commandId)}`),
          name: title,
          parentId,
          revision: (current?.revision ?? 0) + 1,
          createdAt: current?.createdAt ?? now,
          updatedAt: now,
        }
        await this.writeFolder(manager, folder)
        return result(`tn://library/folders/${folder.id}`, folder.revision, { id: folder.id })
      }
      case 'deleteFolder': {
        const folder = folders.find(value => value.id === command.id)
        if (!folder) return { status: 'notFound', id: command.id }
        const stale = versionIssue(command.expectedRevision, folder.revision)
        if (stale) return stale
        const descendants = descendantIds(folders, folder.id)
        for (const item of items)
          if (item.folderId && descendants.has(item.folderId))
            await this.writeItem(manager, { ...item, folderId: null, revision: item.revision + 1, updatedAt: now })
        for (const id of descendants) await manager.query('UPDATE library_folder SET deleted = 1 WHERE id = ?', [id])
        return result(`tn://library/folders/${folder.id}`, folder.revision + 1, {
          id: folder.id,
          affected: descendants.size,
        })
      }
      case 'batch': {
        if (
          !command.items.length ||
          command.items.length > this.config.maxBatchItems ||
          new Set(command.items.map(value => value.id)).size !== command.items.length
        )
          return rejected('invalidBatch')
        if (command.action === 'move') {
          const invalid = requireFolder(command.folderId)
          if (invalid) return invalid
        }
        const selected: T.LibraryItem[] = []
        for (const selection of command.items) {
          const item = items.find(value => value.id === selection.id && value.kind === selection.kind)
          if (!item) return { status: 'notFound', id: selection.id }
          const stale = versionIssue(selection.expectedRevision, item.revision)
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
          await this.writeItem(manager, next)
          if (command.action === 'delete')
            await manager.query('UPDATE library_item SET deleted = 1 WHERE id = ?', [item.id])
          if (item.kind === 'bookmark')
            events.push(
              this.event(command.action === 'delete' ? 'bookmarkDeleted' : 'bookmarkUpdated', next, commandId),
            )
        }
        return result(`tn://library/batches/${identity(commandId)}`, 1, { affected: selected.length })
      }
      case 'renameDocument':
      case 'renameVideo': {
        const kind = command.kind === 'renameDocument' ? 'document' : 'video'
        const item = items.find(value => value.id === command.id && value.kind === kind)
        if (!item) return { status: 'notFound', id: command.id }
        const invalid = versionIssue(command.expectedRevision, item.revision) ?? titleIssue(command.title)
        if (invalid) return invalid
        const next = { ...item, title: command.title.trim(), revision: item.revision + 1, updatedAt: now }
        await this.writeItem(manager, next)
        return result(itemUri(next), next.revision, { id: next.id })
      }
      case 'saveDocument': {
        const document = command.document,
          title = command.title?.trim() || document.title?.trim() || ''
        const invalid = titleIssue(title) ?? requireFolder(command.folderId)
        if (invalid) return invalid
        const rule = libraryExtractionRule(document.url)
        if (
          !rule ||
          rule.loginRequired ||
          rule.id !== document.ruleId ||
          document.status !== 'ok' ||
          !document.contentMarkdown?.trim()
        )
          return rejected('invalidDocument')
        const capture = prepareCaptureAssets({ ...document, title }, command.assets ?? [], this.config)
        if (capture.status === 'rejected') return rejected(capture.code)
        const markdown = toLibraryMarkdown(capture.document)
        if (Buffer.byteLength(markdown, 'utf8') > this.config.maxDocumentBytes) return rejected('documentTooLarge')
        if (
          Buffer.byteLength(markdown, 'utf8') + capture.assets.reduce((sum, asset) => sum + asset.bytes.length, 0) >
          this.config.maxCaptureBytes
        )
          return rejected('documentTooLarge')
        const id = brandString<T.LibraryItemId>(`library-item-${identity(commandId)}`),
          articleDir = join(this.config.documentsPath, id),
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
        const event = this.event('documentSaved', item, commandId)
        let prepared: Awaited<ReturnType<typeof prepareDocument>>
        try {
          prepared = await prepareDocument(
            this.config.documentsPath,
            {
              version: 1,
              commandId,
              commandHash: fingerprint(command),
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
        if (prepared.status === 'collision') return rejected('idempotencyCollision')
        await this.writeItem(manager, prepared.intent.item)
        events.push(prepared.intent.event)
        return result(itemUri(item), 1, { id })
      }
      default:
        return assertNever(command)
    }
  }
}
export default TrueNorthLibrary
