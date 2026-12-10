/** Root-owned review survives Browser removal and preserves unknown save identities. */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { BrowserReadId, BrowserReadSource } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import type { LibraryCommand, LibraryCommandId } from '@deepseek-ai/dsh-true-north-library/types'
import type { LibraryBrowserCapture } from '../types.ts'
import type { CaptureLocaleKey } from './locales.ts'

/** Explicitly reviewed snapshot with a stable future save identity. */
export interface CaptureReview { id: BrowserReadId; source: BrowserReadSource; value: LibraryBrowserCapture; commandId: LibraryCommandId }
/** An admitted save is immutable until its exact result is known. */
export interface CaptureSave { id: LibraryCommandId; command: Extract<LibraryCommand, { kind: 'saveDocument' }> }
interface State {
  reading: BrowserReadId | null
  review: CaptureReview | null
  pending: CaptureSave | null
  saving: boolean
  savedUri: string | null
  notice: CaptureLocaleKey | null
}
const actions = {
  start: (state: State, id: BrowserReadId) => {
    if (state.review || state.reading || state.pending) return
    state.reading = id
    state.notice = null
  },
  received: (state: State, review: CaptureReview) => {
    if (state.reading !== review.id) return
    state.reading = null
    state.review = review
    state.notice = null
    state.savedUri = null
  },
  stopped: (state: State, id: BrowserReadId, notice: CaptureLocaleKey | null) => {
    if (state.reading !== id) return
    state.reading = null
    state.notice = notice
  },
  discard: (state: State) => {
    if (state.pending || state.saving) return
    state.review = null
    state.savedUri = null
    state.notice = null
  },
  submitting: (state: State, pending: CaptureSave) => {
    if (state.review?.commandId !== pending.id || state.savedUri) return
    state.pending ??= pending
    state.saving = true
    state.notice = null
  },
  failed: (state: State, id: LibraryCommandId, notice: CaptureLocaleKey, known: boolean) => {
    if (state.pending?.id !== id) return
    state.saving = false
    state.notice = notice
    if (known) state.pending = null
  },
  saved: (state: State, id: LibraryCommandId, uri: string) => {
    if (state.pending?.id !== id) return
    state.pending = null
    state.saving = false
    state.savedUri = uri
    state.notice = 'saved'
  },
  opened: (state: State, uri: string) => {
    if (state.savedUri !== uri) return
    state.review = null
    state.savedUri = null
    state.notice = null
  },
  navigationFailed: (state: State, uri: string) => { if (state.savedUri === uri) state.notice = 'navigation' },
}
/**
 * Declare the root review shared by toolbar actions and the single review page.
 * @returns a native store handle; only the registry creates its instance.
 */
export function createCaptureStore(): EngineStoreHandle<State, typeof actions> {
  return defineStore({
    init: (): State => ({ reading: null, review: null, pending: null, saving: false, savedUri: null, notice: null }), actions,
  })
}
/** Framework-generated root selectors and complete review mutation actions. */
export type CaptureStoreProps = PropsStore<ReturnType<typeof createCaptureStore>>
