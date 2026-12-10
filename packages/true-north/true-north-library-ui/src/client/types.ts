/** Domain callbacks injected into the native Library presentation. */
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  LibraryCommand,
  LibraryCommandId,
  LibraryCommandResult,
  LibraryDocumentContent,
  LibraryDocumentImagesResult,
  LibraryDocumentOpenResult,
  LibraryDocumentSyncResult,
  LibraryItemId,
  LibrarySnapshot,
} from '@deepseek-ai/dsh-true-north-library/types'

/** The owning plugin binds generated Remote methods; components receive JSON and callbacks. */
export interface LibraryActions {
  /** Return to the built-in plugin directory without applying a command. */
  backToPlugins: () => void
  openBrowser: (url: string) => boolean
  execute: (command: LibraryCommand, id: LibraryCommandId) => Promise<RemoteResult<LibraryCommandResult>>
  sync: () => Promise<RemoteResult<LibraryDocumentSyncResult>>
  document: (id: LibraryItemId) => Promise<RemoteResult<LibraryDocumentContent>>
  documentImages: (
    id: LibraryItemId,
    revision: number,
    contentHash: string,
    signal: AbortSignal,
  ) => Promise<RemoteResult<LibraryDocumentImagesResult>>
  openDocument: (id: LibraryItemId, reveal: boolean) => Promise<RemoteResult<LibraryDocumentOpenResult>>
  openVideo: (id: LibraryItemId, reveal: boolean) => Promise<RemoteResult<LibraryDocumentOpenResult>>
  current: () => Promise<RemoteResult<LibrarySnapshot>>
}
