// @vitest-environment jsdom
/** Ledger forms retain reviewed commands across unconfirmed remote replies. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type {
  BillPreview,
  BillPreviewId,
  BillRowId,
  BudgetId,
  ExpenseSnapshot,
  ExpenseTransaction,
  TransactionId,
} from '@deepseek-ai/dsh-true-north-expense/types'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots'
import type { ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import { ExpensePage } from '../src/client/ExpensePage.tsx'
import { createExpenseStore, expenseLocation } from '../src/client/store.ts'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { TrueNorthEntityId } from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import type { ExpenseActions } from '../src/client/types.ts'
import { en } from '../src/client/locales.ts'
import type {} from '../src/client/index.ts'
import type {} from '../src/client/resource.ts'

const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  if (originalScroll) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScroll)
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
})
const t = makeTranslate(en)
const options = [
  { id: 'dining', type: 'expense' as const },
  { id: 'other_income', type: 'income' as const },
]

function mount(
  execute: ExpenseActions['execute'],
  preview: ExpenseActions['preview'] = vi.fn(),
  store = createExpenseStore().create(),
  records?: ExpenseSnapshot,
) {
  function unused(): never {
    throw new Error('Ledger page does not read this framework seat')
  }
  const data: ExpenseSnapshot = records ?? {
    transactions: [],
    budgets: [],
    totals: [],
    statementMonth: '2026-10',
    options: { currencies: [], categories: options, tags: [] },
    limits: { maxImportFileBytes: 2048, maxImportRows: 100, maxCurrencyAssignmentRecords: 100 },
  }
  const values: Partial<ResourceProtocolMap> = { 'true-north-expense': data }
  function useResource<P extends keyof ResourceProtocolMap>(address: string): ResourceSnapshot<ResourceProtocolMap[P]> {
    return { status: 'live', value: values[new URL(address).hostname as P], failure: undefined }
  }
  const props: Parameters<typeof ExpensePage>[0] = {
    backToPlugins: () => {},
    renderFactorySlot: () => null,
    t,
    execute,
    preview,
    actions: store.actions,
    useStore: bindSnapshotSelector(store),
    useActiveLanguage: selector => selector('en'),
    useResource,
    usePanelInfo: unused,
    useRemoteAccess: unused,
    useSessions: unused,
    useSessionStatus: unused,
    useSessionRetainInfo: unused,
    useWorkspaces: unused,
    useSessionAccess: unused,
    useWorkspaceAccess: unused,
    useContextMenu: unused,
  }
  return render(<ExpensePage {...props} />)
}

it('freezes and retries the identical reviewed transaction after an unconfirmed reply', async () => {
  const execute = vi
    .fn<ExpenseActions['execute']>()
    .mockResolvedValueOnce({ ok: false, error: new RemoteError('expense/storage', 'temporary failure', {}) })
    .mockResolvedValueOnce({
      ok: true,
      value: { status: 'noop', resource: { uri: 'tn://expenses/created', revision: 1 }, output: {} },
    })
  mount(execute)
  fireEvent.click(screen.getByRole('button', { name: en.addTransaction }))
  const dialog = screen.getByRole('dialog', { name: en.addTransaction })
  fireEvent.change(within(dialog).getByRole('spinbutton', { name: en.amount }), { target: { value: '12.3' } })
  fireEvent.change(within(dialog).getByRole('textbox', { name: en.descriptionLabel }), { target: { value: 'Lunch' } })
  expect(execute).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: en.save }))
  await waitFor(() => {
    expect(within(dialog).getByRole('alert').textContent).toBe(en.resultUnknown)
  })
  expect(within(dialog).getByRole('spinbutton', { name: en.amount }).matches(':disabled')).toBe(true)
  expect(within(dialog).getByRole('button', { name: en.cancel }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(within(dialog).getByRole('button', { name: en.retry }))
  await waitFor(() => {
    expect(screen.queryByRole('dialog')).toBeNull()
  })
  expect(execute.mock.calls).toHaveLength(2)
  expect(execute.mock.calls[0]).toEqual(execute.mock.calls[1])
  expect(execute.mock.calls[0]?.[0]).toMatchObject({
    kind: 'createTransaction',
    input: { amount: 12.3, currency: 'CNY', description: 'Lunch' },
  })
})

it('keeps known no-write transaction rejections editable', async () => {
  const execute = vi
    .fn<ExpenseActions['execute']>()
    .mockResolvedValue({ ok: true, value: { status: 'rejected', code: 'invalidAmount' } })
  mount(execute)
  fireEvent.click(screen.getByRole('button', { name: en.addTransaction }))
  const dialog = screen.getByRole('dialog', { name: en.addTransaction })
  fireEvent.change(within(dialog).getByRole('spinbutton', { name: en.amount }), { target: { value: '1.001' } })
  fireEvent.click(within(dialog).getByRole('button', { name: en.save }))
  await waitFor(() => {
    expect(within(dialog).getByRole('alert').textContent).toBe(en.invalidAmount)
  })
  expect(within(dialog).getByRole('spinbutton', { name: en.amount }).matches(':disabled')).toBe(false)
})

it('shows budget periods and exact usage while reserving the exceeded state for values above one hundred percent', () => {
  const budgets: ExpenseSnapshot['budgets'] = [50, 100, 150].map((spent, index) => ({
    id: brandString<BudgetId>(`budget-${index}`), revision: 1, createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z',
    category: 'dining', amount: 100, currency: 'CNY', period: index === 0 ? 'monthly' : 'yearly', startDate: '2026-10-01', endDate: null, spent,
  }))
  const store = createExpenseStore().create()
  store.actions.view('overview')
  mount(vi.fn(), vi.fn(), store, { transactions: [], budgets, totals: [], statementMonth: '2026-10',
    options: { currencies: ['CNY'], categories: options, tags: [] }, limits: { maxImportFileBytes: 2048, maxImportRows: 100, maxCurrencyAssignmentRecords: 100 } })
  const cards = screen.getAllByRole<HTMLProgressElement>('progressbar')
  expect(cards.map(progress => progress.value)).toEqual([50, 100, 100])
  expect(cards.map(progress => progress.closest('article')?.getAttribute('data-over-budget'))).toEqual([null, null, 'true'])
  expect(screen.getByText(en.monthly)).toBeTruthy()
  expect(screen.getAllByText(en.yearly)).toHaveLength(2)
  expect(screen.getByText(`150.0% used · ${en.budgetExceeded}`)).toBeTruthy()
  expect(cards[2]?.getAttribute('aria-label')).toBe('150.0% used')
  act(() => { store.actions.view('budgets') })
  const warning = screen.getByText(en.budgetExceeded)
  expect(warning.getAttribute('data-tone')).toBe('danger')
  expect(warning.closest('article')?.getAttribute('data-expense-budget')).toBe('budget-2')
})

function billFixture(): BillPreview {
  const previewId = 'preview' as BillPreviewId
  return {
    previewId,
    expiresAt: new Date(Date.now()+1800000).toISOString(),
    rows: [
      {
        rowId: 'ready' as BillRowId,
        externalId: 'long-id-ready',
        importKey: 'alipay:ready',
        state: 'ready',
        reason: '',
        transaction: {
          type: 'expense',
          amount: 12.3,
          currency: 'CNY',
          category: 'dining',
          description: 'Lunch',
          transactionDateTime: '2026-10-01T04:00:00Z',
        },
        counterparty: 'Shop',
        originalType: 'Dining',
        status: 'Paid',
      },
      {
        rowId: 'refund' as BillRowId,
        externalId: 'long-id-refund',
        importKey: 'alipay:refund',
        state: 'review',
        reason: 'special',
        transaction: {
          type: 'income',
          amount: 5,
          currency: 'CNY',
          category: 'other_income',
          description: 'Refund',
          transactionDateTime: '2026-10-02T04:00:00Z',
        },
        counterparty: 'Shop',
        originalType: 'Refund',
        status: 'Paid',
      },
    ],
  }
}

it('keeps previous rows on a failed re-preview and clears the warning on file change', async () => {
  const execute = vi.fn<ExpenseActions['execute']>()
  const preview = vi.fn<ExpenseActions['preview']>()
    .mockResolvedValueOnce({ ok: true, value: billFixture() })
    .mockResolvedValueOnce({ ok: false, error: new RemoteError('expense/import', 'No details', { reason: 'empty' }) })
  mount(execute, preview)
  fireEvent.click(screen.getByRole('button', { name: en.importBills }))
  const file = new File(['bill'], 'statement.csv')
  Object.defineProperty(file, 'arrayBuffer', { value: async () => new Uint8Array([1]).buffer })
  const input = screen.getByLabelText(en.chooseFile)
  fireEvent.change(input, { target: { files: [file] } })
  const button = screen.getByRole('button', { name: en.previewBill })
  fireEvent.click(button)
  await screen.findByText('Lunch')
  fireEvent.click(screen.getByRole('button',{ name:en.reviewAgain }))
  await screen.findByText(en.importEmpty)
  expect(screen.getByText('Lunch')).toBeTruthy()
  fireEvent.keyDown(document,{ key:'Escape' })
  fireEvent.click(screen.getByRole('button',{ name:en.backLedger }))
  fireEvent.click(screen.getByRole('button',{ name:en.keepReview }))
  expect(screen.getByText('Lunch')).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{ name:en.changeFile }))
  fireEvent.change(screen.getByLabelText(en.chooseFile), { target: { files: [new File(['new'], 'new.csv')] } })
  expect(screen.queryByText(en.importEmpty)).toBeNull()
  expect(execute).not.toHaveBeenCalled()
})

it('imports only selected row identities and explicit special-entry classifications with an exact retry', async () => {
  const value = billFixture()
  const { previewId } = value
  const execute = vi
    .fn<ExpenseActions['execute']>()
    .mockResolvedValueOnce({ ok: false, error: new RemoteError('expense/storage', 'temporary failure', {}) })
    .mockResolvedValueOnce({
      ok: true,
      value: {
        status: 'noop',
        resource: { uri: 'tn://expenses/import', revision: 1 },
        output: { imported: 2, skipped: 0 },
      },
    })
  const preview = vi.fn<ExpenseActions['preview']>().mockResolvedValue({ ok: true, value })
  const store = createExpenseStore().create()
  const first = mount(execute, preview, store)
  fireEvent.click(screen.getByRole('button', { name: en.importBills }))
  const file = new File(['bill'], 'statement.csv', { type: 'text/csv' })
  Object.defineProperty(file, 'arrayBuffer', { value: async () => new Uint8Array([1, 2, 3]).buffer })
  fireEvent.change(screen.getByLabelText(en.chooseFile), { target: { files: [file] } })
  fireEvent.click(screen.getByRole('button', { name: en.previewBill }))
  await screen.findByText('Lunch')
  expect(execute).not.toHaveBeenCalled()
  expect(preview).toHaveBeenCalledWith({ source: 'alipay', fileName: 'statement.csv', data: 'AQID' })
  const refund = screen.getByText('Refund').closest('article')
  if (!refund) throw new Error('Refund row must be present')
  expect(within(refund).getByRole<HTMLInputElement>('checkbox').checked).toBe(false)
  fireEvent.click(within(refund).getByRole('button'))
  const detail = document.querySelector<HTMLElement>('[data-bill-detail]')!
  const typeField = within(detail).getByRole('combobox', { name: en.type })
  expect(typeField.closest('.sue-select, .ant-select')?.textContent?.trim()).toBe(en.chooseClassification)
  fireEvent.mouseDown(typeField)
  fireEvent.click(Array.from(document.querySelectorAll<HTMLElement>('[class*="-select-item-option"]')).filter(item => item.getAttribute('title') === en.income).at(-1)!)
  const categoryField = within(detail).getByRole('combobox', { name: en.category })
  fireEvent.mouseDown(categoryField)
  fireEvent.click(Array.from(document.querySelectorAll<HTMLElement>('[class*="-select-item-option"]')).filter(item => item.getAttribute('title') === en['category.other_income']).at(-1)!)
  fireEvent.click(within(refund).getByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: en.importSelected }))
  await screen.findByText(en.resultUnknown)
  expect(within(refund).getByRole('checkbox').matches(':disabled')).toBe(true)
  const request = store.getSnapshot().importer?.pending
  first.unmount()
  mount(execute, preview, store)
  expect(store.getSnapshot().importer?.pending).toEqual(request)
  expect(screen.getByText('Lunch')).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en.retry }))
  await waitFor(() => {
    expect(store.getSnapshot().importResult).toEqual({ imported: 2, skipped: 0 })
  })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(execute.mock.calls[0]).toEqual(execute.mock.calls[1])
  expect(execute.mock.calls[0]?.[0]).toEqual({
    kind: 'importBill',
    input: {
      previewId,
      selectedRowIds: ['ready', 'refund'],
      overrides: { refund: { type: 'income', category: 'other_income' } },
    },
  })
})

it('preserves a transaction retry while navigating to a different ledger collection', async () => {
  const execute = vi
    .fn<ExpenseActions['execute']>()
    .mockRejectedValueOnce(new Error('Connection lost after commit'))
    .mockResolvedValueOnce({
      ok: true,
      value: { status: 'noop', resource: { uri: 'tn://expense/transactions/created', revision: 1 }, output: {} },
    })
  const store = createExpenseStore().create()
  const first = mount(execute, vi.fn(), store)
  fireEvent.click(screen.getByRole('button', { name: en.addTransaction }))
  fireEvent.change(screen.getByRole('spinbutton', { name: en.amount }), { target: { value: '12.3' } })
  fireEvent.change(screen.getByRole('textbox', { name: en.descriptionLabel }), { target: { value: 'Lunch' } })
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: en.save }))
  await screen.findByText(en.resultUnknown)
  first.unmount()
  store.actions.locate({ collection: 'budgets', id: 'budget', index: 0 })
  mount(execute, vi.fn(), store)
  const dialog = screen.getByRole('dialog', { name: en.addTransaction })
  expect(within(dialog).getByRole<HTMLInputElement>('textbox', { name: en.descriptionLabel }).value).toBe('Lunch')
  expect(within(dialog).getByRole('button', { name: en.cancel }).matches(':disabled')).toBe(true)
  fireEvent.click(within(dialog).getByRole('button', { name: en.retry }))
  await waitFor(() => {
    expect(screen.queryByRole('dialog')).toBeNull()
  })
  expect(execute.mock.calls[1]).toEqual(execute.mock.calls[0])
})

it('locates a transaction beyond the first page and rejects wrong or deleted collections', async () => {
  const transactions: ExpenseTransaction[] = Array.from({ length: 63 }, (_, index) => ({
    id: brandString<TransactionId>(`transaction-${index}`),
    type: 'expense',
    source: null,
    amount: 1,
    currency: 'CNY',
    category: 'dining',
    description: `Transaction ${index}`,
    tags: [],
    transactionDateTime: '2026-11-13T00:00:00Z',
    revision: 1,
    createdAt: '2026-11-13T00:00:00Z',
    updatedAt: '2026-11-13T00:00:00Z',
  }))
  const data: ExpenseSnapshot = {
    transactions,
    budgets: [],
    totals: [],
    statementMonth: '2026-11',
    options: { currencies: ['CNY'], categories: options, tags: [] },
    limits: { maxImportFileBytes: 2048, maxImportRows: 100, maxCurrencyAssignmentRecords: 100 },
  }
  const target = {
    namespace: 'expense',
    collection: 'transactions',
    id: brandString<TrueNorthEntityId>('transaction-62'),
  }
  expect(expenseLocation(data, { ...target, collection: 'budgets' })).toBeUndefined()
  expect(expenseLocation(data, { ...target, namespace: 'travel' })).toBeUndefined()
  expect(expenseLocation(data, { ...target, id: brandString<TrueNorthEntityId>('deleted') })).toBeUndefined()
  const location = expenseLocation(data, target)
  if (!location) throw new Error('A transaction on page two must resolve')
  const store = createExpenseStore().create()
  mount(vi.fn(), vi.fn(), store, data)
  expect(screen.queryByRole('heading', { name: 'Transaction 62' })).toBeNull()
  act(() => {
    store.actions.locate(location)
  })
  await waitFor(() => {
    const row = screen.getByRole('heading', { name: 'Transaction 62' }).closest('article')
    expect(document.activeElement).toBe(row)
    expect(row?.getAttribute('aria-current')).toBe('true')
  })
})
