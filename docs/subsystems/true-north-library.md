# Library

English | [中文](true-north-library.zh.md)

Personal bookmarks, nested folders, managed captures, manually added Markdown documents and offline videos. The [package reference](../../packages/true-north/true-north-library/README.md) owns configuration, file retention and extraction rules.

Declarations retain their original JSDoc; [`verify-type-equiv`](../development.md#documenting-types-verbatim-ts-type-equiv) checks them against source.

- [Types](#types)
- [Cordis API](#cordis-surface)

<a id="types"></a>
## Types

### `LibraryItemId`

```ts type-equiv
/** Identity of a bookmark or managed artifact. */
type LibraryItemId = Branded<'TrueNorthLibraryItemId'>
```

### `LibraryFolderId`

```ts type-equiv
/** Identity of a folder in the personal library. */
type LibraryFolderId = Branded<'TrueNorthLibraryFolderId'>
```

### `LibraryCommandId`

```ts type-equiv
/** Stable identity for exactly one reviewed mutation. */
type LibraryCommandId = Branded<'TrueNorthLibraryCommandId'>
```

### `LibraryEventId`

```ts type-equiv
/** Identity of a committed library event. */
type LibraryEventId = Branded<'TrueNorthLibraryEventId'>
```

### `LibraryKind`

```ts type-equiv
/** Content collections share folders and batch selection. */
type LibraryKind = 'bookmark' | 'document' | 'video'
```

### `LibraryFileStatus`

```ts type-equiv
/** Availability of the associated managed artifact. */
type LibraryFileStatus = 'ok' | 'missing' | 'unreadable' | 'pending'
```

### `LibraryRecord`

```ts type-equiv
/** Common record metadata; revision increments after every stored edit. */
interface LibraryRecord {
  revision: number
  createdAt: string
  updatedAt: string
}
```

### `LibraryFolder`

```ts type-equiv
/** Nested organization independent of bookmarked URLs and document files. */
interface LibraryFolder extends LibraryRecord {
  id: LibraryFolderId
  name: string
  parentId: LibraryFolderId | null
}
```

### `LibraryVideoMetadata`

```ts type-equiv
/** Verified metadata for a complete managed MP4. */
interface LibraryVideoMetadata {
  byteLength: number
  durationMs: number
  sha256: string
}
```

### `LibraryStagedVideo`

```ts type-equiv
/** Private Desktop Host input for a completed MP4 in a Desktop-owned staging directory. */
interface LibraryStagedVideo extends LibraryVideoMetadata {
  path: string
  sourceUrl: string
  capturedAt: string
}
```

### `LibraryVideoReview`

```ts type-equiv
/** Editable metadata confirmed by the user before a private video import. */
interface LibraryVideoReview {
  title: string
  folderId: LibraryFolderId | null
}
```

### `LibraryItem`

```ts type-equiv
/** Item metadata including the verified video facts for video records. */
interface LibraryItem extends LibraryRecord {
  id: LibraryItemId
  kind: LibraryKind
  title: string
  url: string | null
  excerpt: string
  tags: string[]
  folderId: LibraryFolderId | null
  savedAt: string
  markdownPath: string | null
  articleDir: string | null
  fileStatus: LibraryFileStatus
  author: string | null
  publishedTime: string | null
  video?: LibraryVideoMetadata
}
```

### `BookmarkInput`

```ts type-equiv
/** Title omission is accepted only by the URL-only save path. */
interface BookmarkInput {
  title: string
  url: string
  excerpt?: string
  tags?: string[]
  folderId?: LibraryFolderId | null
}
```

### `BookmarkPatch`

```ts type-equiv
/** Explicitly reviewed metadata; omission keeps the current field value. */
interface BookmarkPatch {
  title?: string
  url?: string
  excerpt?: string
  tags?: string[]
  folderId?: LibraryFolderId | null
}
```

### `LibraryExtractionRuleId`

```ts type-equiv
/** Browser article extraction rule selected from the source URL. */
type LibraryExtractionRuleId = 'zhihu-question' | 'zhihu-daily' | 'generic'
```

### `LibraryExtractedDocument`

```ts type-equiv
/** Captured article value returned by the read-only browser bridge. */
interface LibraryExtractedDocument {
  schemaVersion: '1.0'
  url: string
  ruleId: LibraryExtractionRuleId
  title: string | null
  author: string | null
  publishedTime: string | null
  contentMarkdown: string | null
  images: string[]
  status: 'ok' | 'blocked' | 'empty' | 'partial'
  reasonCode: 'login_required' | 'risk_blocked' | null
}
```

### `LibraryCaptureAsset`

```ts type-equiv
/** An image read by the authenticated browser owner; no local path is accepted. */
interface LibraryCaptureAsset {
  url: string
  mimeType: string
  base64: string
}
```

### `LibraryExtractPage`

```ts type-equiv
/** Read-only DOM adapter; the browser owner supplies and scopes its evaluation. */
interface LibraryExtractPage {
  evaluate<T, A>(pageFunction: (arg: A) => T | Promise<T>, arg: A): Promise<T>
}
```

### `LibrarySelection`

```ts type-equiv
/** Exact record versions selected for one atomic operation. */
interface LibrarySelection {
  id: LibraryItemId
  kind: LibraryKind
  expectedRevision: number
}
```

### `LibraryQuery`

```ts type-equiv
/** Folder omission includes all folders; null means unfiled items; an id includes descendants. */
interface LibraryQuery {
  keyword?: string
  kind?: LibraryKind
  folderId?: LibraryFolderId | null
}
```

### `LibrarySnapshot`

```ts type-equiv
/** Consistent committed metadata and deployment limits used by native forms. */
interface LibrarySnapshot {
  folders: LibraryFolder[]
  items: LibraryItem[]
  documentSync: 'ready' | 'failed'
  limits: {
    maxBatchItems: number
    maxDocumentBytes: number
    maxCaptureBytes: number
    maxCaptureAssets: number
    canOpenDocuments: boolean
  }
}
```

### `LibraryItemPage`

```ts type-equiv
/** Bounded metadata page used by tool reads and resource pickers. */
interface LibraryItemPage {
  items: LibraryItem[]
  total: number
  offset: number
  nextOffset: number | null
}
```

### `LibraryCommand`

```ts type-equiv
/** All writes share transaction, optimistic-version and retry semantics. */
type LibraryCommand =
  | { kind: 'createBookmark'; input: BookmarkInput; duplicate?: 'reject' | 'saveAs' | 'keepExisting' }
  | { kind: 'saveUrlBookmark'; url: string; title?: string; folderId?: LibraryFolderId | null }
  | { kind: 'updateBookmark'; id: LibraryItemId; expectedRevision: number; input: BookmarkPatch }
  | {
    kind: 'linkDocument'
    id: LibraryItemId
    expectedRevision: number
    document: { id: LibraryItemId; expectedRevision: number } | null
  }
  | { kind: 'deleteItem'; id: LibraryItemId; expectedRevision: number }
  | { kind: 'createFolder'; name: string; parentId?: LibraryFolderId | null }
  | {
    kind: 'updateFolder'
    id: LibraryFolderId
    expectedRevision: number
    name: string
    parentId?: LibraryFolderId | null
  }
  | { kind: 'deleteFolder'; id: LibraryFolderId; expectedRevision: number }
  | { kind: 'batch'; items: LibrarySelection[]; action: 'move' | 'delete'; folderId?: LibraryFolderId | null }
  | {
    kind: 'saveDocument'
    document: LibraryExtractedDocument
    assets?: LibraryCaptureAsset[]
    title?: string
    folderId?: LibraryFolderId | null
  }
  | { kind: 'renameDocument'; id: LibraryItemId; expectedRevision: number; title: string }
  | { kind: 'renameVideo'; id: LibraryItemId; expectedRevision: number; title: string }
```

### `LibraryRejectionCode`

```ts type-equiv
/** Validation and admission failures guarantee no library changes or receipt commit. */
type LibraryRejectionCode =
  | 'titleRequired'
  | 'invalidTitle'
  | 'invalidUrl'
  | 'duplicateUrl'
  | 'folderMissing'
  | 'folderCycle'
  | 'invalidBatch'
  | 'invalidSelection'
  | 'invalidDocument'
  | 'documentTooLarge'
  | 'idempotencyCollision'
```

### `LibraryFailure`

```ts type-equiv
/** Explicit no-write outcomes leave the reviewed input safe to revise. */
type LibraryFailure =
  | { status: 'rejected'; code: LibraryRejectionCode; existingId?: LibraryItemId }
  | { status: 'notFound'; id: LibraryItemId | LibraryFolderId }
  | { status: 'conflict'; expectedRevision: number; actualRevision: number }
```

### `LibraryReceipt`

```ts type-equiv
/** One committed result retained with its command identity. */
interface LibraryReceipt {
  status: 'applied' | 'noop'
  resource: { uri: string; revision: number }
  output: { id?: LibraryItemId | LibraryFolderId; affected?: number }
}
```

### `LibraryCommandResult`

```ts type-equiv
/** Mutation result shared by forms, human confirmation and Workflow adapters. */
type LibraryCommandResult = LibraryReceipt | LibraryFailure
```

### `LibraryDomainEvent`

```ts type-equiv
/** Committed library facts awaiting or acknowledging durable Workflow delivery. */
interface LibraryDomainEvent {
  id: LibraryEventId
  commandId: LibraryCommandId
  localId: 'bookmarkCreated' | 'bookmarkUpdated' | 'bookmarkDeleted' | 'documentSaved'
  occurredAt: string
  payload: { entityId: LibraryItemId; title: string }
  source: { uri: string; revision: number }
}
```

### `LibraryDocumentContent`

```ts type-equiv
/** Document or linked bookmark body; contentHash identifies its exact Markdown bytes with SHA-256. */
type LibraryDocumentContent =
  | { status: 'ready'; item: LibraryItem; markdown: string; contentHash: string }
  | { status: 'notFound' }
  | { status: 'unavailable'; reason: 'missing' | 'unreadable' | 'tooLarge' }
```

### `LibraryImageMediaType`

```ts type-equiv
/** Raster formats accepted by the existing capture signature validator. */
type LibraryImageMediaType = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp' | 'image/avif'
```

### `LibraryDocumentImage`

```ts type-equiv
/** One current Markdown image; unsafe or unreadable references remain visible without returning bytes. */
type LibraryDocumentImage =
  | { status: 'ready'; path: string; mediaType: LibraryImageMediaType; data: Uint8Array }
  | {
    status: 'unavailable'
    path: string
    reason: 'missing' | 'unreadable' | 'unsafePath' | 'unsupported' | 'tooLarge' | 'notDeclared' | 'changed'
  }
```

### `LibraryDocumentImagesResult`

```ts type-equiv
/** A bounded read tied to the exact document metadata revision and Markdown content returned to the reader. */
type LibraryDocumentImagesResult =
  | { status: 'ready'; images: LibraryDocumentImage[]; omitted: number }
  | { status: 'notFound' }
  | { status: 'conflict'; actualRevision: number }
  | { status: 'unavailable'; reason: 'missing' | 'unreadable' | 'unsafePath' | 'tooLarge' | 'changed' }
```

### `LibraryDocumentSyncResult`

```ts type-equiv
/** A complete scan never reintroduces a soft-deleted document or overwrites edited metadata. */
interface LibraryDocumentSyncResult {
  available: true
  imported: number
  missing: number
  skipped: number
}
```

### `LibraryDocumentOpenResult`

```ts type-equiv
/** Outcome of native opening or revealing a registered Library artifact. */
type LibraryDocumentOpenResult =
  | { status: 'opened' | 'revealed' }
  | { status: 'unavailable'; reason: 'unsupported' | 'notFound' | 'missing' }
```

### `LibraryExtractionRule`

```ts type-equiv
/** Selected article rule, optional readiness selector, and known login route. */
interface LibraryExtractionRule {
  id: LibraryExtractionRuleId
  waitFor: string | null
  loginRequired?: true
}
```

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxtruenorthlibrary--truenorthlibrary"></a>

### `ctx.trueNorthLibrary` — `TrueNorthLibrary`

Own every library write, its retry identity and its durable domain facts in one transaction.

```ts cordis-catalog
/**
 * Read one committed library view, including descendant folders when selected.
 * @param query - Omitted filters include all content; null folder means unfiled items.
 * @returns detached metadata and complete native-form limits.
 */
@Remote snapshot(query: T.LibraryQuery): Promise<T.LibrarySnapshot>

/**
 * Read one current bookmark or managed document without restoring deleted metadata.
 * @param id - Exact library item identity.
 * @returns detached current metadata or absence.
 */
@Remote item(id: T.LibraryItemId): Promise<T.LibraryItem | null>

/**
 * Find a current URL without modifying its title, excerpt, folder or document association.
 * @param url - Trimmed HTTP or HTTPS URL; invalid URLs have no match.
 * @returns the newest saved matching bookmark, or absence.
 */
@Remote findByUrl(url: string): Promise<T.LibraryItem | null>

/**
 * Read a bounded page for native resource pickers and model-facing reads.
 * @param query - Metadata filters with descendant-folder semantics.
 * @param offset - Nonnegative result offset.
 * @param limit - Positive result count selected by a validated consumer.
 * @returns current metadata with continuation and total count.
 */
async searchItems(query: T.LibraryQuery, offset: number, limit: number): Promise<T.LibraryItemPage>

/**
 * Read a document's committed Markdown; arbitrary paths never enter this API.
 * @param id - Exact document or locally linked bookmark identity.
 * @returns stored content or an explicit missing/unreadable artifact result.
 */
@Remote document(id: T.LibraryItemId): Promise<T.LibraryDocumentContent>

/**
 * Read only raster images authored by the exact currently previewed document or linked bookmark.
 * @param id - Current registered identity; filesystem paths are never accepted from the caller.
 * @param revision - Exact metadata revision returned with the Markdown preview.
 * @param contentHash - Exact Markdown byte hash from that same content response.
 * @param signal - Caller cancellation; admitted reads and handles drain before shutdown.
 * @returns bounded validated bytes, individual visible failures, or an unavailable/changed document result.
 */
@Remote documentImages( id: T.LibraryItemId, revision: number, contentHash: string, signal: AbortSignal, ): Promise<T.LibraryDocumentImagesResult>

/**
 * Register prepared captures and manually added Markdown once, retaining deleted identities and user metadata.
 * @returns imported, incomplete and skipped entry counts; missing registered files remain visible in snapshots.
 */
@Remote syncDocuments(): Promise<T.LibraryDocumentSyncResult>

/**
 * Open a managed document in its associated application or reveal it in the file manager.
 * @param id - Current document or linked bookmark identity; callers never supply a path.
 * @param reveal - True selects the file-manager action; false selects the associated application.
 * @param signal - Remote caller lifetime; service removal also cancels native work.
 * @returns accepted native action or an explicit unavailable decision.
 */
@Remote openDocument(id: T.LibraryItemId, reveal: boolean, signal: AbortSignal): Promise<T.LibraryDocumentOpenResult>

/**
 * Open or reveal the MP4 of a current Library video.
 * @param id - Registered video identity.
 * @param reveal - Select the file manager when true and the associated player otherwise.
 * @param signal - Remote caller lifetime.
 * @returns Native action or an explicit unavailable result.
 */
@Remote openVideo(id: T.LibraryItemId, reveal: boolean, signal: AbortSignal): Promise<T.LibraryDocumentOpenResult>

/**
 * Supply the acquisition budget to the Desktop Host control.
 * @returns Maximum complete video bytes that the current Library will import.
 */
videoByteLimit(): number

/**
 * Copy a verified Desktop-owned file and publish its approved Library record.
 * @param staged - Metadata and a file path admitted by the private Desktop Host control.
 * @param review - Exact user-confirmed title and folder.
 * @param commandId - Stable identity used for retries after an unknown outcome.
 * @returns A durable receipt or an explicit decision with no write.
 */
saveCapturedVideo( staged: T.LibraryStagedVideo, review: T.LibraryVideoReview, commandId: T.LibraryCommandId, ): Promise<T.LibraryCommandResult>

/**
 * Apply an exact reviewed command; successful retries return its original resource and output.
 * @param command - User-confirmed library mutation, including every reviewed record version.
 * @param commandId - Stable identity reused unchanged after an uncertain response.
 * @returns an atomic receipt or a no-write domain decision.
 */
@Remote execute(command: T.LibraryCommand, commandId: T.LibraryCommandId): Promise<T.LibraryCommandResult>

/**
 * Observe committed changes; delivery consumers remove their callback before releasing their worker.
 * @param listener - Coalescing wake-up callback which does not throw or perform synchronous business work.
 * @returns a disposer owned by the subscribing plugin.
 */
observeChanges(listener: () => void): () => void

/**
 * Read committed facts still awaiting durable delivery.
 * @param limit - Positive batch size from the delivery consumer's validated configuration.
 * @returns immutable event values ordered by commit insertion.
 */
pendingEvents(limit: number): Promise<T.LibraryDomainEvent[]>

/**
 * Acknowledge only an identity accepted by the durable consumer.
 * @param id - Exact committed library event identity.
 * @returns whether this operation acknowledged an outstanding fact.
 */
acknowledgeEvent(id: T.LibraryEventId): Promise<boolean>

/**
 * Stream committed views without owning a second metadata cache.
 * @param query - The same explicit filters as the unary snapshot.
 * @param signal - Remote observer lifetime.
 * @returns a baseline and complete views after committed mutations.
 */
@Remote({ mode: 'stream' }) async *watch(query: T.LibraryQuery, signal: AbortSignal): AsyncIterable<T.LibrarySnapshot>
```

Source: [`packages/true-north/true-north-library/src/index.ts`](../../packages/true-north/true-north-library/src/index.ts)
<!-- END GENERATED cordis-surface -->
