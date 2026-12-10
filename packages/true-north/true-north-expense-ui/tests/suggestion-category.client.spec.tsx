// @vitest-environment jsdom
/** Custom classification remains editable only in suggestion review; confirmation belongs to its native owner. */
import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots'
import type { ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { BusinessFields, BusinessKindId, BusinessProposalId } from '@deepseek-ai/dsh-true-north-business/types'
import { TransactionSuggestionEditor } from '../src/client/SuggestionEditor.tsx'
import { CategoryField } from '../src/client/Fields.tsx'
import { en } from '../src/client/locales.ts'
import type {} from '../src/client/index.ts'

afterEach(cleanup)
type Props = Parameters<typeof TransactionSuggestionEditor>[0]
function fixture(disabled = false) {
  const input = { title: 'Lunch', amount: 12.3, currency: 'CNY', transactionType: 'expense', category: 'dining', occurredAt: '2026-10-01T04:00:00Z', tags: [] }
  const changed = vi.fn<(value: BusinessFields) => void>()
  function unused(): never { throw new Error('Category review does not consume this framework seat') }
  function useResource<P extends keyof ResourceProtocolMap>(): ResourceSnapshot<ResourceProtocolMap[P]> {
    const values: Partial<ResourceProtocolMap> = { 'true-north-expense': { transactions: [], budgets: [], totals: [], statementMonth: '2026-10',
      limits: { maxImportFileBytes: 2048, maxImportRows: 100, maxCurrencyAssignmentRecords: 100 },
      options: { categories: [{ id: 'dining', type: 'expense' }, { id: 'salary', type: 'income' }], currencies: ['CNY'], tags: [] } } }
    return { status: 'live', value: values['true-north-expense' as P], failure: undefined }
  }
  function Review() {
    const [fields, setFields] = useState<BusinessFields>(input)
    const standardSeats = { useTrajectory: unused }
    const props: Props = { input: fields, disabled, onChange(value) { changed(value); setFields(value) },
      proposal: { id: brandString<BusinessProposalId>('receipt'), kind: brandString<BusinessKindId>('expense.create-transaction'), revision: 1, turn: 1, title: 'Lunch', input, phase: 'draft' },
      t: makeTranslate(en), sessionId: brandString<Props['sessionId']>('session'), useResource,
      ...standardSeats,
      useSession: unused, useProjection: unused, useAccess: unused, useConversation: unused,
      useInput: unused, useChat: unused, usePanelInfo: unused, useRemoteAccess: unused, useSessions: unused,
      useSessionStatus: unused, useSessionRetainInfo: unused, useWorkspaces: unused, useSessionAccess: unused,
      useWorkspaceAccess: unused, useContextMenu: unused,
      inputActions: { insertQuote: unused, captureInsertion: unused, insertText: unused, setDraft: unused, persistDraft: unused,
        addAttachments: unused, removeAttachment: unused, pruneAttachments: unused, submit: unused } }
    return <TransactionSuggestionEditor {...props} />
  }
  render(<Review />)
  return { changed, input }
}

it('accepts a new custom category while retaining the suggestion amount and type and offering matching known values', () => {
  const { changed, input } = fixture()
  const field = screen.getByRole<HTMLInputElement>('combobox', { name: en.category })
  expect(field.tagName).toBe('INPUT')
  fireEvent.change(field, { target: { value: '家庭照护' } })
  expect(field.value).toBe('家庭照护')
  expect(changed).toHaveBeenLastCalledWith({ ...input, category: '家庭照护' })
  const list = document.getElementById(field.getAttribute('list') ?? '')
  expect([...list?.querySelectorAll('option') ?? []].map(option => option.value)).toEqual(['dining'])
})

it('locks custom category entry during an unresolved confirmation', () => {
  const { changed } = fixture(true)
  expect(screen.getByRole('combobox', { name: en.category }).matches(':disabled')).toBe(true)
  expect(changed).not.toHaveBeenCalled()
})

it('keeps manual and bill category fields as fixed selectors that retain an existing custom value', () => {
  const change = vi.fn()
  render(<CategoryField value="Existing custom" options={[{ id: 'dining' }]} onChange={change} t={makeTranslate(en)} />)
  const field = screen.getByRole('combobox', { name: en.category })
  const root = field.closest('.sue-select, .ant-select')
  expect(root?.textContent?.trim()).toBe('Existing custom')
  expect(screen.queryByRole('textbox', { name: en.category })).toBeNull()
})
