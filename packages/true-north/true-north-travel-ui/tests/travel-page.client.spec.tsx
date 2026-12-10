// @vitest-environment jsdom
/** Actual native travel controls preserve review, request ordering and uncertain submissions. */
import { brandString } from '@deepseek-ai/dsh-brand'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import { TravelController, type TravelPorts } from '../src/client/controller.ts'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots'
import type { ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type * as T from '@deepseek-ai/dsh-true-north-travel/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { TravelPage } from '../src/client/Page.tsx'
import { TravelWorkbenchEditor, travelWorkbenchEditor } from '../src/client/WorkbenchActions.tsx'
import { createTravelStore, findTravelLocation } from '../src/client/store.ts'
import { decisionFor, editorFor } from '../src/client/commands.ts'
import { en } from '../src/client/locales.ts'
import type {} from '../src/client/index.ts'
import type {} from '../src/client/resource.ts'
import type { TrueNorthEntityId } from '@deepseek-ai/dsh-true-north-ui/client/navigation'
const contexts: Context[] = []
afterEach(async () => { cleanup(); await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose())) })
function pickOption(combobox: HTMLElement, label: string) {
  fireEvent.mouseDown(combobox)
  const options = Array.from(document.querySelectorAll<HTMLElement>('[class*="-select-item-option"]')).filter(
    item => item.getAttribute('title') === label || item.textContent === label,
  )
  const target = options.at(-1)
  if (!target) throw new Error(`Select option "${label}" not found`)
  fireEvent.click(target)
}

function pickDate(input: HTMLElement, value: string) {
  fireEvent.mouseDown(input)
  fireEvent.change(input, { target: { value } })
  fireEvent.keyDown(input, { key: 'Enter' })
}

