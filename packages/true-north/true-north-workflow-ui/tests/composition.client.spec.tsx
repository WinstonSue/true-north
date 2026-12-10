// @vitest-environment jsdom
/** Saved one-off intent and activation retain separate, exact human review decisions. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { CompositionReview } from '../src/client/Composition.tsx'
import { createWorkflowStore } from '../src/client/store.ts'
import { en } from '../src/client/locales.ts'
import type {} from '../src/client/index.ts'

afterEach(cleanup)
type Props = Parameters<typeof CompositionReview>[0]
function fixture() {
  const commandId = 'test.book' as W.WorkflowContributionId
  const value: W.WorkflowCompositionDraft = {
    id: 'composition' as W.WorkflowCompositionId,
    revision: 1,
    title: 'Receipt queue',
    nodes: [],
    edges: [
      { key: 'receipts', from: 'first', to: 'second', commands: [{ commandId, input: { amount: 2 }, bindings: [] }] },
    ],
    pins: {
      events: {},
      workspaces: {},
      commands: {
        [commandId]: {
          readOnly: true,
          inputSchema: { type: 'object', properties: { amount: { type: 'number', title: 'test.amount' } } },
        },
      },
    },
    createdAt: '2026-10-01T04:00:00Z',
    updatedAt: '2026-10-01T04:00:00Z',
  }
  const store = createWorkflowStore().create()
  store.actions.reviewComposition(value)
  function unused(): never {
    throw new Error('Composition review does not invoke this action')
  }
  const props: Props = {
    schedule: () => {},
    value,
    t: makeTranslate(en),
    actions: store.actions,
    useStore: bindSnapshotSelector(store),
    useResource: unused,
    label: (key, fallback) => (key === 'test.amount' ? 'Amount' : fallback),
    useLocalization: bindSnapshotSelector({
      getSnapshot: () => ({ active: 'en', revision: 1 }),
      subscribe: () => () => {},
    }),
    saveComposition: vi.fn(),
    activateComposition: vi.fn(),
    activated: vi.fn(),
    close: vi.fn(),
    create: unused,
    save: unused,
    publish: unused,
    validate: unused,
    connection: unused,
    sources: unused,
    associate: unused,
    saveWorkspace: unused,
    confirm: unused,
    investigate: unused,
    resolve: unused,
    rollback: unused,
    detach: unused,
    recover: unused,
    retryDelivery: unused,
    openEventResource: unused,
  }
  return { props, store }
}

it('requires saved, explicitly approved fields before activating and never activates during save', async () => {
  const { props, store } = fixture()
  const next = structuredClone(props.value)
  next.revision = 2
  next.edges[0]!.commands[0]!.input.amount = 7
  const save = vi
    .fn<Props['saveComposition']>()
    .mockResolvedValue({ ok: true, value: { status: 'updated', value: next } })
  const view = render(<CompositionReview {...props} saveComposition={save} />)
  fireEvent.change(screen.getByRole('textbox', { name: 'Amount' }), { target: { value: '7' } })
  expect(screen.getByRole('checkbox').hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
  await waitFor(() => {
    expect(store.getSnapshot().compositionDrafts[props.value.id]?.revision).toBe(2)
  })
  expect(save).toHaveBeenCalledWith(props.value.id, 1, expect.objectContaining({ edges: next.edges }))
  expect(props.activateComposition).not.toHaveBeenCalled()
  await screen.findByText(en.saved)
  expect(screen.queryByText(en.conflict)).toBeNull()
  expect(screen.getByRole('status').textContent).toBe(en.compositionSyncing)
  expect(screen.getByRole('checkbox').hasAttribute('disabled')).toBe(true)
  expect(screen.getByRole('button', { name: en.reload }).hasAttribute('disabled')).toBe(true)
  view.rerender(<CompositionReview {...props} value={next} saveComposition={save} />)
  expect(screen.queryByText(en.compositionSyncing)).toBeNull()
  expect(screen.getByRole('button', { name: 'Approve and start' }).hasAttribute('disabled')).toBe(true)
  expect(screen.getByRole('checkbox').hasAttribute('disabled')).toBe(false)
  fireEvent.click(screen.getByRole('checkbox'))
  expect(screen.getByRole('button', { name: 'Approve and start' }).hasAttribute('disabled')).toBe(false)
})

it('retains an uncertain activation across remount and retries its reviewed revision unchanged', async () => {
  const { props, store } = fixture()
  const activate = vi
    .fn<Props['activateComposition']>()
    .mockRejectedValueOnce(new Error('Lost reply'))
    .mockResolvedValueOnce({ ok: true, value: { status: 'conflict', actualRevision: 2 } })
  const first = render(<CompositionReview {...props} activateComposition={activate} />)
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: 'Approve and start' }))
  await screen.findByText(en.unknown)
  first.unmount()
  render(<CompositionReview {...props} activateComposition={activate} />)
  expect(screen.getByRole('textbox', { name: 'Name' }).hasAttribute('disabled')).toBe(true)
  expect(screen.getByRole('button', { name: 'Reload current version' }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Retry unchanged submission' }))
  await screen.findByText(en.conflict)
  expect(activate.mock.calls).toEqual([
    [props.value.id, 1],
    [props.value.id, 1],
  ])
  expect(store.getSnapshot().compositionDrafts[props.value.id]?.submission).toBeNull()
})

it('retains an uncertain save and refuses to replace its fields before the exact retry settles', async () => {
  const { props, store } = fixture()
  const save = vi
    .fn<Props['saveComposition']>()
    .mockRejectedValueOnce(new Error('Lost save reply'))
    .mockResolvedValueOnce({ ok: true, value: { status: 'conflict', actualRevision: 2 } })
  const first = render(<CompositionReview {...props} saveComposition={save} />)
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Edited queue' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
  await screen.findByText(en.unknown)
  first.unmount()
  store.actions.reloadComposition({ ...props.value, revision: 2, title: 'Other editor' })
  render(<CompositionReview {...props} saveComposition={save} />)
  expect(screen.getByRole('textbox', { name: 'Name' }).getAttribute('value')).toBe('Edited queue')
  expect(screen.getByRole('textbox', { name: 'Name' }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Retry unchanged submission' }))
  await screen.findByText(en.conflict)
  expect(save.mock.calls[0]).toEqual(save.mock.calls[1])
  expect(props.activateComposition).not.toHaveBeenCalled()
})

it('preserves a local review on an external edit until the user explicitly reloads', () => {
  const { props } = fixture()
  const view = render(<CompositionReview {...props} />)
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Local review' } })
  view.rerender(<CompositionReview {...props} value={{ ...props.value, revision: 2, title: 'Other editor' }} />)
  expect(screen.getByRole('alert').textContent).toBe(en.conflict)
  expect(screen.getByRole('textbox', { name: 'Name' }).getAttribute('value')).toBe('Local review')
  expect(screen.getByRole('button', { name: 'Save draft' }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Reload current version' }))
  expect(screen.getByRole('textbox', { name: 'Name' }).getAttribute('value')).toBe('Other editor')
  expect(props.activateComposition).not.toHaveBeenCalled()
})

it('allows an unchanged draft to be resaved after activation reports changed capability metadata', async () => {
  const { props } = fixture()
  const activate = vi
    .fn<Props['activateComposition']>()
    .mockResolvedValue({
      ok: true,
      value: {
        status: 'rejected',
        issues: [{ code: 'unknown-contribution', message: 'Capabilities changed; save and review again' }],
      },
    })
  const save = vi
    .fn<Props['saveComposition']>()
    .mockResolvedValue({ ok: true, value: { status: 'updated', value: { ...props.value, revision: 2 } } })
  render(<CompositionReview {...props} activateComposition={activate} saveComposition={save} />)
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: 'Approve and start' }))
  await screen.findByText(en.validation)
  expect(screen.getByRole('button', { name: 'Save draft' }).hasAttribute('disabled')).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
  await screen.findByText(en.saved)
  expect(save).toHaveBeenCalledWith(props.value.id, 1, {
    title: props.value.title,
    nodes: props.value.nodes,
    edges: props.value.edges,
  })
})
