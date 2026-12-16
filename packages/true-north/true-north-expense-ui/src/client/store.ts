/** Renderer-owned ledger navigation, drafts and exact bill-import retries. */
import { reviewChoices } from './review.ts'
import { defineStore, type EngineStoreHandle, type PropsStore } from '@deepseek-ai/dsh-client-store'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import type {
  BillPreview,
  BillPreviewRequest,
  BillRowId,
  BillSource,
  ExpenseCommand,
  ExpenseCommandId,
  ExpenseCommandResult,
  ExpenseOutput,
  ExpenseSnapshot,
  BillSelection,
} from '@deepseek-ai/dsh-true-north-expense/types'
import type { TrueNorthEntityTarget } from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import type { ExpenseEditor, ExpenseView } from './model.ts'
import type { ExpenseLocaleKey } from './locales.ts'

interface Request {
  command: ExpenseCommand
  id: ExpenseCommandId
}
/** Statement preview and human review selections survive panel changes; the input is released on discard or success. */
export interface BillReview {
  commandId: ExpenseCommandId
  source: BillSource
  bundle: { fileName: string; source: BillSource; input?: BillPreviewRequest; value: BillPreview } | undefined
  selected: BillRowId[]
  overrides: NonNullable<BillSelection['overrides']>
  page: number
  busy: boolean
  pending: Request | undefined
  error: ExpenseLocaleKey | undefined
}
/** Active filter criteria owned by the Expense ledger store. */
export interface ExpenseFilter {
  fund?: string
  currency: string
  type: string
  category: string
  tags: string
  from: string
  to: string
  period: string
  query: string
}

interface State {
  view: ExpenseView
  filter: ExpenseFilter
  page: number
  pageSize: number
  selected: string[]
  located: { id: string; request: number } | undefined
  editor: ExpenseEditor | undefined
  pending: Request | undefined
  busy: boolean
  error: ExpenseLocaleKey | undefined
  retry: number
  importer: BillReview | undefined
  importResult: ExpenseOutput | undefined
}
/** Draft and committed-submission feedback shared by both ledger editor entry points. */
export type ExpenseEditorState = Pick<State, 'editor' | 'busy' | 'pending' | 'error'>
type ExpenseStore = EngineStoreHandle<
  State,
  {
    view: (draft: State, view: ExpenseView) => void
    filter: (draft: State, filter: State['filter']) => void
    page: (draft: State, page: number) => void
    pageSize: (draft: State, pageSize: number) => void
    select: (draft: State, id: string, selected: boolean) => void
    reload: (draft: State) => void
    locate: (draft: State, target: { collection: 'transactions' | 'budgets'; id: string; index: number }) => void
    open: (draft: State, editor: ExpenseEditor) => void
    edit: (draft: State, editor: ExpenseEditor) => void
    close: (draft: State) => void
    invalid: (draft: State, error: ExpenseLocaleKey) => void
    begin: (draft: State, request: Request) => void
    uncertain: (draft: State, id: ExpenseCommandId) => void
    settled: (draft: State, id: ExpenseCommandId, result: ExpenseCommandResult) => void
    openImport: (draft: State, id: ExpenseCommandId) => void
    closeImport: (draft: State) => void
    resetBillPreview: (draft: State, source: BillSource) => void
    billSelect: (draft: State, selected: BillRowId[]) => void
    billOverrides: (draft: State, overrides: BillReview['overrides']) => void
    billPage: (draft: State, page: number) => void
    billBusy: (draft: State, busy: boolean) => void
    billError: (draft: State, error: ExpenseLocaleKey | undefined) => void
    billBundle: (draft: State, bundle: NonNullable<BillReview['bundle']>, preserve?: boolean) => void
    billBegin: (draft: State, request: Request) => void
    billUncertain: (draft: State, id: ExpenseCommandId) => void
    billSettled: (draft: State, id: ExpenseCommandId, result: ExpenseCommandResult) => void
  }
>
function emptyFilter(): State['filter'] {
  return { currency: '', type: '', category: '', tags: '', from: '', to: '', period: '', query: '' }
}
function failure(result: Exclude<ExpenseCommandResult, { status: 'applied' | 'noop' }>): ExpenseLocaleKey {
  switch (result.status) {
    case 'conflict':
      return 'conflict'
    case 'notFound':
      return 'notFound'
    case 'rejected':
      return result.code
    default:
      return assertNever(result)
  }
}

/**
 * Locate one current transaction or budget across the complete unfiltered snapshot.
 * @param snapshot - Authoritative ledger read, before client-side pagination.
 * @param target - Validated product entity address.
 * @returns the exact collection and row index, or absence for unsupported or deleted resources.
 */
export function expenseLocation(
  snapshot: ExpenseSnapshot,
  target: TrueNorthEntityTarget,
): { collection: 'transactions' | 'budgets'; id: string; index: number } | undefined {
  if (target.namespace !== 'expense' || (target.collection !== 'transactions' && target.collection !== 'budgets'))
    return undefined
  const id: string = target.id
  const index = snapshot[target.collection].findIndex(row => row.id === id)
  return index < 0 ? undefined : { collection: target.collection, id, index }
}

/**
 * Declare one owner for ledger navigation and all submissions whose result is still unknown.
 * @returns the handle mounted in the root-scoped ledger panel.
 */