const panelId = 'true-north-travel' as MainPanelId
function TravelRoot({ renderSlot }: PropsRenderSlots<'main'>) { return renderSlot('main', {}, { entryKey: panelId }) }
type Props = Parameters<typeof TravelPage>[0]
async function fixture() {
  const meta = { revision: 1, createdAt: '2026-11-13T00:00:00Z', updatedAt: '2026-11-13T00:00:00Z' }
  const trip: T.TravelTripDetail = {
    ...meta,
    id: 'trip' as T.TravelId,
    title: 'Long weekend trip',
    currency: 'CNY',
    status: 'planning',
    origin: 'Shanghai',
    destination: 'Hangzhou',
    startAt: '2026-11-20T08:00',
    endAt: '2026-11-20T10:00',
    legs: [
      {
        ...meta,
        id: 'leg' as T.TravelId,
        tripId: 'trip' as T.TravelId,
        origin: 'Shanghai',
        destination: 'Hangzhou',
        departAt: '2026-11-20T08:00',
        arriveAt: '2026-11-20T10:00',
        mode: 'train',
        status: 'planned',
        sequence: 0,
      },
    ],
    activities: [],
    purchases: [],
    actions: [
      {
        ...meta,
        id: 'action' as T.TravelId,
        tripId: 'trip' as T.TravelId,
        title: 'Leave early',
        scheduleMode: 'absolute',
        absoluteDueAt: '2026-11-20T07:00',
        dueAt: '2026-11-20T07:00',
        completionEffect: 'action_only',
        status: 'pending',
        syncState: 'local',
      },
    ],
  }
  const workflow: W.WorkflowSnapshot = {
    catalog: {
      events: {},
      commands: {},
      workspaces: {},
      templates: {},
      resources: {},
    },
    recoveryProblem: null,
    definitions: [
      {
        ...meta,
        id: 'dispatch-definition' as W.WorkflowDefinitionId,
        title: 'Create reviewed task',
        description: '',
        status: 'published',
        currentVersion: 1,
        sourceTemplateKey: null,
        graph: {
          schemaVersion: 1,
          start: {
            eventContributionId: 'travel.actionDispatchRequested' as W.WorkflowContributionId,
          },
          rollbackPolicy: 'confirmThenCompensate',
          nodes: [],
          edges: [],
          bindings: [],
        },
      },
    ],
    associations: [],
    plans: [],
    nodes: [],
    workspaces: [],
    tickets: [],
    events: [],
    deliveryProblems: [],
    compositions: [],
  }
  const data: T.TravelSnapshot = { trips: [trip], limits: { maxTripComponents: 1000 } }
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SlotRegistry)
  ctx.slots.register({ name: 'root', children: { main: { kind: 'keyed', scope: 'root' } } }, TravelRoot)
  const handle = createTravelStore(), instances: ReturnType<typeof handle.create>[] = []
  const create = vi.fn((scopeKey?: string) => { const value = handle.create(scopeKey); instances.push(value); return value })
  const ports = {
    execute: vi.fn<TravelPorts['execute']>(),
    associate: vi.fn<TravelPorts['associate']>(),
    receipt: vi.fn<TravelPorts['receipt']>().mockResolvedValue({ ok: true, value: null }),
  }
  const controller = new TravelController(ctx, { kind: 'main', id: panelId }, { ...handle, create }, ports)
  const disposeMain = ctx.effect(function* () {
    yield ctx.slots.register({ name: 'main', key: panelId, store: controller.store }, () => null)
    yield () => controller.dispose()
  })
  ctx.slots.rootActions(controller.store)
  const store = instances[0]
  if (!store) throw new Error('Travel native root instance was not adopted')
  function unused(): never { throw new Error('Travel page does not read this framework seat') }
  const values: Partial<ResourceProtocolMap> = { 'true-north-travel': data, 'true-north-travel-workflow': workflow }
  function useResource<P extends keyof ResourceProtocolMap>(address: string): ResourceSnapshot<ResourceProtocolMap[P]> {
    return {
      status: 'live',
      value: values[new URL(address).hostname as P],
      failure: undefined,
    }
  }
  const props: Props = {
    backToPlugins: () => {},
    renderFactorySlot: () => null,
    t: makeTranslate(en),
    useResource,
    useStore: bindSnapshotSelector(store),
    actions: store.actions,
    useLanguage: bindSnapshotSelector({
      getSnapshot: () => 'en',
      subscribe: () => () => {
      },
    }),
    submit: vi.fn(() => controller.submit()),
    paste: vi.fn(),
    navigate: vi.fn().mockResolvedValue({
      status: 'notFound',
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
  }
  return { props, store, trip, data, workflow, ports, controller, disposeMain, ctx, create }
}
function selectTrip() { fireEvent.click(screen.getByRole('button', { name: en.overview })) }

it('edits the selected Travel child through its workbench store without replacing the main draft', async () => {
  const f = await fixture()
  const action = f.trip.actions[0]!
  const reload = vi.fn(async () => {})
  const target = { namespace: 'travel', collection: 'actions', id: brandString<TrueNorthEntityId>(action.id) }
  const owner = { uri: `tn://travel/actions/${action.id}`, target, signal: new AbortController().signal, visible: true, reload }
  function WorkbenchRoot({ renderSlot }: PropsRenderSlots<'trueNorth.workbench.recordActions'>) {
    return renderSlot('trueNorth.workbench.recordActions', owner, { entryKey: 'travel' })
  }
  f.store.actions.open(editorFor('trip', f.trip))
  const mainDraft = f.store.getSnapshot().editor
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SlotRegistry)
  ctx.slots.register({ name: 'root', children: {
    'trueNorth.workbench.recordActions': { kind: 'keyed', scope: 'root' },
  } }, WorkbenchRoot)
  const handle = createTravelStore(), scoped = handle.create()
  const controller = new TravelController(ctx, { kind: 'workbench' }, { ...handle, create: () => scoped }, f.ports)
  ctx.effect(function* () {
    yield ctx.slots.register({ name: 'trueNorth.workbench.recordActions', key: 'travel', store: controller.store }, () => null)
    yield () => controller.dispose()
  })
  ctx.slots.rootActions(controller.store)
  f.ports.execute.mockResolvedValue({ ok: true, value: {
    status: 'applied', resource: { uri: `tn://travel/actions/${action.id}`, revision: action.revision + 1 }, output: {},
  } })
  render(<TravelWorkbenchEditor {...f.props} {...owner}
    readEditor={async () => travelWorkbenchEditor(f.trip, target)} submit={() => controller.submit()}
    actions={scoped.actions} useStore={bindSnapshotSelector(scoped)} />)
  fireEvent.click(screen.getByRole('button', { name: en.edit }))
  const editor = await screen.findByRole('dialog', { name: en.action })
  fireEvent.click(within(editor).getByRole('button', { name: en.confirm }))
  await waitFor(() => { expect(reload).toHaveBeenCalledOnce() })
  expect(f.ports.execute).toHaveBeenCalledWith(expect.objectContaining({
    kind: 'updateAction', id: action.id, expectedRevision: action.revision,
  }), expect.any(String))
  expect(f.store.getSnapshot().editor).toEqual(mainDraft)
})

