/** Instance-owned navigation, reviewed command retries and focus survive page changes. */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type * as G from '@deepseek-ai/dsh-true-north-growth/types'
import type { GrowthEditor } from './model.ts'
import type { GrowthLocaleKey } from './locales.ts'
import type { GrowthAssociationRequest, GrowthWorkflowDecision, GrowthWorkflowSelection } from './workflow.ts'

/** An unchanged request remains frozen after transport uncertainty. */
export interface GrowthRequest {
  command: G.GrowthCommand
  id: G.GrowthCommandId
  workflow?: GrowthWorkflowSelection
  decision?: GrowthWorkflowDecision
  domainReceipt?: G.GrowthReceipt
  association?: GrowthAssociationRequest
}
/** Focus state is shared by the page and shell overlay, without mirroring domain records. */
export interface GrowthTimer {
  id: G.GrowthCommandId
  durationSeconds: number
  visible: boolean
  startAt: number
  resumedAt: number | null
  elapsedMs: number
  source: G.GrowthTime['source']
  locked: boolean
  notes: string
  expanded: boolean
  request: GrowthRequest | null
  busy: boolean
  error: GrowthLocaleKey | null
}
/** Primary navigation tabs owned by the Growth page, including its standalone settings view. */
export type GrowthSection = G.GrowthCollection | 'settings'

/** Root-scoped UI state contains only navigation and unfinished user actions. */
export interface GrowthUiState {
  target: { collection: GrowthSection; id: string | null; request: number; reveal: boolean }
  editor: GrowthEditor | null
  request: GrowthRequest | null
  busy: boolean
  error: GrowthLocaleKey | null
  timer: GrowthTimer | null
  awaitingPending: G.GrowthId[]
}

/** Complete pure mutations bound to each renderer-owned Growth instance. */
type GrowthStoreMutations = {
  openTarget: (state: GrowthUiState, collection: GrowthSection, id?: string | null) => void
  selectRecord: (state: GrowthUiState, collection: G.GrowthCollection, id: string) => void
  edit: (state: GrowthUiState, editor: GrowthEditor | null) => void
  change: (state: GrowthUiState, editor: GrowthEditor) => void
  begin: (state: GrowthUiState, request: GrowthRequest) => void
  progress: (state: GrowthUiState, request: GrowthRequest) => void
  workflowBlocked: (state: GrowthUiState, request: GrowthRequest, error: GrowthLocaleKey) => void
  awaitPending: (state: GrowthUiState, id: G.GrowthId) => void
  pendingOpened: (state: GrowthUiState) => void
  settled: (state: GrowthUiState, result: G.GrowthCommandResult) => void
  uncertain: (state: GrowthUiState) => void
  invalid: (state: GrowthUiState, error: GrowthLocaleKey) => void
  startTimer: (
    state: GrowthUiState,
    source: G.GrowthTime['source'],
    locked: boolean,
    now: number,
    id: G.GrowthCommandId,
    run?: boolean,
  ) => void
  pauseTimer: (state: GrowthUiState, now: number) => void
  resumeTimer: (state: GrowthUiState, now: number) => void
  timerNotes: (state: GrowthUiState, notes: string) => void
  timerSource: (state: GrowthUiState, source: G.GrowthTime['source']) => void
  expandTimer: (state: GrowthUiState, expanded: boolean) => void
  closeTimer: (state: GrowthUiState) => void
  resetTimer: (state: GrowthUiState, now: number, id: G.GrowthCommandId) => void
  beginTimer: (state: GrowthUiState, request: GrowthRequest, now: number) => void
  settleTimer: (state: GrowthUiState, result: G.GrowthCommandResult, now: number, nextId: G.GrowthCommandId) => void
  uncertainTimer: (state: GrowthUiState) => void
}

/** Native store handle retaining the exact Growth view state and mutation signatures. */
export type GrowthUiStore = EngineStoreHandle<GrowthUiState, GrowthStoreMutations>

/**
 * Declare one owner for entity navigation, command retry identity and the floating timer.
 * @param focusDurationSeconds - Validated deployment duration frozen in each new timer.
 * @returns native renderer store handle; create one shared instance in the plugin registration.
 */
