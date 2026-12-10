// @vitest-environment jsdom
/** Conflict decisions retain the evidence and version the user actually reviewed. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { ConflictForm } from '../src/client/Dialogs.tsx'
import { en } from '../src/client/locales.ts'
import type {} from '../src/client/index.ts'

afterEach(cleanup)
type Props = Parameters<typeof ConflictForm>[0]

function fixture(): Props {
  return {
    ticket: {
      id: 'conflict' as W.WorkflowTicketId,
      planId: 'plan' as W.WorkflowPlanId,
      nodeKey: 'write',
      attemptId: null,
      commandId: 'test.write' as W.WorkflowContributionId,
      phase: 'command',
      revision: 4,
      result: { status: 'conflict', reason: 'Resource changed', actualRevision: '9' },
      diagnostic: { evidence: 'Reviewed evidence' },
      allowedActions: ['cancelPlan', 'retryWithRevision'],
      status: 'open',
      openedAt: null,
    },
    t: makeTranslate(en),
    label: (_key, fallback) => fallback,
    close: vi.fn(),
    investigate: vi
      .fn()
      .mockResolvedValue({ ok: true, value: { status: 'existing', sessionId: 'conflict-conversation' } }),
    resolve: vi.fn().mockResolvedValue({ ok: true, value: { status: 'noop', reason: 'alreadyApplied' } }),
  }
}

it('opens a conversation for the displayed ticket without applying its selected decision', async () => {
  const props = fixture()
  render(<ConflictForm {...props} />)
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'cancelPlan' } })
  fireEvent.click(screen.getByRole('button', { name: en.investigate }))
  await waitFor(() => {
    expect(props.close).toHaveBeenCalledOnce()
  })
  expect(props.investigate).toHaveBeenCalledExactlyOnceWith({
    ticketId: props.ticket.id,
    revision: props.ticket.revision,
  })
  expect(props.resolve).not.toHaveBeenCalled()
})

function pickOption(combobox: HTMLElement, label: string) {
  fireEvent.mouseDown(combobox)
  const target = Array.from(document.querySelectorAll<HTMLElement>('[class*="-select-item-option"]'))
    .filter(item => item.getAttribute('title') === label || item.textContent === label)
    .at(-1)
  if (!target) throw new Error(`Select option "${label}" not found`)
  fireEvent.click(target)
}

function selectLabel(combobox: HTMLElement): string {
  return combobox.closest('.sue-select, .ant-select')?.textContent?.trim() ?? ''
}

it('retains the reviewed decision and shows a failed conversation start without resolving the ticket', async () => {
  const props = fixture()
  props.investigate = vi.fn().mockResolvedValue({ ok: true, value: { status: 'unavailable' } })
  render(<ConflictForm {...props} />)
  pickOption(screen.getByRole('combobox'), en.cancelPlan)
  fireEvent.click(screen.getByRole('button', { name: en.investigate }))
  await screen.findByRole('alert')
  expect(screen.getByRole('alert').textContent).toBe(en.unavailable)
  expect(selectLabel(screen.getByRole('combobox'))).toBe(en.cancelPlan)
  expect(props.close).not.toHaveBeenCalled()
  expect(props.resolve).not.toHaveBeenCalled()
})

it('prefills the immutable assistant decision but waits for an explicit human application', async () => {
  const props = fixture()
  props.suggestion = {
    ticketId: props.ticket.id,
    ticketRevision: 4,
    action: 'retryWithRevision',
    expectedRevision: '9',
    reason: 'Review version nine before retrying.',
  }
  render(<ConflictForm {...props} />)
  expect(selectLabel(screen.getByRole('combobox'))).toBe(en.retryWithRevision)
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: en.reviewedRevision }).value).toBe('9')
  expect(props.resolve).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en.decide }))
  await waitFor(() => {
    expect(props.close).toHaveBeenCalledOnce()
  })
  expect(props.resolve).toHaveBeenCalledExactlyOnceWith({
    ticketId: props.ticket.id,
    revision: 4,
    action: 'retryWithRevision',
    expectedRevision: '9',
  })
})

it('blocks an older assistant suggestion and clears its decision when the user reviews the current ticket', async () => {
  const props = fixture()
  props.suggestion = {
    ticketId: props.ticket.id,
    ticketRevision: 3,
    action: 'cancelPlan',
    expectedRevision: null,
    reason: 'An earlier recommendation.',
  }
  render(<ConflictForm {...props} />)
  expect(screen.getByRole('button', { name: en.decide }).matches(':disabled')).toBe(true)
  expect(selectLabel(screen.getByRole('combobox'))).toBe(en.decide)
  expect(props.resolve).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en.reload }))
  expect(selectLabel(screen.getByRole('combobox'))).toBe(en.decide)
  expect(screen.getByRole('button', { name: en.decide }).matches(':disabled')).toBe(true)
  pickOption(screen.getByRole('combobox'), en.cancelPlan)
  fireEvent.click(screen.getByRole('button', { name: en.decide }))
  await waitFor(() => {
    expect(props.close).toHaveBeenCalledOnce()
  })
  expect(props.resolve).toHaveBeenCalledExactlyOnceWith({
    ticketId: props.ticket.id,
    revision: 4,
    action: 'cancelPlan',
    expectedRevision: '9',
  })
})

it('requires a fresh review instead of submitting an old decision with a refreshed ticket version', async () => {
  const props = fixture()
  const form = render(<ConflictForm {...props} />)
  const decide = screen.getByRole('button', { name: en.decide })
  expect(decide.matches(':disabled')).toBe(true)
  pickOption(screen.getByRole('combobox'), en.retryWithRevision)
  fireEvent.change(screen.getByRole('textbox', { name: en.reviewedRevision }), { target: { value: 'user-reviewed-9' } })
  const updated: W.WorkflowConflictTicket = {
    ...props.ticket,
    revision: 5,
    diagnostic: { evidence: 'Updated evidence' },
    result: { status: 'conflict', reason: 'Resource changed again', actualRevision: '11' },
  }
  form.rerender(<ConflictForm {...props} ticket={updated} />)
  expect(screen.getByRole('status').textContent).toBe(en.conflict)
  expect(screen.getByText(/Reviewed evidence/)).toBeTruthy()
  expect(screen.queryByText(/Updated evidence/)).toBeNull()
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: en.reviewedRevision }).value).toBe('user-reviewed-9')
  expect(decide.matches(':disabled')).toBe(true)
  fireEvent.click(decide)
  expect(props.resolve).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en.reload }))
  expect(screen.getByText(/Updated evidence/)).toBeTruthy()
  expect(selectLabel(screen.getByRole('combobox'))).toBe(en.decide)
  expect(decide.matches(':disabled')).toBe(true)
  pickOption(screen.getByRole('combobox'), en.retryWithRevision)
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: en.reviewedRevision }).value).toBe('11')
  fireEvent.click(decide)
  await waitFor(() => {
    expect(props.close).toHaveBeenCalledOnce()
  })
  expect(props.resolve).toHaveBeenCalledExactlyOnceWith({
    ticketId: props.ticket.id,
    revision: 5,
    action: 'retryWithRevision',
    expectedRevision: '11',
  })
})

it('keeps the reviewed evidence visible when another window resolves the ticket', () => {
  const props = fixture()
  const form = render(<ConflictForm {...props} />)
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'cancelPlan' } })
  form.rerender(<ConflictForm {...props} ticket={{ ...props.ticket, revision: 5, status: 'resolved' }} />)
  expect(screen.getByRole('button', { name: en.decide }).matches(':disabled')).toBe(true)
  expect(screen.getByText(/Reviewed evidence/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en.reload }))
  expect(screen.getByRole('combobox').matches(':disabled')).toBe(true)
  expect(screen.getByRole<HTMLSelectElement>('combobox').value).toBe('')
  expect(props.resolve).not.toHaveBeenCalled()
})