it('edits a local-clock itinerary only after explicit confirmation', async () => {
  const f = await fixture(), execute = vi.fn<TravelPorts['execute']>().mockResolvedValue({
    ok: true,
    value: {
      status: 'applied',
      resource: {
        uri: 'tn://travel/trips/new',
        revision: 1,
      },
      output: {},
    },
  })
  f.ports.execute = execute
  render(<TravelPage {...f.props}/>)
  fireEvent.click(screen.getByRole('button', { name: en.newTrip }))
  const dialog = screen.getByRole('dialog', { name: en.newTrip })
  fireEvent.change(within(dialog).getByLabelText(en.titleField), { target: { value: 'New itinerary' } })
  fireEvent.change(within(dialog).getByLabelText(en.origin), { target: { value: 'Shanghai' } })
  fireEvent.change(within(dialog).getByLabelText(en.destination), { target: { value: 'Hangzhou' } })
  pickDate(within(dialog).getByLabelText(en.departAt), '2026-11-20 08:00')
  pickDate(within(dialog).getByLabelText(en.arriveAt), '2026-11-20 10:00')
  const preparation = within(within(dialog).getByRole('region', { name: en.sectionActions }))
  expect(within(dialog).queryByRole('region', { name: en.sectionPurchases })).toBeNull()
  const add = preparation.getByRole('button', { name: en.addAction })
  fireEvent.click(add)
  fireEvent.click(screen.getByRole('menuitem', { name: en.preparationPurchase }))
  const purchase = within(preparation.getByRole('group', { name: en.preparationPurchase }))
  fireEvent.change(purchase.getByLabelText(en.titleField), { target: { value: 'Train ticket' } })
  expect(preparation.queryByRole('group', { name: en.preparationAction })).toBeNull()
  fireEvent.click(add)
  fireEvent.click(screen.getByRole('menuitem', { name: en.preparationAction }))
  const action = within(preparation.getByRole('group', { name: en.preparationAction }))
  fireEvent.change(action.getByLabelText(en.titleField), { target: { value: 'Check availability' } })
  pickDate(action.getByLabelText(en.absoluteDueAt), '2026-11-19 12:00')
  pickOption(action.getByRole('combobox', { name: en.purchaseLink }), 'Train ticket')
  expect(execute).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: en.confirm }))
  await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  const submitted = execute.mock.calls[0]?.[0] as { input?: { purchases?: { key: string }[] } } | undefined
  const purchaseKey = submitted?.input?.purchases?.[0]?.key
  expect(purchaseKey).toBeTruthy()
  expect(execute.mock.calls[0]?.[0]).toMatchObject({
    kind: 'createTrip',
    input: {
      title: 'New itinerary',
      legs: [
        expect.objectContaining({
          departAt: '2026-11-20T08:00',
        }),
      ],
      purchases: [{ key: purchaseKey, title: 'Train ticket', kind: 'other' }],
      actions: [{ title: 'Check availability', absoluteDueAt: '2026-11-19T12:00', purchaseKey }],
    },
  })
})
it('retains a frozen unknown completion across remount and retries exactly the same identity', async () => {
  const f = await fixture(), action = f.trip.actions[0]!, execute = vi.fn<TravelPorts['execute']>().mockResolvedValueOnce({
    ok: false,
    error: new RemoteError('travel/storage', 'Lost reply', {}),
  }).mockResolvedValueOnce({
    ok: true,
    value: {
      status: 'noop',
      resource: {
        uri: 'tn://travel/actions/action',
        revision: 2,
      },
      output: {},
    },
  })
  f.store.actions.open(decisionFor('complete', f.trip, action, { kind: 'completeAction', id: action.id, expectedRevision: 1 }))
  f.ports.execute = execute
  const first = render(<TravelPage {...f.props}/>)
  fireEvent.click(screen.getByRole('button', { name: en.confirm }))
  await screen.findByRole('alert')
  first.unmount()
  f.ports.execute = execute
  render(<TravelPage {...f.props}/>)
  expect(screen.getByRole('button', { name: en.cancel }).matches(':disabled')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: en.retry }))
  await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  expect(execute.mock.calls[0]).toEqual(execute.mock.calls[1])
})
it('keeps an in-flight request disabled while its panel remounts', async () => {

  const
    f = await fixture(),
    result = Promise.withResolvers<RemoteResult<T.TravelCommandResult>>(),
    execute = vi.fn<TravelPorts['execute']>().mockReturnValue(result.promise),
    action = f.trip.actions[0]!
  f.store.actions.open(decisionFor('complete', f.trip, action, { kind: 'completeAction', id: action.id, expectedRevision: 1 }))
  f.ports.execute = execute
  onTestFinished(() => { result.resolve({ ok: false, error: new RemoteError('travel/storage', 'Fixture stopped', {}) }) })
  const first = render(<TravelPage {...f.props}/>)
  fireEvent.click(screen.getByRole('button', { name: en.confirm }))
  first.unmount()
  f.ports.execute = execute
  render(<TravelPage {...f.props}/>)
  expect(screen.getByRole('button', { name: en.retry }).matches(':disabled')).toBe(true)
  expect(execute).toHaveBeenCalledOnce()
  result.resolve({ ok: false, error: new RemoteError('travel/storage', 'Lost reply', {}) })
  await screen.findByRole('alert')
  expect(screen.getByRole('button', { name: en.retry }).matches(':disabled')).toBe(false)
})
it('locates the exact travel row while preserving an unresolved reviewed submission', async () => {
  const f = await fixture(), action = f.trip.actions[0]!
  render(<TravelPage {...f.props}/>)
  selectTrip()
  fireEvent.click(screen.getByRole('button', { name: en.actions }))
  const row = screen.getByRole('heading', { name: action.title }).closest('article')!, scroll = vi.fn()
  row.scrollIntoView = scroll
  f.store.actions.open(decisionFor('complete', f.trip, action, { kind: 'completeAction', id: action.id, expectedRevision: 1 }))
  const location = findTravelLocation(f.data, 'tn://travel/actions/action')!
  act(() => { f.store.actions.locate(location) })
  await waitFor(() => { expect(document.activeElement).toBe(row) })
  expect(scroll).toHaveBeenCalledWith({ block: 'nearest' })
  expect(f.store.getSnapshot().editor?.intent).toMatchObject({ id: 'action', expectedRevision: 1 })
  expect(findTravelLocation(f.data, 'tn://travel/legs/leg')).toEqual({ tripId: 'trip', tab: 'route', recordId: 'leg' })
  expect(findTravelLocation(f.data, 'tn://travel/actions/missing')).toBeNull()
  expect(findTravelLocation(f.data, 'tn://growth/actions/action')).toBeNull()
})
it('opens the exact external URI and reports a missing linked record without a domain write', async () => {
  const f = await fixture(), navigate = vi.fn<Props['navigate']>().mockResolvedValue({ status: 'notFound' })
  f.trip.actions[0]!.externalUri = 'tn://growth/todos/exact-task'
  f.trip.actions[0]!.externalRevision = '7'
  render(<TravelPage {...f.props} navigate={navigate}/>)
  selectTrip()
  fireEvent.click(screen.getByRole('button', { name: en.actions }))
  fireEvent.click(screen.getByRole('button', { name: en.openExternal }))
  await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe(en.missingLink) })
  expect(navigate).toHaveBeenCalledExactlyOnceWith('tn://growth/todos/exact-task')
  expect(f.ports.execute).not.toHaveBeenCalled()
  expect(screen.getByText('tn://growth/todos/exact-task · 7')).toBeDefined()
})
it('keeps the reviewed trip revision until the user explicitly reloads after a conflict', async () => {
  const f = await fixture(), execute = vi.fn<TravelPorts['execute']>().mockResolvedValue({
    ok: true,
    value: {
      status: 'conflict',
      expectedRevision: 1,
      actualRevision: 2,
      resource: {
        uri: 'tn://travel/trips/trip',
        revision: 2,
      },
    },
  })
  f.ports.execute = execute
  const view = render(<TravelPage {...f.props}/>)
  selectTrip()
  fireEvent.click(screen.getByRole('button', {
    name: en.editTrip,
  }))
  const dialog = screen.getByRole('dialog', { name: en.editTrip })
  fireEvent.change(within(dialog).getByLabelText(en.titleField), { target: { value: 'Reviewed title' } })
  fireEvent.click(within(dialog).getByRole('button', { name: en.confirm }))
  await screen.findByRole('alert')
  f.data.trips[0] = { ...f.trip, revision: 2, title: 'Other window title' }
  view.rerender(<TravelPage {...f.props}/>)
  expect(within(dialog).getByRole<HTMLInputElement>('textbox', { name: en.titleField }).value).toBe('Reviewed title')
  expect(execute.mock.calls[0]?.[0]).toMatchObject({ expectedRevision: 1 })
  fireEvent.click(within(dialog).getByRole('button', { name: en.reload }))
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: en.titleField }).value).toBe('Other window title')
})
it('does not turn an edited child into a new record when that child disappears', async () => {
  const f = await fixture(), execute = vi.fn<TravelPorts['execute']>().mockResolvedValue({
    ok: true,
    value: {
      status: 'notFound',
      uri: 'tn://travel/actions/action',
    },
  })
  f.store.actions.open(editorFor('action', f.trip, f.trip.actions[0]))
  f.ports.execute = execute
  const view = render(<TravelPage {...f.props}/>)
  fireEvent.change(screen.getByLabelText(en.titleField), { target: { value: 'Still my reviewed action' } })
  fireEvent.click(screen.getByRole('button', { name: en.confirm }))
  await screen.findByRole('alert')
  f.data.trips[0] = { ...f.trip, revision: 2, actions: [] }
  view.rerender(<TravelPage {...f.props}/>)
  fireEvent.click(screen.getByRole('button', { name: en.reload }))
  expect(screen.getByRole('alert').textContent).toBe(en.missing)
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: en.titleField }).value).toBe('Still my reviewed action')
  fireEvent.click(screen.getByRole('button', { name: en.confirm }))
  await waitFor(() => { expect(execute).toHaveBeenCalledTimes(2) })
  expect(execute.mock.calls[1]?.[0]).toMatchObject({ kind: 'updateAction', id: 'action', expectedRevision: 1 })
})
it('retains a new child draft when the user explicitly reloads the parent revision', async () => {
  const f = await fixture(), execute = vi.fn<TravelPorts['execute']>().mockResolvedValueOnce({
    ok: true,
    value: {
      status: 'conflict',
      expectedRevision: 1,
      actualRevision: 2,
      resource: {
        uri: 'tn://travel/trips/trip',
        revision: 2,
      },
    },
  }).mockResolvedValueOnce({
    ok: true,
    value: {
      status: 'applied',
      resource: {
        uri: 'tn://travel/actions/new',
        revision: 1,
      },
      output: {},
    },
  })
  f.store.actions.open(editorFor('action', f.trip))
  f.ports.execute = execute
  const view = render(<TravelPage {...f.props}/>)
  fireEvent.change(screen.getByLabelText(en.titleField), { target: { value: 'New authored action' } })
  pickDate(screen.getByLabelText(en.absoluteDueAt), '2026-11-20 06:00')
  fireEvent.click(screen.getByRole('button', { name: en.confirm }))
  await screen.findByRole('alert')
  f.data.trips[0] = { ...f.trip, revision: 2 }
  view.rerender(<TravelPage {...f.props}/>)
  fireEvent.click(screen.getByRole('button', { name: en.reload }))
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: en.titleField }).value).toBe('New authored action')
  fireEvent.click(screen.getByRole('button', { name: en.confirm }))
  await waitFor(() => { expect(execute).toHaveBeenCalledTimes(2) })
  expect(execute.mock.calls[1]?.[0]).toMatchObject({
    kind: 'createAction',
    expectedTripRevision: 2,
    input: {
      title: 'New authored action',
      absoluteDueAt: '2026-11-20T06:00',
    },
  })
  expect(execute.mock.calls[0]?.[1]).not.toBe(execute.mock.calls[1]?.[1])
})
it('requires a published workflow choice, saves its association and only then requests dispatch', async () => {
  const f = await fixture(), execute = vi.fn<TravelPorts['execute']>().mockResolvedValue({
      ok: true,
      value: {
        status: 'applied',
        resource: {
          uri: 'tn://travel/actions/action',
          revision: 1,
        },
        output: {},
      },
    }), associate = vi.fn<TravelPorts['associate']>().mockImplementation(async (_id, input) => ({
      ok: true,
      value: {
        status: 'updated',
        value: {
          ...input,
          definitionId: 'dispatch-definition' as W.WorkflowDefinitionId,
          id: 'association' as W.WorkflowAssociationId,
          revision: 1,
        },
      },
    }))
  f.ports.execute = execute; f.ports.associate = associate
  render(<TravelPage {...f.props}/>)
  selectTrip()
  fireEvent.click(screen.getByRole('button', {
    name: en.actions,
  }))
  fireEvent.click(screen.getByRole('button', {
    name: en.dispatch,
  }))
  const dialog = screen.getByRole('dialog', { name: en.dispatch })
  expect(within(dialog).getByRole('button', { name: en.startWorkflow }).matches(':disabled')).toBe(true)
  pickOption(within(dialog).getByRole('combobox', { name: en.workflow }), 'Create reviewed task')
  expect(execute).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: en.startWorkflow }))
  await waitFor(() => { expect(execute).toHaveBeenCalledOnce() })
  expect(associate.mock.calls[0]?.[1]).toMatchObject({
    owner: {
      namespace: 'travel',
      kind: 'action',
      id: 'action',
    },
    expectedRevision: null,
    definitionId: 'dispatch-definition',
  })
  expect(associate.mock.invocationCallOrder[0]).toBeLessThan(execute.mock.invocationCallOrder[0]!)
  expect(execute.mock.calls[0]?.[0]).toEqual({ kind: 'requestActionDispatch', id: 'action', expectedRevision: 1 })
})
it('reconciles an uncertain association before retrying the unchanged travel request', async () => {
  const f = await fixture(), execute = vi.fn<TravelPorts['execute']>().mockResolvedValue({
      ok: true,
      value: {
        status: 'applied',
        resource: {
          uri: 'tn://travel/actions/action',
          revision: 1,
        },
        output: {},
      },
    }), associate = vi.fn<TravelPorts['associate']>().mockResolvedValue({
      ok: false,
      error: new RemoteError('travel/storage', 'Lost association reply', {}),
    })
  f.ports.execute = execute; f.ports.associate = associate
  const view = render(<TravelPage {...f.props}/>)
  selectTrip()
  fireEvent.click(screen.getByRole('button', {
    name: en.actions,
  }))
  fireEvent.click(screen.getByRole('button', {
    name: en.dispatch,
  }))
  pickOption(screen.getByRole('combobox', { name: en.workflow }), 'Create reviewed task')
  fireEvent.click(screen.getByRole('button', {
    name: en.startWorkflow,
  }))
  await screen.findByRole('alert')
  expect(execute).not.toHaveBeenCalled()
  expect(screen.getByRole('combobox', { name: en.workflow }).matches(':disabled')).toBe(true)
  f.workflow.associations.push({
    id: 'association' as W.WorkflowAssociationId,
    revision: 1,
    owner: {
      namespace: 'travel',
      kind: 'action',
      id: 'action' as W.WorkflowOwnerResourceId,
    },
    definitionId: 'dispatch-definition' as W.WorkflowDefinitionId,
    enabled: true,
    versionPolicy: 'latest_published',
    pinnedVersion: null,
  })
  f.ports.receipt.mockResolvedValue({ ok: true, value: { status: 'updated', value: f.workflow.associations[0]! } })
  view.unmount()
  f.ports.execute = execute; f.ports.associate = associate
  render(<TravelPage {...f.props}/>)
  fireEvent.click(screen.getByRole('button', { name: en.retry }))
  await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  expect(associate).toHaveBeenCalledOnce()
  expect(execute).toHaveBeenCalledOnce()
})

