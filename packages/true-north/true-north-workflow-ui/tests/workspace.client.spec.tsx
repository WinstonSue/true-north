// @vitest-environment jsdom
/** Lost confirmation replies retain exact reviewed input across dialog remounts. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { WorkspaceForm } from '../src/client/Dialogs.tsx'
import { createWorkflowStore } from '../src/client/store.ts'
import { emptyGraph } from '../src/client/editor-model.ts'
import { en } from '../src/client/locales.ts'
import type {} from '../src/client/index.ts'

afterEach(cleanup)
type Props = Parameters<typeof WorkspaceForm>[0]

function fixture() {
  const store = createWorkflowStore().create()
  const command = 'test.write' as W.WorkflowContributionId
  const review = 'test.review' as W.WorkflowContributionId
  const workspace: W.WorkflowWorkspace = {
    id: 'review' as W.WorkflowWorkspaceId,
    planId: 'plan' as W.WorkflowPlanId,
    nodeKey: 'review',
    contributionId: review,
    commandId: command,
    revision: 2,
    state: { name: 'Initial' },
    status: 'open',
    adoptKey: 'adopt' as W.WorkflowCommandKey,
    submittedInput: null,
    attemptId: null,
    openedAt: null,
    adoptedAt: null,
    lastResult: null,
  }
  const inputSchema = { type: 'object', properties: { name: { type: 'string', title: 'test.name' } } }
  const plan: W.WorkflowPlan = {
    id: workspace.planId,
    revision: 1,
    origin: {
      kind: 'event',
      definitionId: 'definition' as W.WorkflowDefinitionId,
      definitionVersion: 1,
      associationId: 'association' as W.WorkflowAssociationId,
      triggerEventId: 'event' as W.WorkflowEventId,
    },
    status: 'awaiting_interaction',
    graph: emptyGraph(),
    pins: {
      events: {},
      commands: { [command]: { inputSchema } },
      workspaces: { [review]: { inputSchema, producesCommand: command } },
    },
    eventPayload: {},
    startedAt: '2026-10-01T04:00:00Z',
    completedAt: null,
    rollbackStartedAt: null,
    rollbackCompletedAt: null,
    sourceDetachedAt: null,
  }
  function unused(): never {
    throw new Error('Workspace form does not invoke this action')
  }
  store.actions.workspace(workspace)
  const props: Props = {
    schedule: () => {},
    workspace,
    plan,
    t: makeTranslate(en),
    actions: store.actions,
    useStore: bindSnapshotSelector(store),
    label: (key, fallback) => (key === 'test.name' ? 'Name' : fallback),
    useLocalization: bindSnapshotSelector({
      getSnapshot: () => ({ active: 'en', revision: 1 }),
      subscribe: () => () => {},
    }),
    close: vi.fn(),
    saveComposition: unused,
    activateComposition: unused,
    create: unused,
    save: unused,
    publish: unused,
    validate: unused,
    connection: unused,
    sources: unused,
    associate: unused,
    investigate: unused,
    resolve: unused,
    rollback: unused,
    detach: unused,
    recover: unused,
    retryDelivery: unused,
    openEventResource: unused,
    saveWorkspace: vi.fn(),
    confirm: vi.fn(),
  }
  return { store, props }
}

it('reopens a lost-reply confirmation frozen to the submitted fields and retries the same revision', async () => {
  const { props } = fixture()
  const confirm = vi
    .fn<Props['confirm']>()
    .mockRejectedValueOnce(new Error('Connection lost before receipt'))
    .mockResolvedValueOnce({ ok: true, value: { status: 'noop', reason: 'idempotentReplay' } })
  const initial = render(<WorkspaceForm {...props} confirm={confirm} />)
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Reviewed' } })
  fireEvent.click(screen.getByRole('button', { name: en.confirm }))
  await screen.findByText(en.unknown)
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' }).value).toBe('Reviewed')
  initial.unmount()
  render(<WorkspaceForm {...props} confirm={confirm} />)
  expect(screen.getByRole('textbox', { name: 'Name' }).matches(':disabled')).toBe(true)
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' }).value).toBe('Reviewed')
  expect(screen.queryByRole('button', { name: en.saveReview })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.retry }))
  await waitFor(() => {
    expect(props.close).toHaveBeenCalledOnce()
  })
  expect(confirm.mock.calls).toEqual([
    [props.workspace.id, 2, { name: 'Reviewed' }],
    [props.workspace.id, 2, { name: 'Reviewed' }],
  ])
})

it('keeps known no-write confirmation rejections editable', async () => {
  const { props, store } = fixture()
  const confirm = vi
    .fn<Props['confirm']>()
    .mockResolvedValue({ ok: true, value: { status: 'rejected', code: 'validation', reason: 'Name required' } })
  render(<WorkspaceForm {...props} confirm={confirm} />)
  fireEvent.click(screen.getByRole('button', { name: en.confirm }))
  await screen.findByText(en.validation)
  expect(screen.getByRole('textbox', { name: 'Name' }).matches(':disabled')).toBe(false)
  expect(store.getSnapshot().workspaceDrafts[props.workspace.id]?.submission).toBeNull()
})

it('does not turn a failed draft save into a frozen command confirmation', async () => {
  const { props, store } = fixture()
  const saveWorkspace = vi.fn<Props['saveWorkspace']>().mockRejectedValue(new Error('Draft reply lost'))
  render(<WorkspaceForm {...props} saveWorkspace={saveWorkspace} />)
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Unsubmitted draft' } })
  fireEvent.click(screen.getByRole('button', { name: en.saveReview }))
  await screen.findByText(en.unknown)
  expect(props.confirm).not.toHaveBeenCalled()
  expect(store.getSnapshot().workspaceDrafts[props.workspace.id]?.submission).toBeNull()
  expect(screen.getByRole('textbox', { name: 'Name' }).matches(':disabled')).toBe(false)
  expect(screen.queryByRole('button', { name: en.retry })).toBeNull()
})