export function createExpenseStore(): ExpenseStore {
  return defineStore({
    init: (): State => ({
      view: 'assets',
      filter: emptyFilter(),
      page: 1,
      pageSize: 50,
      selected: [],
      located: undefined,
      editor: undefined,
      pending: undefined,
      busy: false,
      error: undefined,
      retry: 0,
      importer: undefined,
      importResult: undefined,
    }),
    actions: {
      view: (d, view: ExpenseView) => {
        d.view = view
        d.page = 1
        d.selected = []
        d.located = undefined
      },
      filter: (d, filter: State['filter']) => {
        d.filter = filter
        d.page = 1
        d.selected = []
        d.located = undefined
      },
      page: (d, page: number) => {
        d.page = page
        d.located = undefined
      },
      pageSize: (d, pageSize: number) => {
        d.pageSize = pageSize
        d.page = 1
        d.located = undefined
      },
      select: (d, id: string, selected: boolean) => {
        d.selected = selected ? [...new Set([...d.selected, id])] : d.selected.filter(value => value !== id)
      },
      reload: (d) => {
        d.retry++
      },
      locate: (d, target: { collection: 'transactions' | 'budgets'; id: string; index: number }) => {
        d.view = target.collection
        d.filter = emptyFilter()
        d.selected = []
        d.page = Math.floor(target.index / d.pageSize) + 1
        d.retry++
        d.located = { id: target.id, request: d.retry }
      },
      open: (d, editor: ExpenseEditor) => {
        if (!d.busy && !d.pending && !d.importer) {
          d.editor = editor
          d.error = undefined
        }
      },
      edit: (d, editor: ExpenseEditor) => {
        if (!d.busy && !d.pending) d.editor = editor
      },
      close: (d) => {
        if (!d.busy && !d.pending) {
          d.editor = undefined
          d.error = undefined
        }
      },
      invalid: (d, error: ExpenseLocaleKey) => {
        d.error = error
      },
      begin: (d, request: Request) => {
        if (d.busy || (d.pending && d.pending.id !== request.id)) return
        d.pending ??= request
        d.busy = true
        d.error = undefined
      },
      uncertain: (d, id: ExpenseCommandId) => {
        if (d.pending?.id === id) {
          d.busy = false
          d.error = 'resultUnknown'
        }
      },
      settled: (d, id: ExpenseCommandId, result: ExpenseCommandResult) => {
        if (d.pending?.id !== id) return
        d.pending = undefined
        d.busy = false
        switch (result.status) {
          case 'applied':
          case 'noop':
            d.editor = undefined
            d.selected = []
            d.error = undefined
            break
          case 'conflict':
          case 'notFound':
          case 'rejected':
            d.error = failure(result)
            break
          default:
            assertNever(result)
        }
      },
      openImport: (d, id: ExpenseCommandId) => {
        if (d.editor || d.busy || d.pending || d.importer) return
        d.importResult = undefined
        d.importer = {
          commandId: id,
          source: 'alipay',
          bundle: undefined,
          selected: [],
          overrides: {},
          page: 1,
          busy: false,
          pending: undefined,
          error: undefined,
        }
      },
      closeImport: (d) => {
        if (d.importer && !d.importer.busy && !d.importer.pending) d.importer = undefined
      },
      resetBillPreview: (d, source: BillSource) => {
        if (!d.importer || d.importer.busy || d.importer.pending) return
        const review = d.importer
        review.source = source
        review.bundle = undefined
        review.selected = []
        review.overrides = {}
        review.page = 1
        review.error = undefined
      },
      billSelect: (d, selected: BillRowId[]) => {
        if (d.importer && !d.importer.busy && !d.importer.pending) d.importer.selected = selected
      },
      billOverrides: (d, overrides: BillReview['overrides']) => {
        if (d.importer && !d.importer.busy && !d.importer.pending) d.importer.overrides = overrides
      },
      billPage: (d, page: number) => {
        if (d.importer) d.importer.page = page
      },
      billBusy: (d, busy: boolean) => {
        if (d.importer) d.importer.busy = busy
      },
      billError: (d, error: ExpenseLocaleKey | undefined) => {
        if (d.importer) d.importer.error = error
      },
      billBundle: (d, bundle: NonNullable<BillReview['bundle']>, preserve?: boolean) => {
        if (!d.importer || d.importer.pending) return
        Object.assign(d.importer, reviewChoices(preserve ? d.importer : undefined, bundle.value))
        d.importer.bundle = bundle
        d.importer.source = bundle.source
        d.importer.error = undefined
        if (!preserve) d.importer.page = 1
      },
      billBegin: (d, request: Request) => {
        if (!d.importer || d.importer.busy || (d.importer.pending && d.importer.pending.id !== request.id)) return
        d.importer.pending ??= request
        d.importer.busy = true
        d.importer.error = undefined
      },
      billUncertain: (d, id: ExpenseCommandId) => {
        if (d.importer?.pending?.id === id) {
          d.importer.busy = false
          d.importer.error = 'resultUnknown'
        }
      },
      billSettled: (d, id: ExpenseCommandId, result: ExpenseCommandResult) => {
        if (d.importer?.pending?.id !== id) return
        switch (result.status) {
          case 'applied':
          case 'noop':
            d.importResult = result.output
            d.importer = undefined
            break
          case 'conflict':
          case 'notFound':
          case 'rejected':
            d.importer.busy = false
            d.importer.pending = undefined
            d.importer.error = failure(result)
            break
          default:
            assertNever(result)
        }
      },
    },
  })
}

/** Plain domain callbacks supplied to the local bill-review component. */
export type BillReviewActions = Pick<
  PropsStore<ExpenseStore>['actions'],
  | 'closeImport'
  | 'resetBillPreview'
  | 'billSelect'
  | 'billOverrides'
  | 'billPage'
  | 'billBusy'
  | 'billError'
  | 'billBundle'
  | 'billBegin'
  | 'billUncertain'
  | 'billSettled'
>