it('sends explicitly pasted text to the native assistant entry without applying a travel command', async () => {
  const f = await fixture()
  render(<TravelPage {...f.props} />)
  fireEvent.click(screen.getByRole('button', { name: en.pasteItinerary }))
  const dialog = screen.getByRole('dialog', { name: en.pasteItinerary })
  expect(within(dialog).getByRole('button', { name: en.sendToAssistant }).matches(':disabled')).toBe(true)
  fireEvent.change(within(dialog).getByRole('textbox', { name: en.pasteText }), { target: { value: '  Train to Hangzhou\nReturn Sunday  ' } })
  expect(f.props.paste).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: en.sendToAssistant }))
  expect(f.props.paste).toHaveBeenCalledExactlyOnceWith('Train to Hangzhou\nReturn Sunday')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(f.ports.execute).not.toHaveBeenCalled()
  expect(f.ports.associate).not.toHaveBeenCalled()
})

it('shows travel progress on the list and the next leg, pending actions and sync problems in detail', async () => {
  const f = await fixture(), base = f.trip.actions[0]!
  f.trip.actions = Array.from({ length: 7 }, (_value, index) => ({ ...base, id: `prepare-${index}` as T.TravelId, title: `Preparation ${index}`, syncState: index === 0 ? 'conflict' : 'local', lastSyncError: index === 0 ? 'travel.sync.stale' : undefined }))
  f.trip.actions.push({ ...base, id: 'completed-prepare' as T.TravelId, title: 'Completed preparation', status: 'done' })
  f.trip.legs.unshift({ ...f.trip.legs[0]!, id: 'finished-leg' as T.TravelId, destination: 'Old destination', status: 'done' })
  const purchase = { tripId: f.trip.id, createdAt: f.trip.createdAt, updatedAt: f.trip.updatedAt, revision: 1, kind: 'ticket' as const, procurementStatus: 'secured' as const, paymentStatus: 'paid' as const, currency: 'CNY' as const }
  f.trip.purchases = [
    { ...purchase, id: 'linked-ticket' as T.TravelId, title: 'Linked ticket', amount: 12.3, accountingState: 'linked' },
    { ...purchase, id: 'unlinked-ticket' as T.TravelId, title: 'Unlinked paid ticket', amount: 80, procurementStatus: 'ordering', accountingState: 'conflict', lastSyncError: 'Provider booking changed' },
  ]
  render(<TravelPage {...f.props} />)
  expect(screen.getByText('Purchases secured 1/2')).toBeDefined()
  expect(screen.getByText('Actions completed 1/8')).toBeDefined()
  expect(screen.getByText(/Linked ledger amount .*12\.30/)).toBeDefined()
  expect(screen.queryByText(/Linked ledger amount .*92\.30/)).toBeNull()
  selectTrip()
  const next = screen.getByRole('heading', { name: en.nextLeg }).closest('article')!
  expect(next.textContent).toContain('Hangzhou')
  expect(next.textContent).not.toContain('Old destination')
  const upcoming = screen.getByRole('heading', { name: en.upcomingActions }).closest('article')!
  expect(upcoming.textContent).toContain('Preparation 4')
  expect(upcoming.textContent).not.toContain('Preparation 5')
  const problems = screen.getByRole('heading', { name: en.syncProblems }).closest('article')!
  expect(problems.textContent).toContain(en.syncStale)
  expect(problems.textContent).toContain('Unlinked paid ticket')
  expect(problems.textContent).toContain('Provider booking changed')
  const procurement = screen.getByRole('heading', { name: en.purchases }).closest('article')!
  expect(procurement.textContent).toContain('12.30')
  expect(procurement.textContent).not.toContain('92.30')
  fireEvent.click(screen.getByRole('button', { name: en.actions }))
  expect(screen.getByText(en.syncStale)).toBeDefined()
})

