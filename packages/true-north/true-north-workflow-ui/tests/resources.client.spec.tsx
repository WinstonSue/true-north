// @vitest-environment jsdom
/** Named association choices preserve explicit selection and reviewed revisions across external changes. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import { WorkflowAssociationController } from '../src/client/association-controller.ts'
import { associationDraftKey, createWorkflowStore } from '../src/client/store.ts'
import { brandString } from '@deepseek-ai/dsh-brand'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ResourceProtocol, ResourceProtocolMap, ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { AssociationForm } from '../src/client/Dialogs.tsx'
import { emptyGraph } from '../src/client/editor-model.ts'
import { en } from '../src/client/locales.ts'

const contexts: Context[] = []
afterEach(async () => {
  cleanup()
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})
type Props = Parameters<typeof AssociationForm>[0]
const first: W.WorkflowResourceOwner = {
  namespace: 'expense',
  kind: 'transaction',
  id: 'one' as W.WorkflowOwnerResourceId,
}
const second: W.WorkflowResourceOwner = { ...first, id: 'two' as W.WorkflowOwnerResourceId }
const definition: W.WorkflowDefinition = {
  id: 'definition' as W.WorkflowDefinitionId,
  revision: 2,
  title: 'Published receipt review',
  description: '',
  graph: emptyGraph(),
  status: 'published',
  currentVersion: 1,
  sourceTemplateKey: null,
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
}
function association(revision = 1): W.WorkflowAssociation {
  return {
    id: 'association' as W.WorkflowAssociationId,
    revision,
    owner: first,
    definitionId: definition.id,
    versionPolicy: 'latest_published',
    pinnedVersion: null,
    enabled: true,
  }
}
const panelId = 'true-north-workflow' as MainPanelId
function AssociationRoot({ renderSlot }: PropsRenderSlots<'main'>) {
  return renderSlot('main', {}, { entryKey: panelId })
}
type Send = ConstructorParameters<typeof WorkflowAssociationController>[3]

async function fixture(existing: W.WorkflowAssociation | null = null) {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SlotRegistry)
  ctx.slots.register({ name: 'root', children: { main: { kind: 'keyed', scope: 'root' } } }, AssociationRoot)
  const handle = createWorkflowStore()
  const instances: ReturnType<typeof handle.create>[] = []
  const create = vi.fn((scopeKey?: string) => {
    const instance = handle.create(scopeKey)
    instances.push(instance)
    return instance
  })
  const send = vi.fn<Send>()
  const controller = new WorkflowAssociationController(ctx, panelId, { ...handle, create }, send)
  const disposeMain = ctx.effect(function* () {
    yield ctx.slots.register({ name: 'main', key: panelId, store: controller.store }, () => null)
    yield () => controller.dispose()
  })
  const actions = ctx.slots.rootActions(controller.store)
  const store = instances[0]
  if (!store) throw new Error('The native root store was not created')
  const draftKey = associationDraftKey(existing?.id ?? null)
  actions.association(draftKey, existing)
  const state = { failed: false, missing: false }
  const addresses: string[] = []
  function useResource<P extends ResourceProtocol>(address: string): ResourceSnapshot<ResourceProtocolMap[P]> {
    addresses.push(address)
    if (!address) return { status: 'none', value: undefined, failure: undefined }
    const url = new URL(address)
    const value =
      url.hostname === 'true-north-workflow-resource'
        ? state.missing
          ? null
          : { owner: first, title: 'Selected receipt', detail: 'CNY 12.30' }
        : url.searchParams.get('q') === 'absent'
          ? { items: [], nextOffset: null }
          : url.searchParams.get('offset') === '2'
            ? { items: [{ owner: second, title: 'Second receipt' }], nextOffset: null }
            : { items: [{ owner: first, title: 'First receipt' }], nextOffset: 2 }
    return {
      status: state.failed ? 'failed' : 'live',
      value: state.failed ? undefined : value,
      failure: state.failed ? new RemoteError('business-workflow/resource-read', 'Unavailable', {}) : undefined,
    } as ResourceSnapshot<ResourceProtocolMap[P]>
  }
  function unused(): never {
    throw new Error('Association does not invoke this action')
  }
  const props: Props = {
    schedule: () => {},
    draftKey,
    actions,
    useStore: bindSnapshotSelector(store),
    associations: existing ? [existing] : [],
    definitions: [definition],
    templates: {},
    resourceKinds: { 'expense.transaction': { nameKey: 'expense.transactions' } },
    useResource,
    label: (key, fallback) => (key === 'expense.transactions' ? 'Transactions' : fallback),
    t: makeTranslate(en),
    useLocalization: bindSnapshotSelector({
      getSnapshot: () => ({ active: 'en', revision: 1 }),
      subscribe: () => () => {},
    }),
    associate: vi.fn((key: string) => controller.submit(key)),
    close: vi.fn(),
    saveComposition: unused,
    activateComposition: unused,
    create: unused,
    save: unused,
    publish: unused,
    validate: unused,
    connection: unused,
    sources: unused,
    investigate: unused,
    resolve: unused,
    rollback: unused,
    detach: unused,
    recover: unused,
    retryDelivery: unused,
    openEventResource: unused,
    saveWorkspace: unused,
    confirm: unused,
  }
  return { props, state, addresses, send, controller, store, ctx, disposeMain, create }
}
function pickOption(combobox: HTMLElement, label: string) {
  fireEvent.mouseDown(combobox)
  const target = Array.from(document.querySelectorAll<HTMLElement>('[class*="-select-item-option"]'))
    .filter(item => item.getAttribute('title') === label || item.textContent === label)
    .at(-1)
  if (!target) throw new Error(`Select option "${label}" not found`)
  fireEvent.click(target)
}

function chooseFirst(): void {
  pickOption(screen.getByRole('combobox', { name: en.resourceKind }), 'Transactions')
  fireEvent.click(screen.getByRole('radio', { name: 'First receipt' }))
  pickOption(screen.getByRole('combobox', { name: en.workflow }), definition.title)
}

it('keeps the selected target across paging, empty searches and failed reads without submitting on Enter', async () => {
  const { props, state, addresses } = await fixture()
  const view = render(<AssociationForm {...props} />)
  chooseFirst()
  fireEvent.click(screen.getByRole('button', { name: en.nextResources }))
  expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Second receipt' }).checked).toBe(false)
  expect(screen.getByText('Selected receipt')).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en.previousResources }))
  expect(screen.getByRole<HTMLInputElement>('radio', { name: 'First receipt' }).checked).toBe(true)
  fireEvent.change(screen.getByRole('textbox', { name: en.searchResources }), { target: { value: 'absent' } })
  fireEvent.keyDown(screen.getByRole('textbox', { name: en.searchResources }), { key: 'Enter' })
  expect(screen.getByText(en.noResources)).toBeDefined()
  expect(screen.getByText('Selected receipt')).toBeDefined()
  expect(props.associate).not.toHaveBeenCalled()
  state.failed = true
  view.rerender(<AssociationForm {...props} />)
  expect(screen.getAllByText(en.resourceReadFailed).length).toBeGreaterThan(0)
  expect(screen.getByText('expense · transaction · one')).toBeDefined()
  expect(addresses.some(value => value.includes('offset=2'))).toBe(true)
})

it('submits only a named choice and refuses invalid pinned versions', async () => {
  const { props, send: associate } = await fixture()
  associate.mockResolvedValue({ ok: false, error: new RemoteError('business-workflow/resource-read', 'Unavailable', {}) })
  render(<AssociationForm {...props} />)
  chooseFirst()
  pickOption(screen.getByRole('combobox', { name: en.policy }), en.pinned)
  fireEvent.change(screen.getByRole('spinbutton', { name: en.versionNumber }), { target: { value: '1.5' } })
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.saveAssociation }).disabled).toBe(true)
  fireEvent.change(screen.getByRole('spinbutton', { name: en.versionNumber }), { target: { value: '2' } })
  fireEvent.click(screen.getByRole('button', { name: en.saveAssociation }))
  await screen.findByText(en.unknown)
  expect(associate.mock.calls[0]?.[1]).toEqual({
    owner: first,
    expectedRevision: null,
    definitionId: definition.id,
    versionPolicy: 'pinned',
    pinnedVersion: 2,
    enabled: true,
  })
  expect(screen.getByText('Selected receipt')).toBeDefined()
  expect(props.close).not.toHaveBeenCalled()
})

it('requires explicit reload before editing an association discovered for a new selection', async () => {
  const { props, send: associate } = await fixture()
  const current = association(4)
  associate.mockResolvedValue({ ok: true, value: { status: 'updated', value: { ...current, revision: 5 } } })
  render(<AssociationForm {...props} associations={[current]} />)
  chooseFirst()
  expect(screen.getByText(en.associationExists)).toBeDefined()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.saveAssociation }).disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: en.reload }))
  expect(screen.queryByRole('combobox', { name: en.resourceKind })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.saveAssociation }))
  await waitFor(() => {
    expect(props.close).toHaveBeenCalledOnce()
  })
  expect(associate.mock.calls[0]?.[1].expectedRevision).toBe(4)
})

it('retains the reviewed revision through external updates and removal until explicit reload', async () => {
  const { props } = await fixture(association())
  const view = render(<AssociationForm {...props} />)
  view.rerender(<AssociationForm {...props} associations={[association(2)]} />)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.saveAssociation }).disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: en.reload }))
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.saveAssociation }).disabled).toBe(false)
  view.rerender(<AssociationForm {...props} associations={[]} />)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.saveAssociation }).disabled).toBe(true)
  expect(props.associate).not.toHaveBeenCalled()
})

it('refreshes the selected resource name without changing the target or saving the association', async () => {
  const { props, state, addresses } = await fixture(association())
  state.missing = true
  render(<AssociationForm {...props} />)
  expect(screen.getByText(en.resourceMissing)).toBeDefined()
  state.missing = false
  fireEvent.click(screen.getByRole('button', { name: en.refreshResource }))
  expect(screen.getByText('Selected receipt')).toBeDefined()
  expect(addresses.some(address => address.includes('revision=1'))).toBe(true)
  expect(props.associate).not.toHaveBeenCalled()
})

it.each(['deleted', 'unavailable'] as const)(
  'keeps an existing %s target inspectable and allows explicit disable',
  async (mode) => {
    const { props, state, send: associate } = await fixture(association())
    state.missing = true
    associate.mockResolvedValue({
      ok: true,
      value: { status: 'updated', value: { ...association(), revision: 2, enabled: false } },
    })
    render(
      <AssociationForm
        {...props}
        resourceKinds={mode === 'unavailable' ? {} : props.resourceKinds}
      />,
    )
    expect(screen.getByText(en[mode === 'deleted' ? 'resourceMissing' : 'unavailable'])).toBeDefined()
    expect(screen.getByText('expense · transaction · one')).toBeDefined()
    expect(screen.queryByRole('radio')).toBeNull()
    fireEvent.click(screen.getByRole('checkbox', { name: en.enabled }))
    fireEvent.click(screen.getByRole('button', { name: en.saveAssociation }))
    await waitFor(() => {
      expect(props.close).toHaveBeenCalledOnce()
    })
    expect(associate.mock.calls[0]?.[1]).toMatchObject({ owner: first, expectedRevision: 1, enabled: false })
  },
)

it('shows the localized template title when selecting an association without editing its stored identity', async () => {
  const { props } = await fixture()
  const key = brandString<W.WorkflowContributionId>('expense.todoCompleteExpenseConfirm')
  const imported = { ...definition, sourceTemplateKey: key, title: 'expense.template' }
  props.definitions = [imported]
  props.templates = { [key]: { nameKey: imported.title, graph: imported.graph } }
  props.label = (value, fallback) => (value === imported.title ? 'Record spending after a to-do' : fallback)
  render(<AssociationForm {...props} />)
  fireEvent.mouseDown(screen.getByRole('combobox', { name: en.workflow }))
  expect(screen.getByTitle('Record spending after a to-do')).toBeDefined()
  expect(imported.title).toBe('expense.template')
  expect(props.associate).not.toHaveBeenCalled()
})

it('retains an unknown association across navigation and retries its exact request after target, definition and CAS changes', async () => {
  const f = await fixture(association())
  f.send.mockRejectedValueOnce(new Error('Reply lost after association commit')).mockResolvedValueOnce({
    ok: true, value: { status: 'updated', value: association(2) },
  })
  const firstView = render(<AssociationForm {...f.props} />)
  fireEvent.click(screen.getByRole('button', { name: en.saveAssociation }))
  await screen.findByText(en.unknown)
  const pending = f.store.getSnapshot().associationDrafts[f.props.draftKey]?.submission
  expect(pending).toBeDefined()
  firstView.unmount()
  f.state.missing = true
  f.store.actions.association(f.props.draftKey, association(9))
  f.store.actions.editAssociation(f.props.draftKey, { owner: second, enabled: false })
  f.store.actions.reloadAssociation(f.props.draftKey, association(9))
  render(<AssociationForm {...f.props} associations={[association(9)]} definitions={[]} resourceKinds={{}} />)
  expect(screen.getByRole('combobox', { name: en.workflow }).matches(':disabled')).toBe(true)
  expect(screen.getByRole('checkbox', { name: en.enabled }).matches(':disabled')).toBe(true)
  expect(screen.queryByRole('button', { name: en.reload })).toBeNull()
  expect(screen.getByRole('button', { name: en.retry }).matches(':disabled')).toBe(false)
  expect(f.store.getSnapshot().associationDrafts[f.props.draftKey]?.submission).toEqual(pending)
  fireEvent.click(screen.getByRole('button', { name: en.retry }))
  await waitFor(() => { expect(f.props.close).toHaveBeenCalledOnce() })
  expect(f.send.mock.calls).toHaveLength(2)
  expect(f.send.mock.calls[1]).toEqual(f.send.mock.calls[0])
  expect(f.send.mock.calls[1]?.[1]).toMatchObject({ owner: first, expectedRevision: 1, enabled: true })
})

it('retains unsaved fields across remount and releases a known conflict only for explicit reload and a new request', async () => {
  const f = await fixture(association())
  f.send.mockResolvedValueOnce({ ok: true, value: { status: 'conflict', actualRevision: 2 } })
    .mockResolvedValueOnce({ ok: true, value: { status: 'updated', value: association(3) } })
  const initial = render(<AssociationForm {...f.props} />)
  pickOption(screen.getByRole('combobox', { name: en.policy }), en.pinned)
  fireEvent.change(screen.getByRole('spinbutton', { name: en.versionNumber }), { target: { value: '7' } })
  initial.unmount()
  const reopened = render(<AssociationForm {...f.props} />)
  expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: en.versionNumber }).value).toBe('7')
  expect(f.send).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en.saveAssociation }))
  await waitFor(() => { expect(f.store.getSnapshot().associationDrafts[f.props.draftKey]?.notice).toBe('conflict') })
  expect(f.store.getSnapshot().associationDrafts[f.props.draftKey]?.submission).toBeNull()
  expect(screen.getByRole('button', { name: en.saveAssociation }).matches(':disabled')).toBe(true)
  expect(await f.controller.submit(f.props.draftKey)).toBe(false)
  expect(f.send).toHaveBeenCalledOnce()
  expect(f.send.mock.calls[0]?.[1]).toMatchObject({ expectedRevision: 1, pinnedVersion: 7 })
  reopened.rerender(<AssociationForm {...f.props} associations={[association(2)]} />)
  expect(screen.getByRole('combobox', { name: en.workflow }).matches(':disabled')).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: en.reload }))
  fireEvent.click(screen.getByRole('button', { name: en.saveAssociation }))
  await waitFor(() => { expect(f.props.close).toHaveBeenCalledOnce() })
  expect(f.send.mock.calls[1]?.[0]).not.toBe(f.send.mock.calls[0]?.[0])
  expect(f.send.mock.calls[1]?.[1].expectedRevision).toBe(2)
})

it('keeps late completion out of a newer dialog while settling the original active root request', async () => {
  const f = await fixture(association())
  const entered = Promise.withResolvers<undefined>(), result = Promise.withResolvers<Awaited<ReturnType<Send>>>()
  f.send.mockImplementation(() => { entered.resolve(undefined); return result.promise })
  onTestFinished(() => { result.resolve({ ok: true, value: { status: 'updated', value: association(2) } }) })
  const initial = render(<AssociationForm {...f.props} />)
  fireEvent.click(screen.getByRole('button', { name: en.saveAssociation }))
  await entered.promise
  initial.unmount()
  const second = { ...association(), id: brandString<W.WorkflowAssociationId>('other-association'), owner: { ...first, id: brandString<W.WorkflowOwnerResourceId>('two') } }
  const otherKey = associationDraftKey(second.id)
  f.store.actions.association(otherKey, second)
  const closeOther = vi.fn()
  render(<AssociationForm {...f.props} draftKey={otherKey} associations={[second]} close={closeOther} />)
  await act(async () => {
    result.resolve({ ok: true, value: { status: 'updated', value: association(2) } })
    await f.controller.submit(f.props.draftKey)
  })
  expect(f.store.getSnapshot().associationDrafts[f.props.draftKey]).toBeUndefined()
  expect(f.store.getSnapshot().associationDrafts[otherKey]?.owner).toEqual(second.owner)
  expect(f.props.close).not.toHaveBeenCalled()
  expect(closeOther).not.toHaveBeenCalled()
})

it('blocks stale admission and drains an in-flight request before releasing main without late store writes', async () => {
  const f = await fixture(association())
  const entered = Promise.withResolvers<undefined>(), result = Promise.withResolvers<Awaited<ReturnType<Send>>>()
  f.send.mockImplementation(() => { entered.resolve(undefined); return result.promise })
  onTestFinished(() => { result.resolve({ ok: true, value: { status: 'updated', value: association(2) } }) })
  const request = f.controller.submit(f.props.draftKey)
  expect(f.controller.submit(f.props.draftKey)).toBe(request)
  await entered.promise
  const pending = f.store.getSnapshot()
  const disposalEntered = Promise.withResolvers<undefined>()
  const dispose = f.controller.dispose.bind(f.controller)
  const disposeSpy = vi.spyOn(f.controller, 'dispose').mockImplementation(() => {
    const operation = dispose()
    disposalEntered.resolve(undefined)
    return operation
  })
  onTestFinished(() => { disposeSpy.mockRestore() })
  let released = false
  const stopping = f.disposeMain().then(() => { released = true })
  await disposalEntered.promise
  expect(released).toBe(false)
  expect(f.ctx.slots.entries('main').some(entry => entry.store === f.controller.store)).toBe(true)
  expect(await f.controller.submit(f.props.draftKey)).toBe(false)
  result.resolve({ ok: true, value: { status: 'updated', value: association(2) } })
  expect(await request).toBe(false)
  await stopping
  expect(released).toBe(true)
  expect(f.store.getSnapshot()).toBe(pending)
  expect(f.ctx.slots.entries('main').some(entry => entry.store === f.controller.store)).toBe(false)
  expect(await f.controller.submit(f.props.draftKey)).toBe(false)
  expect(() => f.controller.store.create()).toThrow('inactive')
  expect(f.create).toHaveBeenCalledOnce()
})

it('does not create a fallback instance before renderer adoption and reuses only the adopted root instance', async () => {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SlotRegistry)
  ctx.slots.register({ name: 'root', children: { main: { kind: 'keyed', scope: 'root' } } }, AssociationRoot)
  const handle = createWorkflowStore(), create = vi.spyOn(handle, 'create'), send = vi.fn<Send>()
  const controller = new WorkflowAssociationController(ctx, panelId, handle, send)
  ctx.slots.register({ name: 'main', key: panelId, store: controller.store }, () => null)
  ctx.effect(() => () => controller.dispose(), 'association test: adopted root')
  expect(await controller.submit(associationDraftKey(null))).toBe(false)
  expect(create).not.toHaveBeenCalled()
  ctx.slots.rootActions(controller.store)
  const instance = controller.store.create()
  expect(controller.store.create()).toBe(instance)
  expect(create).toHaveBeenCalledOnce()
  expect(send).not.toHaveBeenCalled()
  await controller.dispose()
  expect(await controller.submit(associationDraftKey(null))).toBe(false)
})

it.each(['notFound', 'rejected'] as const)('unfreezes authored fields only after a known %s decision', async (status) => {
  const f = await fixture(association())
  f.send.mockResolvedValue({ ok: true, value: status === 'notFound' ? { status } : { status, issues: [] } })
  render(<AssociationForm {...f.props} />)
  fireEvent.click(screen.getByRole('button', { name: en.saveAssociation }))
  await waitFor(() => { expect(f.store.getSnapshot().associationDrafts[f.props.draftKey]?.notice).toBe(status === 'notFound' ? 'notFound' : 'validation') })
  expect(f.store.getSnapshot().associationDrafts[f.props.draftKey]?.submission).toBeNull()
  expect(screen.getByRole('combobox', { name: en.workflow }).matches(':disabled')).toBe(false)
  expect(screen.queryByRole('button', { name: en.retry })).toBeNull()
  expect(f.props.close).not.toHaveBeenCalled()
})
