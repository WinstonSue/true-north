// @vitest-environment jsdom
/** Statement classification edits preserve server amounts and exact unknown-result retries. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { BillRuleId, BillPreviewId, BillRow, BillRowId, ExpenseCommandId } from '@deepseek-ai/dsh-true-north-expense/types'
import { ImportBills } from '../src/client/ImportBills.tsx'
import { createExpenseStore } from '../src/client/store.ts'
import { en } from '../src/client/locales.ts'
import type {} from '../src/client/index.ts'

afterEach(cleanup)
function row(id: string, state: BillRow['state'] = 'ready'): BillRow {
  return { rowId: brandString<BillRowId>(id), externalId: id, importKey: `alipay:${id}`, state,
    reason: state === 'review' ? 'special' : state === 'invalid' ? 'invalidValue' : state === 'duplicate' ? 'duplicate' : '',
    transaction: { type: 'expense', amount: 12.3, currency: 'CNY', category: 'dining', description: id, transactionDateTime: '2026-10-01T04:00:00Z' },
    counterparty: 'Shop', originalType: 'Dining', status: 'Paid' }
}
function fixture(rows: BillRow[]) {
  const store = createExpenseStore().create()
  store.actions.openImport(brandString<ExpenseCommandId>('classification'))
  store.actions.billBundle({ fileName: 'statement.csv', source: 'alipay', value: { previewId: brandString<BillPreviewId>('preview'), expiresAt: new Date(Date.now()+1800000).toISOString(), rows } })
  const execute = vi.fn<Parameters<typeof ImportBills>[0]['execute']>().mockResolvedValue({ ok: false, error: new RemoteError('expense/storage', 'unconfirmed result', {}) })
  const useStore = bindSnapshotSelector(store)
  function Review() {
    const state = useStore(value => value.importer)
    return state ? <ImportBills state={state} actions={store.actions} execute={execute} preview={vi.fn()} t={makeTranslate(en)} locale="en" maxFileBytes={2048}
      options={[{ id: 'dining', type: 'expense' }, { id: 'other_expense', type: 'expense' }, { id: 'other_income', type: 'income' }, { id: 'salary', type: 'income' }]} /> : null
  }
  const view = render(<Review />)
  return { store, execute, view }
}
function detail(name: string) {
  const button = within(article(name)).getByRole('button')
  if (button.getAttribute('aria-expanded') !== 'true') fireEvent.click(button)
  return document.querySelector<HTMLElement>('[data-bill-detail]')!
}
function article(name: string): HTMLElement {
  const value = screen.getAllByText(name).find(el => el.closest('article'))?.closest('article')
  if (!value) throw new Error('The statement row is missing')
  return value
}

function pickOption(combobox: HTMLElement, label: string) {
  fireEvent.mouseDown(combobox)
  const options = Array.from(document.querySelectorAll<HTMLElement>('[class*="-select-item-option"]')).filter(
    item => item.getAttribute('title') === label || item.textContent === label,
  )
  const target = options.at(-1)
  if (!target) throw new Error(`Select option "${label}" not found`)
  fireEvent.click(target)
}

function selectLabel(combobox: HTMLElement): string {
  return combobox.closest('.sue-select, .ant-select')?.textContent?.trim() ?? ''
}

it('edits ready and review classifications without changing the server amount or automatically reviewing special rows', () => {
  const ready = row('ready'), review = row('refund', 'review')
  const { store, execute } = fixture([ready, review])
  pickOption(within(detail('ready')).getByRole('combobox', { name: en.type }), en.income)
  pickOption(within(detail('ready')).getByRole('combobox', { name: en.category }), en['category.salary'])
  expect(store.getSnapshot().importer?.overrides.ready).toEqual({ type: 'income', category: 'salary' })
  const refund = detail('refund')
  expect(within(refund).getByRole<HTMLInputElement>('checkbox').checked).toBe(false)
  expect(selectLabel(within(refund).getByRole('combobox', { name: en.type }))).toBe(en.chooseClassification)
  pickOption(within(refund).getByRole('combobox', { name: en.type }), en.income)
  expect(selectLabel(within(refund).getByRole('combobox', { name: en.category }))).toBe(en.categoryRequired)
  pickOption(within(refund).getByRole('combobox', { name: en.category }), en['category.other_income'])
  expect(store.getSnapshot().importer?.overrides.refund).toEqual({ type: 'income', category: 'other_income' })
  expect(store.getSnapshot().importer?.bundle?.value.rows).toEqual([ready, review])
  expect(execute).not.toHaveBeenCalled()
})

it('applies a batch across selected pages while leaving unselected, duplicate and invalid rows unchanged', () => {
  const rows = [...Array.from({ length: 51 }, (_, index) => row(`ready-${index}`)), row('refund', 'review'), row('invalid', 'invalid'), row('duplicate', 'duplicate')]
  const { store, execute } = fixture(rows)
  fireEvent.click(screen.getByRole('button', { name: en.batchEdit }))
  fireEvent.click(screen.getByRole('button', { name: en.matchingRows }))
  fireEvent.click(within(article('ready-0')).getByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: en.next }))
  const invalid = article('invalid'), duplicate = article('duplicate')
  expect(store.getSnapshot().importer?.selected).not.toContain('refund')
  expect(within(invalid).getByRole('checkbox').matches(':disabled')).toBe(true)
  expect(within(duplicate).getByRole('checkbox').matches(':disabled')).toBe(true)
  const batch = screen.getByRole('group', { name: en.batchClassification })
  expect(within(batch).getByRole<HTMLButtonElement>('button', { name: en.applyClassification }).disabled).toBe(true)
  pickOption(within(batch).getByRole('combobox', { name: en.type }), en.income)
  pickOption(within(batch).getByRole('combobox', { name: en.category }), en['category.salary'])
  fireEvent.click(within(batch).getByRole('button', { name: en.applyClassification }))
  const state = store.getSnapshot().importer
  expect(state?.overrides['ready-0']).toBeUndefined()
  expect(state?.overrides['ready-1']).toEqual({ type: 'income', category: 'salary' })
  expect(state?.overrides['ready-50']).toEqual({ type: 'income', category: 'salary' })
  expect(state?.overrides.refund).toEqual({ type: 'income', category: 'salary' })
  expect(state?.overrides.invalid).toBeUndefined()
  expect(state?.overrides.duplicate).toBeUndefined()
  expect(state?.bundle?.value.rows).toEqual(rows)
  expect(within(invalid).getByText(en.invalid)).toBeTruthy()
  expect(within(duplicate).getByText(en.duplicate)).toBeTruthy()
  pickOption(within(batch).getByRole('combobox', { name: en.type }), en.expense)
  expect(within(batch).getByRole<HTMLButtonElement>('button', { name: en.applyClassification }).disabled).toBe(true)
  expect(execute).not.toHaveBeenCalled()
})

it('freezes both classification paths and exactly retries only reviewed ids and overrides after an unknown result', async () => {
  const { store, execute } = fixture([row('ready')])
  fireEvent.click(screen.getByRole('button', { name: en.batchEdit }))
  fireEvent.click(screen.getByRole('button', { name: en.matchingRows }))
  const batch = screen.getByRole('group', { name: en.batchClassification })
  pickOption(within(batch).getByRole('combobox', { name: en.type }), en.income)
  pickOption(within(batch).getByRole('combobox', { name: en.category }), en['category.salary'])
  fireEvent.click(within(batch).getByRole('button', { name: en.applyClassification }))
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.importSelected })) })
  expect(screen.getByRole('alert').textContent).toBe(en.resultUnknown)
  expect(within(batch).getByRole('combobox', { name: en.type }).matches(':disabled')).toBe(true)
  expect(within(detail('ready')).getByRole('combobox', { name: en.category }).matches(':disabled')).toBe(true)
  const original = store.getSnapshot().importer?.pending
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.retry })) })
  expect(execute.mock.calls[1]).toEqual(execute.mock.calls[0])
  expect(execute.mock.calls[0]?.[0]).toEqual({ kind: 'importBill', input: { previewId: 'preview', selectedRowIds: ['ready'], overrides: { ready: { type: 'income', category: 'salary' } } } })
  expect(store.getSnapshot().importer?.pending).toEqual(original)
})

it('applies a reviewed decision only to equivalent personal transfers after confirmation', () => {
  const personal = (id: string, direction: string): BillRow => ({
    ...row(id, 'review'), direction, matched: [brandString<BillRuleId>('default.external')], reason: 'externalTransfer',
  })
  const { store } = fixture([personal('first', '收入'), personal('second', '收入'), personal('other', '支出')])
  const panel = detail('first')
  pickOption(within(panel).getByRole('combobox', { name: en.type }), en.income)
  pickOption(within(panel).getByRole('combobox', { name: en.category }), en['category.salary'])
  fireEvent.click(within(panel).getByRole('button', { name: /Apply to 2 matching rows/ }))
  expect(store.getSnapshot().importer?.overrides.second).toBeUndefined()
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: en.batchEdit }))
  expect(store.getSnapshot().importer?.overrides.second).toMatchObject({ type: 'income', category: 'salary' })
  expect(store.getSnapshot().importer?.overrides.other).toBeUndefined()
  expect(store.getSnapshot().importer?.selected).toEqual([])
})

it('refreshes checked rows by transaction identity and drops duplicates', () => {
  const a = row('alpha'), b = row('beta'), c = row('gamma')
  const { store } = fixture([a, b, c])
  fireEvent.click(within(article('alpha')).getByRole('checkbox'))
  const panel = detail('beta')
  pickOption(within(panel).getByRole('combobox', { name: en.type }), en.income)
  pickOption(within(panel).getByRole('combobox', { name: en.category }), en['category.salary'])
  const bundle = store.getSnapshot().importer!.bundle!
  act(() =>{  store.actions.billBundle({ ...bundle, value: { ...bundle.value, rows: [
    { ...b, rowId: a.rowId }, { ...a, rowId: b.rowId }, row('gamma', 'duplicate'),
  ] } }, true) })
  expect(store.getSnapshot().importer?.selected).toEqual([a.rowId])
  expect(store.getSnapshot().importer?.overrides.alpha).toEqual({ type: 'income', category: 'salary' })
})