function requestEditor(f: Awaited<ReturnType<typeof fixture>>) {
  const action = f.trip.actions[0]!, definitionId = f.workflow.definitions[0]!.id
  const editor = decisionFor('dispatch', f.trip, action, { kind: 'requestActionDispatch', id: action.id, expectedRevision: action.revision })
  return { ...editor, kind: 'request' as const, workflow: {
    event: 'actionDispatchRequested' as const, owner: { namespace: 'travel', kind: 'action', id: brandString<W.WorkflowOwnerResourceId>(action.id) },
    association: null, definitionId,
  } }
}
function associationResult(f: Awaited<ReturnType<typeof fixture>>): W.WorkflowMutationResult<W.WorkflowAssociation | null> {
  const editor = requestEditor(f)
  return { status: 'updated', value: { id: 'saved-selection' as W.WorkflowAssociationId, revision: 1, owner: editor.workflow.owner,
    definitionId: editor.workflow.definitionId, versionPolicy: 'latest_published', pinnedVersion: null, enabled: true } }
}

it('retains exact association and domain identities through receipt-read uncertainty, resend and later domain uncertainty', async () => {
  const f = await fixture()
  f.store.actions.open(requestEditor(f))
  f.ports.associate.mockRejectedValueOnce(new Error('Association reply lost')).mockResolvedValueOnce({ ok: true, value: associationResult(f) })
  f.ports.receipt.mockRejectedValueOnce(new Error('Receipt read unavailable')).mockResolvedValueOnce({ ok: true, value: null })
  f.ports.execute.mockRejectedValueOnce(new Error('Domain reply lost')).mockResolvedValueOnce({ ok: true, value: {
    status: 'noop', resource: { uri: 'tn://travel/actions/action', revision: 2 }, output: {},
  } })
  const view = render(<TravelPage {...f.props} />)
  fireEvent.click(screen.getByRole('button', { name: en.startWorkflow }))
  await screen.findByRole('alert')
  const frozen = f.store.getSnapshot().pending
  expect(frozen?.association?.attempted).toBe(true)
  expect(f.ports.execute).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en.retry }))
  await waitFor(() => { expect(f.ports.receipt).toHaveBeenCalledOnce(); expect(f.store.getSnapshot().submitting).toBe(false) })
  expect(f.ports.execute).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en.retry }))
  await waitFor(() => { expect(f.ports.execute).toHaveBeenCalledOnce(); expect(f.store.getSnapshot().submitting).toBe(false) })
  expect(f.ports.associate.mock.calls[1]).toEqual(f.ports.associate.mock.calls[0])
  expect(f.ports.receipt.mock.calls[0]).toEqual(f.ports.associate.mock.calls[0])
  view.unmount()
  f.workflow.definitions = []
  f.workflow.associations = []
  render(<TravelPage {...f.props} />)
  fireEvent.click(screen.getByRole('button', { name: en.retry }))
  await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  expect(f.ports.execute.mock.calls[1]).toEqual(f.ports.execute.mock.calls[0])
  expect(f.ports.associate).toHaveBeenCalledTimes(2)
  expect(f.ports.receipt).toHaveBeenCalledTimes(2)
  expect(f.ports.execute.mock.calls[1]?.[1]).toBe(frozen?.id)
})

