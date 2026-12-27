/** Renderer-owned navigation, exact review selections and uncertain submission identities. */
import { defineStore, type EngineStoreHandle, type PropsStore } from '@deepseek-ai/dsh-client-store'
import type {
  LibraryCommand,
  LibraryCommandId,
  LibraryFolder,
  LibraryFolderId,
  LibraryItem,
  LibraryItemId,
  LibraryKind,
  LibrarySelection,
} from '@deepseek-ai/dsh-true-north-library/types'
import type { LibraryLocaleKey } from './locales.ts'

/** An editor carries the source version the user explicitly opened. */
export type LibraryEditor =
  | {
    kind: 'bookmark'
    id: LibraryCommandId
    record: LibraryItem | null
    title: string
    url: string
    excerpt: string
    tags: string
    folderId: LibraryFolderId | null
  }
  | {
    kind: 'folder'
    id: LibraryCommandId
    record: LibraryFolder | null
    name: string
    parentId: LibraryFolderId | null
  }
  | { kind: 'rename'; id: LibraryCommandId; record: LibraryItem; title: string }
  | {
    kind: 'linkDocument'
    id: LibraryCommandId
    record: LibraryItem
    documents: LibraryItem[]
    documentId: LibraryItemId | null
    ready: boolean
  }
  | { kind: 'move'; id: LibraryCommandId; selection: LibrarySelection[]; folderId: LibraryFolderId | null }
  | { kind: 'delete'; id: LibraryCommandId; selection: LibrarySelection[] }
  | { kind: 'deleteFolder'; id: LibraryCommandId; record: LibraryFolder }
interface State {
  folder: 'all' | 'unfiled' | LibraryFolderId
  located: LibraryItemId | null
  kind: 'all' | LibraryKind
  keyword: string
  selection: LibrarySelection[]
  editor: LibraryEditor | null
  pending: { id: LibraryCommandId; command: LibraryCommand } | null
  busy: boolean
  notice: LibraryLocaleKey | null
  refresh: number
}
const actions = {
  locate: (
    state: State,
    target: { folder: 'all' | LibraryFolderId; kind: 'all' | LibraryKind; itemId: LibraryItemId | null },
  ) => {
    state.folder = target.folder
    state.kind = target.kind
    state.keyword = ''
    state.located = target.itemId
    state.refresh++
  },
  filter: (state: State, filter: Pick<State, 'folder' | 'kind' | 'keyword'>) => {
    Object.assign(state, filter)
    state.located = null
    state.selection = []
  },
  select: (state: State, selection: LibrarySelection[]) => {
    state.selection = selection
  },
  open: (state: State, editor: LibraryEditor) => {
    if (!state.pending) {
      state.editor = editor
      state.notice = null
    }
  },
  edit: (state: State, editor: LibraryEditor) => {
    if (!state.pending && state.editor?.id === editor.id) state.editor = editor
  },
  close: (state: State) => {
    if (!state.pending) {
      state.editor = null
      state.notice = null
    }
  },
  submit: (state: State, submission: { id: LibraryCommandId; command: LibraryCommand }) => {
    state.pending ??= submission
    state.busy = true
    state.notice = null
  },
  failed: (state: State, id: LibraryCommandId, notice: LibraryLocaleKey, uncertain: boolean) => {
    if (state.pending?.id !== id) return
    state.busy = false
    state.notice = notice
    if (!uncertain) state.pending = null
  },
  committed: (state: State, id: LibraryCommandId, notice: LibraryLocaleKey) => {
    if (state.pending?.id !== id) return
    state.pending = null
    state.busy = false
    state.editor = null
    state.selection = []
    state.notice = notice
    state.refresh++
  },
  notice: (state: State, notice: LibraryLocaleKey | null) => {
    state.notice = notice
  },
  refresh: (state: State) => {
    state.refresh++
  },
}
/**
 * Declare retained Library navigation, drafts and unfinished command identities.
 * @returns one native entry-owned store; pending command identities survive entry remounts.
 */
export function createLibraryStore(): EngineStoreHandle<State, typeof actions> {
  return defineStore({
    init: (): State => ({
      folder: 'all',
      located: null,
      kind: 'all',
      keyword: '',
      selection: [],
      editor: null,
      pending: null,
      busy: false,
      notice: null,
      refresh: 0,
    }),
    actions,
  })
}
/** Framework-derived selector and mutation seats. */
export type LibraryStoreProps = PropsStore<ReturnType<typeof createLibraryStore>>