export function createGrowthUiStore(focusDurationSeconds: number): GrowthUiStore {
  return defineStore({
    init: (): GrowthUiState => ({
      target: { collection: 'todos', id: null, request: 0, reveal: false },
      editor: null,
      request: null,
      busy: false,
      error: null,
      timer: null,
      awaitingPending: [],
    }),
    actions: {
      openTarget: (d, collection: GrowthSection, id: string | null = null) => {
        d.target = { collection, id, request: d.target.request + 1, reveal: true }
      },
      selectRecord: (d, collection: G.GrowthCollection, id: string) => {
        d.target = { collection, id, request: d.target.request, reveal: false }
      },
      edit: (d, editor: GrowthEditor | null) => {
        if (!d.busy && !d.request) {
          d.editor = editor
          d.error = null
        }
      },
      change: (d, editor: GrowthEditor) => {
        if (!d.busy && !d.request) {
          d.editor = editor
          d.error = null
        }
      },
      begin: (d, request: GrowthRequest) => {
        if (!d.busy) {
          d.request = request
          d.busy = true
          d.error = null
        }
      },
      progress: (d, request: GrowthRequest) => {
        d.request = request
      },
      workflowBlocked: (d, request: GrowthRequest, error: GrowthLocaleKey) => {
        d.request = request
        d.busy = false
        d.error = error
      },
      awaitPending: (d, id: G.GrowthId) => {
        if (!d.awaitingPending.includes(id)) d.awaitingPending.push(id)
      },
      pendingOpened: (d) => {
        d.awaitingPending = []
      },
      settled: (d, result: G.GrowthCommandResult) => {
        d.busy = false
        d.request = null
        if ('output' in result) {
          d.editor = null
          d.error = null
        } else
          d.error = result.status === 'conflict' ? 'conflict' : result.status === 'notFound' ? 'missing' : result.code
      },
      uncertain: (d) => {
        d.busy = false
        d.error = 'saveFailed'
      },
      invalid: (d, error: GrowthLocaleKey) => {
        d.error = error
      },
      startTimer: (d, source: G.GrowthTime['source'], locked: boolean, now: number, id: G.GrowthCommandId, run = false) => {
        if (d.timer) {
          d.timer.visible = true
          if (d.timer.request || d.timer.busy) return
          const previous = d.timer.source
          if (d.timer.elapsedMs || d.timer.resumedAt !== null || d.timer.notes) {
            if (source.kind === 'none') return
            if (previous.kind !== source.kind || previous.id !== source.id) {
              d.error = 'focusOccupied'
              return
            }
          }
          if (run && d.timer.resumedAt === null && d.timer.elapsedMs < d.timer.durationSeconds * 1000)
            d.timer.resumedAt = now
          d.timer.source = source
          d.timer.locked = locked
        } else
          d.timer = {
            id,
            durationSeconds: focusDurationSeconds,
            visible: true,
            startAt: now,
            resumedAt: run ? now : null,
            elapsedMs: 0,
            source,
            locked,
            notes: '',
            expanded: false,
            request: null,
            busy: false,
            error: null,
          }
      },
      pauseTimer: (d, now: number) => {
        if (d.timer?.resumedAt !== null && d.timer) {
          d.timer.elapsedMs = Math.min(d.timer.durationSeconds * 1000, d.timer.elapsedMs + now - d.timer.resumedAt)
          d.timer.resumedAt = null
        }
      },
      resumeTimer: (d, now: number) => {
        if (
          d.timer &&
          !d.timer.request &&
          d.timer.resumedAt === null &&
          d.timer.elapsedMs < d.timer.durationSeconds * 1000
        )
          d.timer.resumedAt = now
      },
      timerNotes: (d, notes: string) => {
        if (d.timer && !d.timer.request) d.timer.notes = notes
      },
      timerSource: (d, source: G.GrowthTime['source']) => {
        if (d.timer && !d.timer.locked && !d.timer.request) d.timer.source = source
      },
      expandTimer: (d, expanded: boolean) => {
        if (d.timer) d.timer.expanded = expanded
      },
      closeTimer: (d) => {
        if (!d.timer || d.timer.request || d.timer.busy) return
        d.timer.expanded = false
        if (d.timer.resumedAt === null) d.timer.visible = false
      },
      resetTimer: (d, now: number, id: G.GrowthCommandId) => {
        if (d.timer && !d.timer.request && !d.timer.busy) {
          d.timer = {
            ...d.timer,
            id,
            startAt: now,
            elapsedMs: 0,
            resumedAt: null,
            visible: true,
            notes: '',
            error: null,
          }
        }
      },
      beginTimer: (d, request: GrowthRequest, now: number) => {
        if (!d.timer || d.timer.busy) return
        if (d.timer.resumedAt !== null) {
          d.timer.elapsedMs = Math.min(d.timer.durationSeconds * 1000, d.timer.elapsedMs + now - d.timer.resumedAt)
          d.timer.resumedAt = null
        }
        d.timer.request = request
        d.timer.busy = true
        d.timer.error = null
      },
      settleTimer: (d, result: G.GrowthCommandResult, now: number, nextId: G.GrowthCommandId) => {
        if (!d.timer) return
        if ('output' in result)
          d.timer = {
            ...d.timer,
            id: nextId,
            startAt: now,
            elapsedMs: 0,
            resumedAt: null,
            visible: true,
            request: null,
            busy: false,
            error: null,
            notes: '',
          }
        else {
          d.timer.busy = false
          d.timer.request = null
          d.timer.error =
            result.status === 'conflict' ? 'conflict' : result.status === 'notFound' ? 'missing' : result.code
        }
      },
      uncertainTimer: (d) => {
        if (d.timer) {
          d.timer.busy = false
          d.timer.error = 'saveFailed'
        }
      },
    },
  })
}