it('does not send a domain command after a known association conflict and assigns a new identity to the next reviewed request', async () => {
  const f = await fixture(), editor = requestEditor(f)
  f.store.actions.open(editor)
  f.ports.associate.mockResolvedValueOnce({ ok: true, value: { status: 'conflict', actualRevision: 3 } })
    .mockResolvedValueOnce({ ok: true, value: associationResult(f) })
  f.ports.execute.mockResolvedValue({ ok: true, value: { status: 'applied', resource: { uri: 'tn://travel/actions/action', revision: 1 }, output: {} } })
  expect(await f.controller.submit()).toBe(false)
  expect(f.ports.execute).not.toHaveBeenCalled()
  expect(f.store.getSnapshot().pending).toBeNull()
  expect(f.store.getSnapshot().editor?.commandId).not.toBe(editor.commandId)
  f.store.actions.close()
  const replacement = requestEditor(f), saved = associationResult(f)
  if (saved.status !== 'updated' || !saved.value) throw new Error('The reviewed workflow association was not saved')
  f.store.actions.open({ ...replacement, workflow: { ...replacement.workflow, association: { ...saved.value, revision: 3 } } })
  expect(await f.controller.submit()).toBe(true)
  expect(f.ports.associate.mock.calls[1]?.[0]).not.toBe(f.ports.associate.mock.calls[0]?.[0])
  expect(f.ports.associate.mock.calls[1]?.[1].expectedRevision).toBe(3)
})

