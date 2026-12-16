// @vitest-environment jsdom
/** Review preserves user edits and keeps unknown confirmation outcomes tied to their exact submission. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { workbenchAccent } from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { BusinessCommandId, BusinessFields, BusinessKindId, BusinessProposal, BusinessProposalId } from '@deepseek-ai/dsh-true-north-business/types'
import { ProposalCard, SuggestionReview, type SuggestionEditorOwner } from '../src/client/Review.tsx'
import { canQuickConfirm, proposalRiskTier } from '../src/client/risk.ts'
import { en } from '../src/client/locales.ts'
import type {} from '../src/client/index.ts'

afterEach(cleanup)

const proposal: BusinessProposal = { id: 'suggestion' as BusinessProposalId, kind: 'test.item' as BusinessKindId,
  revision: 1, turn: 1, title: 'Filter cartridge', input: { name: 'Filter cartridge' }, phase: 'draft' }
type Props = Parameters<typeof SuggestionReview>[0]
const entries = [{ options: { key: 'test.item' } }]
const useEditors = bindSnapshotSelector({ getSnapshot: () => entries, subscribe: () => () => {} })

function editorSlot(editor: (owner: SuggestionEditorOwner) => ReactNode): Props['renderSlot'] {
  // This renderer accepts only the declared business editor key; OwnerOf<K> stays deferred inside its generic callback.
  return (_slot, owner) => editor(owner as typeof owner & SuggestionEditorOwner)
}

function fixture(overrides: Partial<Props> = {}) {
  const props: Props = {
    proposal, workbenchAccent, t: makeTranslate(en), useEditors,
    save: vi.fn().mockResolvedValue({ ok: true, value: { status: 'updated', proposal } }),
    confirm: vi.fn().mockResolvedValue({ ok: true, value: { status: 'updated', proposal } }),
    dismiss: vi.fn().mockResolvedValue({ ok: true, value: { status: 'updated', proposal } }),
    openRecord: vi.fn().mockResolvedValue({ status: 'opened' }),
    renderSlot: editorSlot((editor) => {
      return <label>Name<input value={typeof editor.input.name === 'string' ? editor.input.name : ''} disabled={editor.disabled}
        onChange={(event) => { editor.onChange({ name: event.target.value }) }} /></label>
    }),
    ...overrides,
  }
  const view = render(<SuggestionReview {...props} />)
  return { ...view, props }
}

it.each([
  ['growth.create-goal', 'pine'],
  ['expense.create-transaction', 'gold'],
  ['inventory.record-movement', 'violet'],
  ['library.create-bookmark', 'blue'],
  ['travel.create-trip', 'teal'],
  ['test.item', 'slate'],
])('scopes the %s review to the %s palette', (kind, accent) => {
  fixture({ proposal: { ...proposal, kind: kind as BusinessKindId } })
  expect(screen.getByRole('region', { name: en.review }).getAttribute('data-dsw-accent')).toBe(accent)
})

it('keeps typing and draft saving separate from explicit confirmation', async () => {
  const f = fixture()
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Edited' } })
  expect(f.props.confirm).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en.save }))
  await waitFor(() => { expect(f.props.save).toHaveBeenCalledWith({ id: proposal.id, revision: 1 }, { name: 'Edited' }) })
  expect(f.props.confirm).not.toHaveBeenCalled()
})

it('opens the exact applied receipt and reports a deleted saved record', async () => {
  const uri = 'tn://travel/trips/exact%20reviewed'
  const openRecord = vi.fn<Props['openRecord']>().mockResolvedValue({ status: 'notFound' })
  const f = fixture({
    openRecord, proposal: { ...proposal, phase: 'applied', commandId: 'confirmed' as BusinessCommandId,
      receipt: { status: 'applied', resource: { uri, revision: '4' }, output: {} } },
  })
  expect(openRecord).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en.openRecord }))
  await screen.findByText(en.recordMissing)
  expect(openRecord).toHaveBeenCalledExactlyOnceWith(uri)
  expect(f.props.confirm).not.toHaveBeenCalled()
})

it('preserves unsaved values across another view update until the user loads the latest version', () => {
  const f = fixture()
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Unsaved' } })
  f.rerender(<SuggestionReview {...f.props} proposal={{ ...proposal, revision: 2, input: { name: 'Remote edit' } }} />)
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' }).value).toBe('Unsaved')
  expect(screen.getByRole('button', { name: en.confirm }).matches(':disabled')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: en.reload }))
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' }).value).toBe('Remote edit')
  expect(f.props.confirm).not.toHaveBeenCalled()
})

it('freezes an unconfirmed submission and retries the identical version and values', async () => {
  const confirm = vi.fn<Props['confirm']>().mockRejectedValueOnce(new Error('Disconnected'))
    .mockResolvedValueOnce({ ok: true, value: { status: 'updated', proposal } })
  fixture({ confirm })
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Reviewed' } })
  fireEvent.click(screen.getByRole('button', { name: en.confirm }))
  await waitFor(() => { expect(screen.getByRole('button', { name: en.retry })).toBeDefined() })
  expect(screen.getByRole('textbox', { name: 'Name' }).matches(':disabled')).toBe(true)
  expect(screen.queryByRole('button', { name: en.dismiss })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.retry }))
  await waitFor(() => { expect(confirm).toHaveBeenCalledTimes(2) })
  expect(confirm.mock.calls[0]).toEqual(confirm.mock.calls[1])
})

it('passes the actual kind and synchronously aborts the submitting view on detach without confirming from projection changes', async () => {
  let signal: AbortSignal | undefined
  let settle: (value: Awaited<ReturnType<Props['confirm']>>) => void = () => { throw new Error('Confirmation has not started') }
  const confirm = vi.fn<Props['confirm']>().mockImplementation((_ref, _input, kind, owner) => {
    expect(kind).toBe(proposal.kind)
    signal = owner
    return new Promise((resolve) => { settle = resolve })
  })
  const f = fixture({ confirm })
  fireEvent.click(screen.getByRole('button', { name: en.confirm }))
  expect(confirm).toHaveBeenCalledOnce()
  expect(signal?.aborted).toBe(false)
  f.unmount()
  expect(signal?.aborted).toBe(true)
  await act(async () => { settle({ ok: true, value: { status: 'updated', proposal } }) })
  fixture({ confirm, proposal: { ...proposal, revision: 2, phase: 'applied', commandId: 'committed' as BusinessCommandId,
    receipt: { status: 'applied', resource: { uri: 'tn://inventory/items/filter', revision: '1' }, output: {} } } })
  expect(confirm).toHaveBeenCalledOnce()
})

it('keeps a rejected invalid form editable and blocks confirmation without a domain editor', async () => {
  const confirm = vi.fn<Props['confirm']>().mockResolvedValue({ ok: false, error: new RemoteError('business/invalid-input', 'Invalid fields', {}) })
  const f = fixture({ confirm })
  fireEvent.click(screen.getByRole('button', { name: en.confirm }))
  await waitFor(() => { expect(screen.getByRole('alert')).toBeDefined() })
  expect(screen.getByRole('alert').textContent).toBe(en.invalidFields)
  expect(screen.getByRole('textbox', { name: 'Name' }).matches(':disabled')).toBe(false)
  const empty: { options: { key?: string } }[] = []
  f.rerender(<SuggestionReview {...f.props} useEditors={bindSnapshotSelector({ getSnapshot: () => empty, subscribe: () => () => {} })} />)
  expect(screen.getByRole('button', { name: en.confirm }).matches(':disabled')).toBe(true)
})


function continuationEditor(owner: SuggestionEditorOwner) {
  return <>
    <label>Name<input value={typeof owner.input.name === 'string' ? owner.input.name : ''} disabled={owner.disabled} readOnly /></label>
    <button type="button" disabled={!owner.reviewPending} onClick={() => {
      void owner.reviewPending?.({ name: 'Reviewed continuation', requestId: 'new-request' })
    }}>Review remaining step</button>
  </>
}
const committing: BusinessProposal = {
  ...proposal, phase: 'committing', revision: 2, commandId: 'same-command' as BusinessCommandId,
}

it('freezes an uncertain continuation review and never retries the old confirmation before its reviewed revision appears', async () => {
  const confirm = vi.fn<Props['confirm']>().mockRejectedValueOnce(new Error('Confirmation result unknown'))
    .mockResolvedValueOnce({ ok: true, value: { status: 'updated', proposal } })
  const reviewed: BusinessProposal = {
    ...committing, revision: 3, input: { name: 'Reviewed continuation', requestId: 'new-request' },
    pendingReview: { fromRevision: 2 },
  }
  const reviewPending = vi.fn<NonNullable<Props['reviewPending']>>().mockRejectedValueOnce(new Error('Review reply lost'))
    .mockResolvedValueOnce({ ok: true, value: { status: 'updated', proposal: reviewed } })
  const f = fixture({ confirm, reviewPending, renderSlot: editorSlot(continuationEditor) })
  fireEvent.click(screen.getByRole('button', { name: en.confirm }))
  await screen.findByRole('button', { name: en.retry })
  f.rerender(<SuggestionReview {...f.props} proposal={committing} />)
  fireEvent.click(screen.getByRole('button', { name: 'Review remaining step' }))
  await screen.findByRole('button', { name: en.reviewPendingRetry })
  expect(screen.queryByRole('button', { name: en.retry })).toBeNull()
  expect(screen.getByRole('button', { name: 'Review remaining step' }).matches(':disabled')).toBe(true)
  expect(confirm).toHaveBeenCalledOnce()
  const external: BusinessProposal = { ...committing, revision: 4, input: { name: 'Another view' }, pendingReview: { fromRevision: 3 } }
  f.rerender(<SuggestionReview {...f.props} proposal={external} />)
  fireEvent.click(screen.getByRole('button', { name: en.reviewPendingRetry }))
  await waitFor(() => { expect(reviewPending).toHaveBeenCalledTimes(2) })
  expect(reviewPending.mock.calls).toEqual([
    [{ id: proposal.id, revision: 2 }, { name: 'Reviewed continuation', requestId: 'new-request' }],
    [{ id: proposal.id, revision: 2 }, { name: 'Reviewed continuation', requestId: 'new-request' }],
  ])
  await waitFor(() => { expect(screen.queryByRole('button', { name: en.reviewPendingRetry })).toBeNull() })
  fireEvent.click(screen.getByRole('button', { name: en.retry }))
  await waitFor(() => { expect(confirm).toHaveBeenCalledTimes(2) })
  expect(confirm.mock.calls[1]).toEqual([{ id: proposal.id, revision: 4 }, { name: 'Another view' }, proposal.kind, expect.any(AbortSignal)])
})

it('waits for the acknowledged review in the projection before allowing confirmation of its new input', async () => {
  const reviewed: BusinessProposal = {
    ...committing, revision: 3, input: { name: 'Reviewed continuation', requestId: 'new-request' },
    pendingReview: { fromRevision: 2 },
  }
  const reviewPending = vi.fn<NonNullable<Props['reviewPending']>>().mockResolvedValue({ ok: true, value: { status: 'updated', proposal: reviewed } })
  const confirm = vi.fn<Props['confirm']>().mockResolvedValue({ ok: true, value: { status: 'updated', proposal: reviewed } })
  const f = fixture({ proposal: committing, reviewPending, confirm, renderSlot: editorSlot(continuationEditor) })
  fireEvent.click(screen.getByRole('button', { name: 'Review remaining step' }))
  await screen.findByText(en.reviewPendingWaiting)
  expect(screen.queryByRole('button', { name: en.retry })).toBeNull()
  expect(screen.getByRole('button', { name: en.reviewPendingRetry }).matches(':disabled')).toBe(true)
  expect(confirm).not.toHaveBeenCalled()
  f.rerender(<SuggestionReview {...f.props} proposal={reviewed} />)
  const retry = await screen.findByRole('button', { name: en.retry })
  fireEvent.click(retry)
  await waitFor(() => {
    expect(confirm).toHaveBeenCalledWith({ id: proposal.id, revision: 3 }, reviewed.input, proposal.kind, expect.any(AbortSignal))
  })
})

it('does not enable the old confirmation after a known invalid or stale continuation review', async () => {
  const reviewPending = vi.fn<NonNullable<Props['reviewPending']>>()
    .mockResolvedValueOnce({ ok: false, error: new RemoteError('business/invalid-input', 'Keep committed fields unchanged', {}) })
    .mockResolvedValueOnce({ ok: true, value: { status: 'conflict', proposal: committing } })
  const f = fixture({ proposal: committing, reviewPending, renderSlot: editorSlot(continuationEditor) })
  fireEvent.click(screen.getByRole('button', { name: 'Review remaining step' }))
  await screen.findByText(en.invalidFields)
  expect(screen.queryByRole('button', { name: en.retry })).toBeNull()
  expect(screen.getByRole('button', { name: 'Review remaining step' }).matches(':disabled')).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Review remaining step' }))
  await screen.findByText(en.conflict)
  expect(screen.queryByRole('button', { name: en.retry })).toBeNull()
  expect(f.props.confirm).not.toHaveBeenCalled()
})

it('admits one exact review even when an editor invokes a held callback twice before rerender', async () => {
  const finish = Promise.withResolvers<Awaited<ReturnType<NonNullable<Props['reviewPending']>>>>()
  const reviewPending = vi.fn<NonNullable<Props['reviewPending']>>().mockReturnValue(finish.promise)
  let held: SuggestionEditorOwner['reviewPending']
  const f = fixture({ proposal: committing, reviewPending, renderSlot: editorSlot((owner) => {
    held = owner.reviewPending
    return continuationEditor(owner)
  }) })
  const fields: BusinessFields = { name: 'Reviewed continuation' }
  await act(async () => {
    const first = held?.(fields)
    const second = held?.({ name: 'Different same-tick request' })
    finish.resolve({ ok: true, value: { status: 'updated', proposal: {
      ...committing, revision: 3, input: fields, pendingReview: { fromRevision: 2 },
    } } })
    await Promise.all([first, second])
  })
  expect(reviewPending).toHaveBeenCalledExactlyOnceWith({ id: proposal.id, revision: 2 }, fields)
  expect(f.props.confirm).not.toHaveBeenCalled()
})


it('keeps an earlier editor callback from replacing the exact uncertain review', async () => {
  const reviewPending = vi.fn<NonNullable<Props['reviewPending']>>().mockRejectedValue(new Error('Review result unknown'))
  let held: SuggestionEditorOwner['reviewPending']
  fixture({ proposal: committing, reviewPending, renderSlot: editorSlot((owner) => {
    if (owner.reviewPending) held = owner.reviewPending
    return continuationEditor(owner)
  }) })
  const originalCallback = held
  fireEvent.click(screen.getByRole('button', { name: 'Review remaining step' }))
  await screen.findByRole('button', { name: en.reviewPendingRetry })
  await act(async () => { await originalCallback?.({ name: 'A different late review' }) })
  expect(reviewPending).toHaveBeenCalledOnce()
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' }).value).toBe('Reviewed continuation')
})

it('classifies low-risk single-record creates separately from review-required kinds', () => {
  expect(proposalRiskTier('expense.create-transaction' as BusinessKindId)).toBe('low')
  expect(proposalRiskTier('growth.create-todo' as BusinessKindId)).toBe('low')
  expect(proposalRiskTier('library.create-bookmark' as BusinessKindId)).toBe('low')
  expect(proposalRiskTier('inventory.create-item' as BusinessKindId)).toBe('low')
  expect(proposalRiskTier('inventory.record-movement' as BusinessKindId)).toBe('review')
  expect(proposalRiskTier('travel.create-trip' as BusinessKindId)).toBe('review')
  expect(proposalRiskTier('growth.decompose-item' as BusinessKindId)).toBe('review')
  expect(canQuickConfirm({
    ...proposal,
    kind: 'expense.create-transaction' as BusinessKindId,
    failure: { status: 'rejected', code: 'currencyRequired' },
  })).toBe(false)
})

it('offers one-click confirm and dismiss on low-risk draft cards and falls back to sidebar review on failure', async () => {
  const lowRisk: BusinessProposal = {
    ...proposal,
    kind: 'expense.create-transaction' as BusinessKindId,
    title: 'Lunch 30 CNY',
    input: { amount: 30, currency: 'CNY' },
  }
  const open = vi.fn()
  const quickConfirm = vi.fn().mockResolvedValueOnce({ ok: true, value: { status: 'updated', proposal: lowRisk } })
    .mockResolvedValueOnce({ ok: false, error: new RemoteError('business/invalid-input', 'Invalid', {}) })
  const quickDismiss = vi.fn().mockResolvedValue({ ok: true, value: { status: 'updated', proposal: lowRisk } })

  const view = render(
    <ProposalCard proposal={lowRisk} open={open} quickConfirm={quickConfirm} quickDismiss={quickDismiss} t={makeTranslate(en)} />,
  )

  fireEvent.click(screen.getByRole('button', { name: `${en.quickConfirm}: ${lowRisk.title}` }))
  await waitFor(() => {
    expect(quickConfirm).toHaveBeenCalledWith(
      { id: lowRisk.id, revision: 1 },
      lowRisk.input,
      lowRisk.kind,
      expect.any(AbortSignal),
    )
  })
  expect(open).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: `${en.quickConfirm}: ${lowRisk.title}` }))
  await waitFor(() => { expect(open).toHaveBeenCalledWith(lowRisk.id) })

  fireEvent.click(screen.getByRole('button', { name: `${en.dismiss}: ${lowRisk.title}` }))
  await waitFor(() => { expect(quickDismiss).toHaveBeenCalledWith({ id: lowRisk.id, revision: 1 }) })

  view.rerender(
    <ProposalCard
      proposal={{ ...lowRisk, kind: 'inventory.record-movement' as BusinessKindId }}
      open={open}
      quickConfirm={quickConfirm}
      quickDismiss={quickDismiss}
      t={makeTranslate(en)}
    />,
  )
  expect(screen.queryByRole('button', { name: `${en.quickConfirm}: ${lowRisk.title}` })).toBeNull()
})
