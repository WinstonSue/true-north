// @vitest-environment jsdom
/** Exact association navigation retains drafts and waits for the committed row before focusing it. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { LayoutController } from '@deepseek-ai/dsh-client-ui-layout/src/client/service.ts'
import { createLayoutStore } from '@deepseek-ai/dsh-client-ui-layout/src/client/stores.ts'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import { TrueNorthNavigation } from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import { TrueNorthWorkflowNavigation } from '../src/client/index.ts'
import { emptyGraph } from '../src/client/editor-model.ts'
import { brandString } from '@deepseek-ai/dsh-brand'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots'
import type { ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { TrueNorthEntityId, TrueNorthEntityTarget } from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { WorkflowPage } from '../src/client/Page.tsx'
import { createWorkflowStore, workflowAssociationLocation } from '../src/client/store.ts'
import { en } from '../src/client/locales.ts'
import type {} from '../src/client/index.ts'
import type {} from '../src/client/resource.ts'

const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
})
const contexts: Context[] = []
afterEach(async () => {
  cleanup()
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  if (originalScroll) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScroll)
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
})

function target(id: string): TrueNorthEntityTarget {
  return { namespace: 'workflow', collection: 'associations', id: brandString<TrueNorthEntityId>(id) }
}

function snapshot(): W.WorkflowSnapshot {
  return {
    catalog: { resources: {}, events: {}, commands: {}, workspaces: {}, templates: {} },
    recoveryProblem: null,
    definitions: [],
    compositions: [],
    plans: [],
    nodes: [],
    workspaces: [],
    tickets: [],
    events: [],
    deliveryProblems: [],
    associations: ['first', 'association two'].map((id, index) => ({
      id: brandString<W.WorkflowAssociationId>(id),
      revision: index + 1,
      owner: { namespace: 'growth', kind: 'todo', id: brandString<W.WorkflowOwnerResourceId>(`todo-${index}`) },
      definitionId: brandString<W.WorkflowDefinitionId>('completion'),
      versionPolicy: 'pinned',
      pinnedVersion: 1,
      enabled: index === 0,
    })),
  }
}


function pageProps(
  store: ReturnType<ReturnType<typeof createWorkflowStore>['create']>,
  values: Partial<ResourceProtocolMap>,
) {
  function useResource<P extends keyof ResourceProtocolMap>(address: string): ResourceSnapshot<ResourceProtocolMap[P]> {
    if (!address) return { status: 'none', value: undefined, failure: undefined }
    const protocol = new URL(address).hostname as P
    return { status: 'live', value: values[protocol], failure: undefined }
  }
  function unused(): never {
    throw new Error('Navigation does not invoke this operation')
  }
  const associate = vi.fn()
  const props: Parameters<typeof WorkflowPage>[0] = {
    schedule: () => {},
    renderFactorySlot: () => null,
    renderSlot: () => null,
    t: makeTranslate(en),
    label: (_key, fallback) => fallback,
    useStore: bindSnapshotSelector(store),
    actions: store.actions,
    useResource,
    useLocalization: bindSnapshotSelector({
      getSnapshot: () => ({ active: 'en', revision: 1 }),
      subscribe: () => () => {},
    }),
    usePanelInfo: unused,
    useRemoteAccess: unused,
    useSessions: unused,
    useSessionStatus: unused,
    useSessionRetainInfo: unused,
    useWorkspaces: unused,
    useSessionAccess: unused,
    useWorkspaceAccess: unused,
    useContextMenu: unused,
    associate,
    investigate: unused,
    resolve: unused,
    create: unused,
    save: unused,
    publish: unused,
    validate: unused,
    connection: unused,
    sources: unused,
    saveWorkspace: unused,
    confirm: unused,
    rollback: unused,
    detach: unused,
    recover: unused,
    retryDelivery: unused,
    openEventResource: unused,
    saveComposition: unused,
    activateComposition: unused,
  }
  return { props, associate }
}

it('locates a disabled association after observation arrives and preserves the unsubmitted definition draft', () => {
  const data = snapshot(),
    store = createWorkflowStore().create()
  store.actions.open(null)
  const draft = store.getSnapshot().draft
  const id = workflowAssociationLocation(data, target('association two'))
  if (!id) throw new Error('The requested association is missing')
  store.actions.locateAssociation(id)
  const values: Partial<ResourceProtocolMap> = {}
  const { props, associate } = pageProps(store, values)
  const view = render(<WorkflowPage {...props} />)
  expect(view.container.querySelector('[aria-current="true"]')).toBeNull()
  values['true-north-workflow'] = data
  view.rerender(<WorkflowPage {...props} />)
  const row = view.container.querySelector<HTMLElement>('[aria-current="true"]')
  if (!row) throw new Error('The association row was not revealed')
  expect(row.dataset.associationId).toBe(id)
  expect(document.activeElement).toBe(within(row).getByRole('button', { name: en.edit }))
  expect(store.getSnapshot().draft).toEqual(draft)
  expect(associate).not.toHaveBeenCalled()
  const tab = screen.getByRole('button', { name: en.associations })
  tab.focus()
  values['true-north-workflow'] = {
    ...data,
    associations: data.associations.map(value => ({ ...value, revision: value.revision + 1 })),
  }
  view.rerender(<WorkflowPage {...props} />)
  expect(document.activeElement).toBe(tab)
  act(() => {
    store.actions.locateAssociation(id)
  })
  expect(document.activeElement).toBe(within(row).getByRole('button', { name: en.edit }))
})

it('refuses missing associations and other Workflow resource collections', () => {
  const data = snapshot()
  expect(workflowAssociationLocation(data, target('missing'))).toBeNull()
  expect(workflowAssociationLocation(data, { ...target('first'), collection: 'plans' })).toBeNull()
  expect(workflowAssociationLocation(data, { ...target('first'), namespace: 'growth' })).toBeNull()
})

const workflowPanel = 'true-north-workflow' as MainPanelId
function NavigationRoot({ renderSlot }: PropsRenderSlots<'main'>) {
  return renderSlot('main', {}, { entryKey: workflowPanel })
}
async function navigationFixture() {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SlotRegistry)
  ctx.slots.register({ name: 'root', children: { main: { kind: 'keyed', scope: 'root' } } }, NavigationRoot)
  const definition = createWorkflowStore()
  const created: ReturnType<typeof definition.create>[] = []
  const create = vi.fn((scopeKey?: string) => {
    const instance = definition.create(scopeKey)
    created.push(instance)
    return instance
  })
  const handle = { ...definition, create }
  const removePanel = ctx.slots.register({ name: 'main', key: workflowPanel, store: handle }, () => null)
  const layoutStore = createLayoutStore().create()
  const layout = new LayoutController(
    layoutStore.actions,
    id => ctx.slots.entries('main').some(entry => entry.options.key === id),
    {
      getSnapshot: () => layoutStore.getSnapshot().panelInfo,
      subscribe: listener => layoutStore.subscribe(listener),
    },
  )
  ctx.reflect.provide('layout', layout)
  ctx.effect(() => () => { layout.dispose() }, 'pending review test: layout')
  await ctx.plugin(TrueNorthNavigation)
  const lifetime = new AbortController()
  const navigation = new TrueNorthWorkflowNavigation(ctx, workflowPanel, handle, lifetime.signal)
  const unprovide = ctx.reflect.provide('trueNorthWorkflowNavigation', navigation)
  const release = ctx.effect(() => async () => {
    lifetime.abort()
    await unprovide()
  }, 'pending review test: provider')
  const actions = ctx.slots.rootActions(handle)
  const store = created[0]
  if (!store) throw new Error('Native root actions did not initialize the registered store')
  return { ctx, handle, create, store, actions, layout, navigation, release, removePanel }
}

function pendingReview() {
  const command = brandString<W.WorkflowContributionId>('test.write'),
    review = brandString<W.WorkflowContributionId>('test.review')
  const workspace: W.WorkflowWorkspace = {
    id: brandString<W.WorkflowWorkspaceId>('review'),
    planId: brandString<W.WorkflowPlanId>('plan'),
    nodeKey: 'review',
    contributionId: review,
    commandId: command,
    revision: 2,
    state: { name: 'Initial' },
    status: 'open',
    adoptKey: brandString<W.WorkflowCommandKey>('adopt'),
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
      definitionId: brandString<W.WorkflowDefinitionId>('definition'),
      definitionVersion: 1,
      associationId: brandString<W.WorkflowAssociationId>('association'),
      triggerEventId: brandString<W.WorkflowEventId>('event'),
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
  return { workspace, plan }
}

it('opens pending reviews through the registered root instance and retains authored and submitted drafts', async () => {
  const f = await navigationFixture(),
    { workspace, plan } = pendingReview()
  f.actions.open(null)
  f.actions.raw('start', { raw: 'unfinished', canonical: undefined, error: true })
  f.actions.workspace(workspace)
  f.actions.workspaceFields(workspace.id, { name: 'Reviewed' })
  f.actions.submitWorkspace(workspace.id, { name: 'Reviewed' })
  const composition: W.WorkflowCompositionDraft = {
    id: brandString<W.WorkflowCompositionId>('one-off'), revision: 3, title: 'Keep this draft',
    nodes: [], edges: [], pins: { events: {}, commands: {}, workspaces: {} },
    createdAt: '2026-10-01T04:00:00Z', updatedAt: '2026-10-01T04:00:00Z',
  }
  f.actions.reviewComposition(composition)
  f.actions.submitComposition(composition.id, { kind: 'activate', revision: 3 })
  const before = f.store.getSnapshot()
  expect(f.ctx.trueNorthWorkflowNavigation.openPending()).toBe(true)
  expect(f.layout.panelInfo.getSnapshot().activePanelId).toBe(workflowPanel)
  expect(f.store.getSnapshot()).toEqual({ ...before, tab: 'issues', editing: false })
  expect(f.create).toHaveBeenCalledOnce()
  const values = { 'true-north-workflow': { ...snapshot(), plans: [plan], workspaces: [workspace] } }
  const { props } = pageProps(f.store, values)
  render(<WorkflowPage {...props} label={(key, fallback) => key === 'test.name' ? 'Name' : fallback} />)
  expect(screen.queryByText(en.noIssues)).toBeNull()
  expect(screen.getByRole('button', { name: `${en.issues} · 1` }).getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(screen.getByRole('button', { name: en.review }))
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' }).value).toBe('Reviewed')
  expect(screen.getByRole('textbox', { name: 'Name' }).matches(':disabled')).toBe(true)
  expect(screen.getByRole('button', { name: en.retry })).toBeTruthy()
  expect(f.store.getSnapshot().workspaceDrafts[workspace.id]).toEqual(before.workspaceDrafts[workspace.id])
  expect(f.navigation.openPending()).toBe(true)
  expect(f.create).toHaveBeenCalledOnce()
})

it('uses a pre-admitted confirmation navigation without beginning a replacement request', async () => {
  const f = await navigationFixture()
  const signal = f.ctx.layout.beginNavigation()
  const begin = vi.spyOn(f.ctx.layout, 'beginNavigation')
  expect(f.navigation.openPending(signal)).toBe(true)
  expect(begin).not.toHaveBeenCalled()
  expect(f.layout.panelInfo.getSnapshot().activePanelId).toBe(workflowPanel)
  expect(f.store.getSnapshot().tab).toBe('issues')
  begin.mockRestore()
})

it('rejects a confirmation navigation superseded before its result without changing the current panel or authored state', async () => {
  const f = await navigationFixture()
  f.actions.open(null)
  const before = f.store.getSnapshot()
  const signal = f.ctx.layout.beginNavigation()
  f.ctx.layout.selectPanel(null)
  expect(signal.aborted).toBe(true)
  expect(f.navigation.openPending(signal)).toBe(false)
  expect(f.layout.panelInfo.getSnapshot().activePanelId).toBeNull()
  expect(f.store.getSnapshot()).toEqual(before)
})

it('supersedes an older entity read and does not later overwrite a newer user navigation', async () => {
  const f = await navigationFixture(),
    waiting = Promise.withResolvers<(() => void) | null>(),
    oldCommit = vi.fn()
  const remove = f.ctx.trueNorthNavigation.register('workflow', workflowPanel, () => waiting.promise)
  f.ctx.effect(() => () => { waiting.resolve(oldCommit) }, 'pending review test: settle admitted read')
  const old = f.ctx.trueNorthNavigation.open('tn://workflow/associations/older')
  expect(f.navigation.openPending()).toBe(true)
  f.actions.tab('events')
  f.layout.selectPanel(null)
  waiting.resolve(oldCommit)
  expect(await old).toEqual({ status: 'superseded' })
  expect(oldCommit).not.toHaveBeenCalled()
  expect(f.store.getSnapshot().tab).toBe('events')
  expect(f.layout.panelInfo.getSnapshot().activePanelId).toBeNull()
  await remove()
})

it('honors a synchronous newer navigation during a store update', async () => {
  const f = await navigationFixture()
  const unsubscribe = f.store.subscribe(() => { f.layout.selectPanel(null) })
  expect(f.navigation.openPending()).toBe(false)
  expect(f.layout.panelInfo.getSnapshot().activePanelId).toBeNull()
  unsubscribe()
})

it('makes held service references inactive before provider release and never uses a removed root store', async () => {
  const f = await navigationFixture(),
    held = f.ctx.trueNorthWorkflowNavigation
  expect(held.openPending()).toBe(true)
  await f.release()
  f.actions.tab('events')
  f.layout.selectPanel(null)
  const pending = f.layout.beginNavigation()
  expect(held.openPending()).toBe(false)
  expect(pending.aborted).toBe(false)
  expect(f.store.getSnapshot().tab).toBe('events')
  f.removePanel()
  expect(held.openPending()).toBe(false)
  expect(f.create).toHaveBeenCalledOnce()
})

it('refuses a missing main registration without cancelling another pending navigation', async () => {
  const f = await navigationFixture()
  f.removePanel()
  const pending = f.layout.beginNavigation()
  expect(f.navigation.openPending()).toBe(false)
  expect(pending.aborted).toBe(false)
  expect(f.layout.panelInfo.getSnapshot().activePanelId).toBeNull()
  const replacement = createWorkflowStore()
  f.ctx.slots.register({ name: 'main', key: workflowPanel, store: replacement }, () => null)
  expect(f.navigation.openPending()).toBe(false)
  expect(pending.aborted).toBe(false)
  expect(f.create).toHaveBeenCalledOnce()
})

it('reopens an unresolved association from its retained request when the association row is absent', async () => {
  const f = await navigationFixture(), record = snapshot().associations[0]!
  const key = JSON.stringify(['association', record.id])
  f.actions.association(key, record)
  f.actions.submitAssociation(key, {
    commandId: brandString<W.WorkflowAssociationCommandId>('reviewed-request'),
    input: {
      owner: record.owner, expectedRevision: record.revision, definitionId: record.definitionId,
      versionPolicy: record.versionPolicy, pinnedVersion: record.pinnedVersion, enabled: record.enabled,
    },
  })
  f.actions.associationUnknown(key, brandString<W.WorkflowAssociationCommandId>('reviewed-request'))
  f.actions.tab('associations')
  const values = { 'true-north-workflow': { ...snapshot(), associations: [] } }
  const { props, associate } = pageProps(f.store, values)
  const initial = render(<WorkflowPage {...props} />)
  expect(screen.queryByText(en.noAssociations)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.retry }))
  expect(within(screen.getByRole('dialog')).getByRole('button', { name: en.retry }).matches(':disabled')).toBe(false)
  initial.unmount()
  const pending = f.store.getSnapshot().associationDrafts[key]?.submission
  render(<WorkflowPage {...props} />)
  fireEvent.click(screen.getByRole('button', { name: en.retry }))
  expect(within(screen.getByRole('dialog')).getByRole('combobox', { name: en.workflow }).matches(':disabled')).toBe(true)
  expect(f.store.getSnapshot().associationDrafts[key]?.submission).toEqual(pending)
  expect(associate).not.toHaveBeenCalled()
})

it('opens the exact notification review and preserves an already authored confirmation draft', () => {
  const data = snapshot(), store = createWorkflowStore().create()
  const command = brandString<W.WorkflowContributionId>('test.inspect')
  const review = brandString<W.WorkflowContributionId>('test.review')
  const fields = { type: 'object', properties: { name: { type: 'string' } } }
  const workspace: W.WorkflowWorkspace = {
    id: brandString<W.WorkflowWorkspaceId>('specific review'), planId: brandString<W.WorkflowPlanId>('plan'),
    nodeKey: 'review', contributionId: review, commandId: command, revision: 2, state: { name: 'Stored' },
    status: 'open', adoptKey: brandString<W.WorkflowCommandKey>('adopt'), submittedInput: null,
    attemptId: null, openedAt: null, adoptedAt: null, lastResult: null,
  }
  data.workspaces.push(workspace)
  data.plans.push({
    id: workspace.planId, revision: 1,
    origin: { kind: 'event', definitionId: brandString<W.WorkflowDefinitionId>('definition'), definitionVersion: 1,
      associationId: brandString<W.WorkflowAssociationId>('association'), triggerEventId: brandString<W.WorkflowEventId>('event') },
    status: 'awaiting_interaction', graph: emptyGraph(), eventPayload: {},
    pins: { events: {}, commands: { [command]: { inputSchema: fields, readOnly: true } },
      workspaces: { [review]: { inputSchema: fields, producesCommand: command } } },
    startedAt: '2026-11-14T00:00:00Z', completedAt: null, rollbackStartedAt: null, rollbackCompletedAt: null, sourceDetachedAt: null,
  })
  store.actions.workspace(workspace)
  store.actions.workspaceFields(workspace.id, { name: 'Authored review' })
  store.actions.locateReview({ kind: 'workspace', id: workspace.id })
  const { props } = pageProps(store, { 'true-north-workflow': data })
  render(<WorkflowPage {...props} />)
  const dialog = screen.getByRole('dialog', { name: en.reviewTitle })
  expect(within(dialog).getByRole<HTMLInputElement>('textbox').value).toBe('Authored review')
  const [close] = within(dialog).getAllByRole('button', { name: en.close })
  if (!close) throw new Error('Expected the confirmation close action')
  fireEvent.click(close)
  const ticket: W.WorkflowConflictTicket = {
    id: brandString<W.WorkflowTicketId>('specific ticket'), revision: 3, planId: workspace.planId,
    nodeKey: 'review', attemptId: null, commandId: command, phase: 'command',
    result: { status: 'conflict', reason: 'Independent change', actualRevision: '2' },
    diagnostic: {}, allowedActions: ['cancelPlan'], status: 'open', openedAt: null,
  }
  data.tickets.push(ticket)
  act(() => { store.actions.locateReview({ kind: 'ticket', id: ticket.id }) })
  expect(screen.getByRole('dialog', { name: en.conflictTitle })).toBeDefined()
  expect(store.getSnapshot().workspaceDrafts[workspace.id]?.fields).toEqual({ name: 'Authored review' })
})