it.each(['association', 'domain'] as const)('stops stale admission and drains the %s stage before main release without late root writes', async (stage) => {
  const f = await fixture(), entered = Promise.withResolvers<undefined>()
  const finish = Promise.withResolvers<RemoteResult<T.TravelCommandResult>>()
  const association = Promise.withResolvers<Awaited<ReturnType<TravelPorts['associate']>>>()
  onTestFinished(() => {
    finish.resolve({ ok: true, value: { status: 'noop', resource: { uri: 'tn://travel/actions/action', revision: 1 }, output: {} } })
    association.resolve({ ok: true, value: associationResult(f) })
  })
  f.store.actions.open(requestEditor(f))
  f.ports.associate.mockImplementation(() => {
    if (stage === 'association') { entered.resolve(undefined); return association.promise }
    return Promise.resolve({ ok: true, value: associationResult(f) })
  })
  f.ports.execute.mockImplementation(() => { entered.resolve(undefined); return finish.promise })
  const request = f.controller.submit()
  expect(f.controller.submit()).toBe(request)
  await entered.promise
  const cut = f.store.getSnapshot(), stoppingEntered = Promise.withResolvers<undefined>(), dispose = f.controller.dispose.bind(f.controller)
  const spy = vi.spyOn(f.controller, 'dispose').mockImplementation(() => { const operation = dispose(); stoppingEntered.resolve(undefined); return operation })
  onTestFinished(() => { spy.mockRestore() })
  let released = false
  const stopping = f.disposeMain().then(() => { released = true })
  await stoppingEntered.promise
  expect(released).toBe(false)
  expect(await f.controller.submit()).toBe(false)
  association.resolve({ ok: true, value: associationResult(f) })
  finish.resolve({ ok: true, value: { status: 'noop', resource: { uri: 'tn://travel/actions/action', revision: 1 }, output: {} } })
  expect(await request).toBe(false)
  await stopping
  expect(f.store.getSnapshot()).toBe(cut)
  expect(f.ctx.slots.entries('main').some(value => value.store === f.controller.store)).toBe(false)
  if (stage === 'association') expect(f.ports.execute).not.toHaveBeenCalled()
  expect(() => f.controller.store.create()).toThrow('inactive')
  expect(f.create).toHaveBeenCalledOnce()
})

it('does not invent an instance before renderer adoption and rejects the old owner after release', async () => {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SlotRegistry)
  ctx.slots.register({ name: 'root', children: { main: { kind: 'keyed', scope: 'root' } } }, TravelRoot)
  const handle = createTravelStore(), create = vi.spyOn(handle, 'create')
  const ports: TravelPorts = { execute: vi.fn(), associate: vi.fn(), receipt: vi.fn() }
  const controller = new TravelController(ctx, { kind: 'main', id: panelId }, handle, ports)
  ctx.slots.register({ name: 'main', key: panelId, store: controller.store }, () => null)
  ctx.effect(() => () => controller.dispose(), 'travel test: root adoption')
  expect(await controller.submit()).toBe(false)
  expect(create).not.toHaveBeenCalled()
  ctx.slots.rootActions(controller.store)
  const adopted = controller.store.create()
  expect(controller.store.create()).toBe(adopted)
  expect(create).toHaveBeenCalledOnce()
  await controller.dispose()
  expect(await controller.submit()).toBe(false)
  expect(() => controller.store.create()).toThrow('inactive')
  expect(ports.execute).not.toHaveBeenCalled()
})
