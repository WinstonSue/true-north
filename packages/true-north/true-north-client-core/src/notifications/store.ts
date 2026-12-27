/** Root-scoped navigation and unchanged inbox retries survive panel changes. */
import { defineStore, type StoreHandle } from '@deepseek-ai/dsh-client-store'
import type { NotificationCommand, NotificationCommandId } from '@deepseek-ai/dsh-true-north-notifications/types'

/** User-reviewed ids and input are retained after transport uncertainty. */
export interface InboxRequest { command: NotificationCommand; id: NotificationCommandId }
/** The store contains navigation and user intent; notification data belongs to resources. */
export interface InboxUiState { offset: number; refresh: number; request: InboxRequest | null; busy: boolean; failed: boolean }
type InboxActions = {
  page: (draft: InboxUiState, offset: number) => void
  refresh: (draft: InboxUiState) => void
  begin: (draft: InboxUiState, request: InboxRequest) => void
  uncertain: (draft: InboxUiState) => void
  settled: (draft: InboxUiState) => void
}
/**
 * Declare one renderer-owned inbox store.
 * @returns handle shared by the main-panel registration.
 */
export function createInboxStore(): StoreHandle<InboxUiState, InboxActions> {
  return defineStore({ init: (): InboxUiState => ({ offset: 0, refresh: 0, request: null, busy: false, failed: false }), actions: {
    page: (draft, offset: number) => { if (!draft.request) draft.offset = offset },
    refresh: (draft) => { draft.refresh++ },
    begin: (draft, request: InboxRequest) => { draft.request = request; draft.busy = true; draft.failed = false },
    uncertain: (draft) => { draft.busy = false; draft.failed = true },
    settled: (draft) => { draft.request = null; draft.busy = false; draft.failed = false; draft.refresh++ },
  } })
}
