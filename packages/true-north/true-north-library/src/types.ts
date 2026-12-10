/** Personal bookmarks, managed documents and revision-checked organization. */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Identity of a bookmark or managed artifact. */
export type LibraryItemId = Branded<'TrueNorthLibraryItemId'>
/** Identity of a folder in the personal library. */
export type LibraryFolderId = Branded<'TrueNorthLibraryFolderId'>
/** Stable identity for exactly one reviewed mutation. */
export type LibraryCommandId = Branded<'TrueNorthLibraryCommandId'>
/** Identity of a committed library event. */
export type LibraryEventId = Branded<'TrueNorthLibraryEventId'>
/** Content collections share folders and batch selection. */
export type LibraryKind = 'bookmark' | 'document' | 'video'
/** Availability of the associated managed artifact. */
export type LibraryFileStatus = 'ok' | 'missing' | 'unreadable' | 'pending'

/** Common record metadata; revision increments after every stored edit. */
export interface LibraryRecord {
  revision: number
  createdAt: string
  updatedAt: string
}
/** Nested organization independent of bookmarked URLs and document files. */
export interface LibraryFolder extends LibraryRecord {
  id: LibraryFolderId
  name: string
  parentId: LibraryFolderId | null
}
/** Verified metadata for a complete managed MP4. */
export interface LibraryVideoMetadata {
  byteLength: number
  durationMs: number
  sha256: string
}
/** Private Desktop Host input for a completed MP4 in a Desktop-owned staging directory. */
export interface LibraryStagedVideo extends LibraryVideoMetadata {
  path: string
  sourceUrl: string
  capturedAt: string
}
/** Editable metadata confirmed by the user before a private video import. */
export interface LibraryVideoReview {
  title: string
  folderId: LibraryFolderId | null
}
/** Item metadata including the verified video facts for video records. */
export interface LibraryItem extends LibraryRecord {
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
/** Title omission is accepted only by the URL-only save path. */
export interface BookmarkInput {
  title: string
  url: string
  excerpt?: string
  tags?: string[]
  folderId?: LibraryFolderId | null
}
/** Explicitly reviewed metadata; omission keeps the current field value. */
export interface BookmarkPatch {
  title?: string
  url?: string
  excerpt?: string
  tags?: string[]
  folderId?: LibraryFolderId | null
}
/** Browser article extraction rule selected from the source URL. */
export type LibraryExtractionRuleId = 'zhihu-question' | 'zhihu-daily' | 'generic'
/** Captured article value returned by the read-only browser bridge. */
export interface LibraryExtractedDocument {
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
/** An image read by the authenticated browser owner; no local path is accepted. */
export interface LibraryCaptureAsset {
  url: string
  mimeType: string
  base64: string
}
/** Read-only DOM adapter; the browser owner supplies and scopes its evaluation. */
export interface LibraryExtractPage {
  evaluate<T, A>(pageFunction: (arg: A) => T | Promise<T>, arg: A): Promise<T>
}
/** Exact record versions selected for one atomic operation. */
export interface LibrarySelection {
  id: LibraryItemId
  kind: LibraryKind
  expectedRevision: number
}
/** Folder omission includes all folders; null means unfiled items; an id includes descendants. */
export interface LibraryQuery {
  keyword?: string
  kind?: LibraryKind
  folderId?: LibraryFolderId | null
}
/** Consistent committed metadata and deployment limits used by native forms. */
export interface LibrarySnapshot {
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
/** Bounded metadata page used by tool reads and resource pickers. */
export interface LibraryItemPage {
  items: LibraryItem[]
  total: number
  offset: number
  nextOffset: number | null
}
/** All writes share transaction, optimistic-version and retry semantics. */
export type LibraryCommand =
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

/** Validation and admission failures guarantee no library changes or receipt commit. */
export type LibraryRejectionCode =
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
/** Explicit no-write outcomes leave the reviewed input safe to revise. */
export type LibraryFailure =
  | { status: 'rejected'; code: LibraryRejectionCode; existingId?: LibraryItemId }
  | { status: 'notFound'; id: LibraryItemId | LibraryFolderId }
  | { status: 'conflict'; expectedRevision: number; actualRevision: number }
/** One committed result retained with its command identity. */
export interface LibraryReceipt {
  status: 'applied' | 'noop'
  resource: { uri: string; revision: number }
  output: { id?: LibraryItemId | LibraryFolderId; affected?: number }
}
/** Mutation result shared by forms, human confirmation and Workflow adapters. */
export type LibraryCommandResult = LibraryReceipt | LibraryFailure
/** Committed library facts awaiting or acknowledging durable Workflow delivery. */
export interface LibraryDomainEvent {
  id: LibraryEventId
  commandId: LibraryCommandId
  localId: 'bookmarkCreated' | 'bookmarkUpdated' | 'bookmarkDeleted' | 'documentSaved'
  occurredAt: string
  payload: { entityId: LibraryItemId; title: string }
  source: { uri: string; revision: number }
}
/** Document or linked bookmark body; contentHash identifies its exact Markdown bytes with SHA-256. */
export type LibraryDocumentContent =
  | { status: 'ready'; item: LibraryItem; markdown: string; contentHash: string }
  | { status: 'notFound' }
  | { status: 'unavailable'; reason: 'missing' | 'unreadable' | 'tooLarge' }
/** Raster formats accepted by the existing capture signature validator. */
export type LibraryImageMediaType = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp' | 'image/avif'
/** One current Markdown image; unsafe or unreadable references remain visible without returning bytes. */
export type LibraryDocumentImage =
  | { status: 'ready'; path: string; mediaType: LibraryImageMediaType; data: Uint8Array }
  | {
    status: 'unavailable'
    path: string
    reason: 'missing' | 'unreadable' | 'unsafePath' | 'unsupported' | 'tooLarge' | 'notDeclared' | 'changed'
  }
/** A bounded read tied to the exact document metadata revision and Markdown content returned to the reader. */
export type LibraryDocumentImagesResult =
  | { status: 'ready'; images: LibraryDocumentImage[]; omitted: number }
  | { status: 'notFound' }
  | { status: 'conflict'; actualRevision: number }
  | { status: 'unavailable'; reason: 'missing' | 'unreadable' | 'unsafePath' | 'tooLarge' | 'changed' }
/** A complete scan never reintroduces a soft-deleted document or overwrites edited metadata. */
export interface LibraryDocumentSyncResult {
  available: true
  imported: number
  missing: number
  skipped: number
}
/** Outcome of native opening or revealing a registered Library artifact. */
export type LibraryDocumentOpenResult =
  | { status: 'opened' | 'revealed' }
  | { status: 'unavailable'; reason: 'unsupported' | 'notFound' | 'missing' }

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Database and managed document paths must be absolute. */
    'library/configuration': Record<string, never>
    /** SQLite state could not be read or committed; the response does not establish a write outcome. */
    'library/storage': Record<string, never>
    /** The library is stopping and rejects new operations. */
    'library/unavailable': Record<string, never>
    /** A managed artifact could not be read or prepared. */
    'library/file': Record<string, never>
  }
}
