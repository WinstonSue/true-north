// @vitest-environment jsdom
/** Native forms, grouped review and focus preserve user authority and unchanged retries. */
import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots'
import type { ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type * as G from '@deepseek-ai/dsh-true-north-growth/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { BusinessProposal } from '@deepseek-ai/dsh-true-north-business/types'
import { goalMindCellId } from '../src/client/mind-map.ts'
import { GrowthPage } from '../src/client/Page.tsx'
import { GrowthSettings } from '../src/client/GrowthSettings.tsx'
import { WorkbenchRecordActions } from '../src/client/WorkbenchRecordActions.tsx'
import { parseTrueNorthEntity } from '../../true-north-ui/src/client/navigation.ts'
import { GrowthTimerOverlay } from '../src/client/Timer.tsx'
import { createGrowthUiStore } from '../src/client/store.ts'
import { DecompositionReview, type DecompositionActions } from '../src/client/Decomposition.tsx'
import { RecurrenceEditor } from '../src/client/RecurrenceEditor.tsx'
import { CreationSuggestionEditor } from '../src/client/CreationSuggestionEditor.tsx'
import { TodoSuggestionEditor, DecompositionSuggestionEditor } from '../src/client/SuggestionEditor.tsx'
import type { GrowthConfirmationReceipts } from '../src/client/confirmation-resource.ts'
import { parseGrowthRepeatRule } from '../../true-north-growth/src/repeat.ts'
import { en, zh, growthNotificationPresentation } from '../src/client/locales.ts'
import type {} from '../src/client/index.ts'
import type {} from '../src/client/resource.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
const t = makeTranslate(en)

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
  const root = combobox.closest('.sue-select, .ant-select')
  return (
    root?.querySelector('[class*="-select-content-value"], [class*="-select-selection-item"]')?.textContent ??
    root?.textContent?.trim() ??
    ''
  )
}

function pickDate(input: HTMLElement, value: string) {
  fireEvent.mouseDown(input)
  fireEvent.change(input, { target: { value } })
  fireEvent.keyDown(input, { key: 'Enter' })
}
const common = { createdAt: '2026-11-13T00:00:00.000Z', updatedAt: '2026-11-13T00:00:00.000Z', revision: 1 }
function data(): G.GrowthSnapshot {
  return {
    goals: [
      {
        ...common,
        id: 'goal' as G.GrowthId,
        name: 'Write a book',
        description: 'Draft and review',
        type: 'vision',
        parentId: null,
        importance: 3,
        difficulty: 2,
        startAt: null,
        endAt: null,
        status: 'todo',
        doneAt: null,
        abandonedAt: null,
      },
    ],
    tasks: [],
    todos: [
      {
        ...common,
        id: 'todo' as G.GrowthId,
        name: 'Review outline',
        description: '',
        planDate: new Date().toLocaleDateString('en-CA'),
        planStartTime: '09:00',
        planEndTime: '10:00',
        importance: 2,
        urgency: 3,
        source: { kind: 'goal', id: 'goal' as G.GrowthId },
        status: 'todo',
        doneAt: null,
        abandonedAt: null,
        reminder: null,
      },
    ],
    habits: [],
    repeats: [],
    times: [],
    agendaSettings: { revision: 0, settings: { todo: 3, repeat: null, habit: null } },
    reminderSettings: {
      revision: 0,
      settings: {
        todo: { overdueTimes: ['08:00', '21:00'], todayTimes: ['planStart', '21:00'] },
        task: { overdueTimes: ['08:00', '21:00'], currentTimes: ['planStart'] },
        habit: { times: ['21:00'] },
      },
    },
    notifications: [],
  }
}
function workflowSnapshot(): W.WorkflowSnapshot {
  return {
    catalog: { events: {}, commands: {}, workspaces: {}, templates: {}, resources: {} },
    recoveryProblem: null,
    definitions: [],
    compositions: [],
    associations: [],
    plans: [],
    nodes: [],
    workspaces: [],
    tickets: [],
    events: [],
    deliveryProblems: [],
  }
}
function resource(data: G.GrowthSnapshot, workflows = workflowSnapshot(), confirmation?: GrowthConfirmationReceipts) {
  const values: Partial<ResourceProtocolMap> = {
    'true-north-growth': data,
    'true-north-workflow': workflows,
    ...(confirmation ? { 'true-north-growth-confirmation': confirmation } : {}),
  }
  return function useResource<P extends keyof ResourceProtocolMap>(
    address: string,
  ): ResourceSnapshot<ResourceProtocolMap[P]> {
    if (!address) return { status: 'live', value: undefined, failure: undefined }
    const protocol = new URL(address).hostname as P
    return { status: 'live', value: values[protocol], failure: undefined }
  }
}
function unused(): never {
  throw new Error('This test does not read the framework seat.')
}
function pageProps(snapshot = data(), workflows = workflowSnapshot()) {
  const store = createGrowthUiStore(1500).create(),
    dispatch = vi.fn<Parameters<typeof GrowthPage>[0]['dispatch']>(),
    prepareDecomposition = vi.fn()
  dispatch.mockImplementation(async (request) => {
    store.actions.begin(request)
    store.actions.uncertain()
    return false
  })
  const props: Parameters<typeof GrowthPage>[0] = {
    backToPlugins: () => {},
    renderFactorySlot: () => null,
    t,
    actions: store.actions,
    useStore: bindSnapshotSelector(store),
    useResource: resource(snapshot, workflows),
    dispatch,
    prepareDecomposition,
    prepareCreation: vi.fn(),
    workflow: {
      label: (_key, fallback) => fallback,
      associate: vi.fn(),
      preview: vi.fn().mockResolvedValue({ ok: true, value: { needsConfirm: false, plans: [] } }),
      rollback: vi.fn(),
      detach: vi.fn(),
      openPending: vi.fn().mockReturnValue(true),
      openAssociation: vi.fn().mockResolvedValue(true),
    },
    reviewAssociation: vi.fn(),
    reviewPlans: vi.fn(),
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
  return { props, store, dispatch, snapshot, prepareDecomposition }
}
function mountPage(snapshot = data(), workflows = workflowSnapshot()) {
  const fixture = pageProps(snapshot, workflows)
  return { ...render(<GrowthPage {...fixture.props} />), ...fixture }
}

it('keeps a workbench edit scoped to its selected record and refreshes after saving', async () => {
  const workbench = pageProps()
  const main = pageProps()
  const uri = 'tn://growth/goals/goal'
  const reload = vi.fn().mockResolvedValue(undefined)
  workbench.dispatch.mockImplementation(async (request) => {
    workbench.store.actions.begin(request)
    workbench.store.actions.settled({
      status: 'applied',
      resource: { uri, revision: 2 },
      output: { id: workbench.snapshot.goals[0]!.id },
    })
    return true
  })
  const props = {
    ...workbench.props,
    uri,
    target: parseTrueNorthEntity(uri)!,
    collections: ['goals'] as const,
    signal: new AbortController().signal,
    visible: true,
    reload,
    workflowLabel: workbench.props.workflow.label,
  }
  const view = render(<>
    <GrowthPage {...main.props} />
    <aside aria-label="Workbench actions"><WorkbenchRecordActions {...props} /></aside>
  </>)
  fireEvent.click(within(screen.getByRole('complementary', { name: 'Workbench actions' }))
    .getByRole('button', { name: en.edit }))
  const dialog = screen.getByRole('dialog', { name: en.edit })
  fireEvent.change(within(dialog).getByRole('textbox', { name: en.name }), { target: { value: 'Revised goal' } })
  expect(main.store.getSnapshot().editor).toBeNull()
  view.rerender(<>
    <GrowthPage {...main.props} />
    <aside aria-label="Workbench actions"><WorkbenchRecordActions {...props} visible={false} /></aside>
  </>)
  expect(screen.queryByRole('dialog', { name: en.edit })).toBeNull()
  view.rerender(<>
    <GrowthPage {...main.props} />
    <aside aria-label="Workbench actions"><WorkbenchRecordActions {...props} /></aside>
  </>)
  const reopened = screen.getByRole('dialog', { name: en.edit })
  expect(within(reopened).getByRole<HTMLInputElement>('textbox', { name: en.name }).value).toBe('Revised goal')
  fireEvent.click(within(reopened).getByRole('button', { name: en.save }))
  await waitFor(() => {
    expect(reload).toHaveBeenCalledOnce()
  })
  expect(workbench.dispatch.mock.calls[0]?.[0]).toMatchObject({
    command: { kind: 'updateGoal', id: 'goal', expectedRevision: 1, input: { name: 'Revised goal' } },
  })
  expect(main.dispatch).not.toHaveBeenCalled()
})

function organizerTask(name: string, day: string, fields: Partial<G.GrowthTask> = {}): G.GrowthTask {
  return {
    ...common,
    id: name as G.GrowthId,
    name,
    description: 'Chapter planning',
    parentId: null,
    goalId: 'goal' as G.GrowthId,
    status: 'todo',
    importance: 2,
    difficulty: 2,
    urgency: 4,
    tags: [],
    estimateSeconds: 3600,
    startAt: new Date(`${day}T00:00:00`).toISOString(),
    endAt: new Date(`${day}T23:59:00`).toISOString(),
    doneAt: null,
    abandonedAt: null,
    reminder: null,
    ...fields,
  }
}

function habitCycle(status: G.GrowthTodo['status'] | 'missing' = 'todo'): G.GrowthSnapshot {
  const snapshot = data(),
    id = 'habit' as G.GrowthId,
    cycleId = 'habit-cycle' as G.GrowthId
  snapshot.habits.push({
    ...common,
    id,
    revision: 5,
    name: 'Write daily',
    description: '',
    importance: 2,
    difficulty: 2,
    tags: [],
    goalIds: ['goal' as G.GrowthId],
    status: 'active',
    schedule: {
      rule: { repeatMode: 'daily', repeatStartDate: '2026-11-14', repeatEndMode: 'forever' },
      currentDate: '2026-11-14',
      occurrenceCount: 1,
    },
    cycleTodoId: cycleId,
    currentStreak: 0,
    longestStreak: 0,
    completedCount: 0,
    doneAt: null,
    abandonedAt: null,
    reminder: null,
  })
  snapshot.todos =
    status === 'missing'
      ? []
      : [
        {
          ...snapshot.todos[0]!,
          id: cycleId,
          revision: 7,
          name: 'Current daily occurrence',
          source: { kind: 'habit', id },
          status,
          doneAt: status === 'done' ? common.updatedAt : null,
          abandonedAt: status === 'abandoned' ? common.updatedAt : null,
        },
      ]
  return snapshot
}

it('confirms habit check-in through its exact current todo occurrence and that todo revision', async () => {
  const f = mountPage(habitCycle())
  fireEvent.click(screen.getByRole('button', { name: en.habits }))
  expect(screen.getByText(en.habitCycleOpen)).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en.complete }))
  const dialog = screen.getByRole('dialog', { name: en.confirmAction })
  expect(within(dialog).getByText(/Current daily occurrence/u)).toBeDefined()
  expect(f.dispatch).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: en.confirmAction }))
  await waitFor(() => {
    expect(f.dispatch).toHaveBeenCalledOnce()
  })
  expect(f.dispatch.mock.calls[0]?.[0]).toMatchObject({
    command: { kind: 'transition', collection: 'todos', id: 'habit-cycle', expectedRevision: 7, action: 'complete' },
  })
  expect(f.props.workflow.preview).not.toHaveBeenCalled()
})

it('reviews a missed check-in against the habit’s exact current occurrence without abandoning the habit', async () => {
  const f = mountPage(habitCycle())
  fireEvent.click(screen.getByRole('button', { name: en.habits }))
  fireEvent.click(screen.getByRole('button', { name: en.missHabitCycle }))
  const dialog = screen.getByRole('dialog', { name: en.confirmAction })
  expect(within(dialog).getByText(/Current daily occurrence/u)).toBeDefined()
  expect(f.dispatch).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: en.confirmAction }))
  await waitFor(() => {
    expect(f.dispatch).toHaveBeenCalledOnce()
  })
  expect(f.dispatch.mock.calls[0]?.[0]).toMatchObject({
    command: { kind: 'transition', collection: 'todos', id: 'habit-cycle', expectedRevision: 7, action: 'miss' },
  })
})

it.each(['missing', 'done', 'abandoned'] as const)(
  'shows the actual %s habit occurrence without creating or settling another record',
  (status) => {
    const f = mountPage(habitCycle(status))
    fireEvent.click(screen.getByRole('button', { name: en.habits }))
    expect(
      screen.getByText(
        en[status === 'missing' ? 'habitCycleMissing' : status === 'done' ? 'habitCycleDone' : 'habitCycleAbandoned'],
      ),
    ).toBeDefined()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.complete }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.missHabitCycle }).disabled).toBe(true)
    expect(f.dispatch).not.toHaveBeenCalled()
  },
)

it.each(['done', 'abandoned'] as const)('allows restoring and correcting a %s habit occurrence', (status) => {
  const snapshot = habitCycle(status)
  const f = mountPage(snapshot)
  fireEvent.click(screen.getByRole('button', { name: en.all }))
  expect(screen.getByRole('button', { name: en.restore })).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: status === 'done' ? en.editDoneAt : en.complete }))
  expect(screen.getByRole('radio', { name: en.completedCustom })).toBeDefined()
  expect(f.dispatch).not.toHaveBeenCalled()
})

it('keeps completed habits terminal instead of offering an unsupported restore', () => {
  const snapshot = habitCycle('done')
  snapshot.habits = snapshot.habits.map(habit => ({
    ...habit,
    status: 'completed',
    cycleTodoId: null,
    doneAt: common.updatedAt,
  }))
  const f = mountPage(snapshot)
  fireEvent.click(screen.getByRole('button', { name: en.habits }))
  expect(screen.queryByRole('button', { name: en.restore })).toBeNull()
  expect(screen.queryByRole('button', { name: en.complete })).toBeNull()
  expect(f.dispatch).not.toHaveBeenCalled()
})

it('selects a todo day with actual finished groups and opens a real month occurrence without writing', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-14T12:00:00Z'))
  const snapshot = data(),
    today = new Date().toLocaleDateString('en-CA'),
    prototype = snapshot.todos[0]!
  snapshot.todos.push(
    { ...prototype, id: 'overdue' as G.GrowthId, name: 'Overdue occurrence', planDate: '2020-01-01' },
    {
      ...prototype,
      id: 'done' as G.GrowthId,
      name: 'Finished occurrence',
      status: 'done',
      planDate: '2020-01-01',
      doneAt: new Date(`${today}T12:00:00`).toISOString(),
    },
    {
      ...prototype,
      id: 'abandoned' as G.GrowthId,
      name: 'Abandoned occurrence',
      status: 'abandoned',
      abandonedAt: new Date(`${today}T12:00:00`).toISOString(),
    },
  )
  const f = mountPage(snapshot)
  fireEvent.click(screen.getByRole('button', { name: en.todos }))
  expect(
    within(screen.getByRole('region', { name: en.overdue })).getByRole('button', { name: 'Overdue occurrence' }),
  ).toBeDefined()
  expect(
    within(screen.getByRole('region', { name: en.done })).getByRole('button', { name: 'Finished occurrence' }),
  ).toBeDefined()
  expect(
    within(screen.getByRole('region', { name: en.abandoned })).getByRole('button', { name: 'Abandoned occurrence' }),
  ).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: t('selectTodoDay', { date: '2026-11-15', count: 0 }) }))
  expect(screen.queryByRole('region', { name: en.overdue })).toBeNull()
  expect(screen.getByText(en.todoDayEmpty)).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en.calendar }))
  const calendar = screen.getByRole('region', { name: en.todoCalendar })
  expect(
    within(calendar)
      .getAllByRole('columnheader')
      .map(cell => cell.textContent),
  ).toEqual(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'])
  fireEvent.click(within(calendar).getByRole('button', { name: 'Review outline' }))
  expect(f.store.getSnapshot().target.id).toBe('todo')
  expect(f.dispatch).not.toHaveBeenCalled()
  fireEvent.click(within(calendar).getByRole('button', { name: t('addTodoOnDay', { date: '2026-11-15' }) }))
  expect(within(screen.getByRole('dialog', { name: en.add })).getByLabelText<HTMLInputElement>(en.planDate).value).toBe(
    '2026-11-15',
  )
  expect(f.dispatch).not.toHaveBeenCalled()
})

it('combines all-todo planned dates, priorities, status and keyword and resets them without changing records', () => {
  const snapshot = data(),
    prototype = snapshot.todos[0]!
  snapshot.todos.push({
    ...prototype,
    id: 'other' as G.GrowthId,
    name: 'Unrelated todo',
    planDate: '2020-01-01',
    importance: null,
  })
  const f = mountPage(snapshot)
  fireEvent.click(screen.getByRole('button', { name: en.todos }))
  fireEvent.click(screen.getByRole('button', { name: en.all }))
  pickDate(screen.getByLabelText(en.todoDateFrom), prototype.planDate)
  pickDate(screen.getByLabelText(en.todoDateThrough), prototype.planDate)
  pickOption(screen.getByRole('combobox', { name: en.importance }), '2')
  pickOption(screen.getByRole('combobox', { name: en.urgency }), '3')
  pickOption(screen.getByRole('combobox', { name: en.status }), en.todoStatus)
  fireEvent.change(screen.getByRole('textbox', { name: en.search }), { target: { value: 'outline' } })
  expect(screen.getByRole('button', { name: 'Review outline' })).toBeDefined()
  expect(screen.queryByRole('button', { name: 'Unrelated todo' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.resetTaskFilters }))
  expect(screen.getByRole('button', { name: 'Unrelated todo' })).toBeDefined()
  expect(screen.getByLabelText<HTMLInputElement>(en.todoDateFrom).value).toBe('')
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: en.search }).value).toBe('')
  expect(f.dispatch).not.toHaveBeenCalled()
})

it('shows selected-goal associations and prepares context-preserving manual task and AI drafts', () => {
  const snapshot = habitCycle(),
    goal = snapshot.goals[0]!
  snapshot.goals.push({ ...goal, id: 'other' as G.GrowthId, name: 'Other goal' })
  snapshot.tasks.push(
    organizerTask('Direct task', '2026-11-14'),
    organizerTask('Unrelated task', '2026-11-14', { goalId: 'other' as G.GrowthId }),
  )
  const f = mountPage(snapshot)
  fireEvent.click(screen.getByRole('button', { name: en.goals }))
  fireEvent.click(screen.getByRole('button', { name: en.overview }))
  const overview = screen.getByRole('region', { name: en.goalOverview })
  expect(within(overview).getByText(en.selectGoal, { selector: 'p' })).toBeDefined()
  pickOption(within(overview).getByRole('combobox', { name: en.goal }), 'Write a book')
  expect(within(overview).getByText('Draft and review')).toBeDefined()
  expect(within(overview).getAllByText('1')).toHaveLength(2)
  fireEvent.click(within(overview).getByRole('button', { name: en.askDecompose }))
  expect(f.prepareDecomposition).toHaveBeenCalledWith('goal', 'goal', 'Write a book')
  fireEvent.click(within(overview).getByRole('button', { name: `${en.add} ${en.task}` }))
  expect(
    selectLabel(within(screen.getByRole('dialog', { name: en.add })).getByRole('combobox', { name: en.parent })),
  ).toBe(`${en.goal}: Write a book`)
  expect(f.dispatch).not.toHaveBeenCalled()
})

it('keeps repeat management under Todos and returns to the selected todo view', () => {
  const f = mountPage()
  const tabs = within(screen.getByRole('navigation', { name: en.views }))
  expect(tabs.queryByRole('button', { name: en.repeats })).toBeNull()
  const views = within(screen.getByRole('navigation', { name: en.todoViews }))
  fireEvent.click(views.getByRole('button', { name: en.manageRepeats }))
  expect(f.store.getSnapshot().target.collection).toBe('repeats')
  expect(tabs.getByRole('button', { name: en.todos, pressed: true })).toBeDefined()
  expect(views.getByRole('button', { name: en.manageRepeats, pressed: true })).toBeDefined()
  fireEvent.click(views.getByRole('button', { name: en.calendar }))
  expect(f.store.getSnapshot().target.collection).toBe('todos')
  expect(screen.getByRole('region', { name: en.todoCalendar })).toBeDefined()
})

it('uses the selected todo date and draft when enabling repeats', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-05-10T12:00:00Z'))
  const f = mountPage()
  fireEvent.click(screen.getByRole('button', { name: en.calendar }))
  fireEvent.click(screen.getByRole('button', { name: t('addTodoOnDay', { date: '2027-05-01' }) }))
  const dialog = within(screen.getByRole('dialog', { name: en.add }))
  fireEvent.change(dialog.getByLabelText(en.name), { target: { value: 'Rent' } })
  const toggle = dialog.getByRole('checkbox', { name: en.repeatTodo })
  fireEvent.click(toggle)
  expect(f.store.getSnapshot().editor?.rule.repeatStartDate).toBe('2027-05-01')
  fireEvent.click(toggle)
  expect(f.store.getSnapshot().editor?.collection).toBe('todos')
  fireEvent.click(toggle)
  fireEvent.click(dialog.getByRole('button', { name: en.save }))
  await waitFor(() => {
    expect(f.dispatch.mock.calls[0]?.[0]).toMatchObject({
      command: { kind: 'createRepeat', input: { name: 'Rent', rule: { repeatStartDate: '2027-05-01' } } },
    })
  })
})

it('creates a manually reviewed todo from a selected real task without completing the task', async () => {
  const snapshot = data()
  snapshot.tasks.push(organizerTask('Parent task', new Date().toLocaleDateString('en-CA')))
  const f = mountPage(snapshot)
  fireEvent.click(screen.getByRole('button', { name: en.tasks }))
  fireEvent.click(screen.getByRole('button', { name: 'Parent task' }))
  const detail = screen.getByRole('region', { name: en.source })
  fireEvent.click(within(detail).getByRole('button', { name: `${en.add} ${en.todo}` }))
  const dialog = screen.getByRole('dialog', { name: en.add })
  expect(selectLabel(within(dialog).getByRole('combobox', { name: en.source }))).toBe(`${en.task}: Parent task`)
  fireEvent.change(within(dialog).getByLabelText(en.name), { target: { value: 'Manually planned action' } })
  expect(f.dispatch).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: en.save }))
  await waitFor(() => {
    expect(f.dispatch).toHaveBeenCalledOnce()
  })
  expect(f.dispatch.mock.calls[0]?.[0]).toMatchObject({
    command: {
      kind: 'createTodo',
      input: { name: 'Manually planned action', source: { kind: 'task', id: 'Parent task' } },
    },
  })
})

it('prepares AI creation through the split dropdown action without executing a domain command', async () => {
  const f = mountPage()
  expect(screen.queryByRole('button', { name: en.reminders })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.createOptions }))
  fireEvent.click(await screen.findByText(en.createWithAi))
  expect(f.props.prepareCreation).toHaveBeenCalledWith('todo')
  fireEvent.click(screen.getByRole('button', { name: en.manageRepeats }))
  fireEvent.click(screen.getByRole('button', { name: en.createOptions }))
  fireEvent.click((await screen.findAllByText(en.createWithAi)).at(-1)!)
  expect(f.props.prepareCreation).toHaveBeenLastCalledWith('repeat')
  fireEvent.click(screen.getByRole('button', { name: en.tasks }))
  fireEvent.click(screen.getByRole('button', { name: en.createOptions }))
  const items = await screen.findAllByText(en.createWithAi)
  fireEvent.click(items.at(-1)!)
  expect(f.props.prepareCreation).toHaveBeenLastCalledWith('task')
  for (const [tab, kind] of [[en.goals, 'goal'], [en.habits, 'habit']] as const) {
    fireEvent.click(screen.getByRole('button', { name: tab }))
    fireEvent.click(screen.getByRole('button', { name: en.createOptions }))
    fireEvent.click((await screen.findAllByText(en.createWithAi)).at(-1)!)
    expect(f.props.prepareCreation).toHaveBeenLastCalledWith(kind)
  }
  expect(f.dispatch).not.toHaveBeenCalled()
})

it('filters the goal hierarchy with multiple statuses and resets ancestor-preserving search', () => {
  const snapshot = data(),
    root = snapshot.goals[0]!
  snapshot.goals.push(
    {
      ...root,
      id: 'child' as G.GrowthId,
      parentId: root.id,
      name: 'Matching child',
      type: 'result',
      status: 'done',
      importance: 4,
      difficulty: 5,
      startAt: '2026-11-01T00:00:00Z',
      endAt: '2026-11-30T00:00:00Z',
    },
    { ...root, id: 'other' as G.GrowthId, name: 'Other goal' },
  )
  const f = mountPage(snapshot)
  fireEvent.click(screen.getByRole('button', { name: en.goals }))
  fireEvent.change(screen.getByRole('textbox', { name: en.search }), { target: { value: 'Matching' } })
  const statuses = screen.getByRole('group', { name: en.status })
  fireEvent.click(within(statuses).getByRole('button', { name: en.doing }))
  fireEvent.click(within(statuses).getByRole('button', { name: en.done }))
  pickOption(screen.getByRole('combobox', { name: en.type }), en.result)
  pickOption(screen.getByRole('combobox', { name: en.importance }), '4')
  pickOption(screen.getByRole('combobox', { name: en.difficulty }), '5')
  pickDate(screen.getByLabelText(en.goalRangeFrom), '2026-11-14')
  pickDate(screen.getByLabelText(en.goalRangeThrough), '2026-11-14')
  expect(screen.getByRole('button', { name: 'Matching child' })).toBeDefined()
  expect(screen.getByRole('button', { name: 'Write a book' })).toBeDefined()
  expect(screen.queryByRole('button', { name: 'Other goal' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.resetTaskFilters }))
  expect(screen.getByRole('button', { name: 'Other goal' })).toBeDefined()
  expect(within(statuses).getAllByRole('button', { pressed: false })).toHaveLength(4)
  expect(f.dispatch).not.toHaveBeenCalled()
})

it.each(['planned', 'now', 'custom'] as const)(
  'reviews %s historical completion time on an overdue day occurrence and retains exact unknown retry',
  async (mode) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-14T12:00:00Z'))
    const snapshot = data()
    snapshot.todos = snapshot.todos.map(todo => ({
      ...todo,
      planDate: '2026-11-13',
      planStartTime: '09:00',
      planEndTime: '10:00',
    }))
    const f = mountPage(snapshot)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Complete Review outline' }))
    const dialog = screen.getByRole('dialog', { name: en.confirmAction }),
      choices = within(dialog).getByRole('group', { name: en.completionTime })
    expect(within(choices).getByRole<HTMLInputElement>('radio', { name: en.completedOnTime }).checked).toBe(true)
    let expected = new Date('2026-11-13T10:00:00').toISOString()
    if (mode === 'now') {
      fireEvent.click(within(choices).getByRole('radio', { name: en.completedNow }))
      expected = new Date().toISOString()
    } else if (mode === 'custom') {
      fireEvent.click(within(choices).getByRole('radio', { name: en.completedCustom }))
      pickDate(within(choices).getByLabelText(en.completionTime), '2026-11-12 23:45:15')
      expected = new Date('2026-11-12T23:45:15').toISOString()
    }
    expect(f.dispatch).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: en.confirmAction }))
    await waitFor(() => {
      expect(f.dispatch).toHaveBeenCalledOnce()
    })
    const original = f.dispatch.mock.calls[0]?.[0]
    expect(original).toMatchObject({
      command: { kind: 'transition', collection: 'todos', action: 'complete', doneAt: expected },
    })
    expect(
      within(choices)
        .getAllByRole<HTMLInputElement>('radio')
        .every(input => input.matches(':disabled')),
    ).toBe(true)
    fireEvent.click(within(dialog).getByRole('button', { name: en.retry }))
    await waitFor(() => {
      expect(f.dispatch).toHaveBeenCalledTimes(2)
    })
    expect(f.dispatch.mock.calls[1]?.[0]).toEqual(original)
  },
)

it('checks the deadline when the agenda checkbox is clicked', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-14T09:59:00'))
  const f = mountPage(data())
  const checkbox = screen.getByRole('checkbox', { name: 'Complete Review outline' })
  vi.setSystemTime(new Date('2026-11-14T10:01:00'))
  fireEvent.click(checkbox)
  expect(screen.getByRole('radio', { name: en.completedCustom })).toBeDefined()
  expect(f.dispatch).not.toHaveBeenCalled()
})

it('records a custom completion time for an overdue item in all todos', async () => {
  const snapshot = data()
  snapshot.todos = snapshot.todos.map(todo => ({ ...todo, planDate: '2020-01-01' }))
  const f = mountPage(snapshot)
  fireEvent.click(screen.getByRole('button', { name: en.all }))
  fireEvent.click(screen.getByRole('button', { name: en.complete }))
  const dialog = within(screen.getByRole('dialog', { name: en.confirmAction }))
  fireEvent.click(dialog.getByRole('radio', { name: en.completedCustom }))
  pickDate(dialog.getByLabelText(en.completionTime), '2020-01-01 09:45:15')
  fireEvent.click(dialog.getByRole('button', { name: en.confirmAction }))
  await waitFor(() => {
    expect(f.dispatch.mock.calls[0]?.[0].command).toMatchObject({
      action: 'complete', doneAt: new Date('2020-01-01T09:45:15').toISOString(),
    })
  })
})

it('omits the completion time before the deadline in all todos', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2019-12-31T12:00:00'))
  const snapshot = data()
  snapshot.todos = snapshot.todos.map(todo => ({ ...todo, planDate: '2020-01-01' }))
  const f = mountPage(snapshot)
  fireEvent.click(screen.getByRole('button', { name: en.all }))
  fireEvent.click(screen.getByRole('button', { name: en.complete }))
  const dialog = screen.getByRole('dialog', { name: en.confirmAction })
  expect(within(dialog).queryByRole('group', { name: en.completionTime })).toBeNull()
  fireEvent.click(within(dialog).getByRole('button', { name: en.confirmAction }))
  await waitFor(() => {
    expect(f.dispatch).toHaveBeenCalledOnce()
  })
  expect(f.dispatch.mock.calls[0]?.[0].command).not.toHaveProperty('doneAt')
})

it('opens a planned task from its month and preserves the selected-day draft when its required goal is chosen', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-14T12:00:00Z'))
  const snapshot = data(),
    day = new Date().toLocaleDateString('en-CA')
  snapshot.tasks.push(organizerTask('Calendar task', day))
  const f = mountPage(snapshot)
  fireEvent.click(screen.getByRole('button', { name: en.tasks }))
  fireEvent.click(screen.getByRole('button', { name: en.taskCalendar }))
  const calendar = screen.getByRole('region', { name: en.taskCalendar })
  expect(
    within(calendar)
      .getAllByRole('columnheader')
      .map(cell => cell.textContent),
  ).toEqual(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'])
  fireEvent.click(within(calendar).getByRole('button', { name: 'Calendar task' }))
  expect(f.store.getSnapshot().target.id).toBe('Calendar task')
  expect(f.dispatch).not.toHaveBeenCalled()
  fireEvent.click(within(calendar).getByRole('button', { name: t('addTaskOnDay', { date: day }) }))
  const dialog = screen.getByRole('dialog', { name: en.add })
  expect(within(dialog).getByLabelText<HTMLInputElement>(en.startAt).value).toBe(`${day} 00:00`)
  expect(within(dialog).getByLabelText<HTMLInputElement>(en.endAt).value).toBe(`${day} 23:59`)
  pickOption(within(dialog).getByRole('combobox', { name: en.parent }), `${en.goal}: Write a book`)
  expect(within(dialog).getByLabelText<HTMLInputElement>(en.startAt).value).toBe(`${day} 00:00`)
  expect(within(dialog).getByLabelText<HTMLInputElement>(en.endAt).value).toBe(`${day} 23:59`)
  expect(f.dispatch).not.toHaveBeenCalled()
})

it('switches tasks within the selected hierarchy and reviews status and focus from the calendar', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-14T12:00:00Z'))
  const snapshot = data(),
    day = new Date().toLocaleDateString('en-CA'),
    parent = organizerTask('Parent task', day),
    child = { ...organizerTask('Child task', day), goalId: null, parentId: parent.id },
    sibling = { ...organizerTask('Sibling task', day), goalId: null, parentId: parent.id }
  snapshot.tasks.push(parent, child, sibling, organizerTask('Unrelated task', day))
  const f = mountPage(snapshot)
  fireEvent.click(screen.getByRole('button', { name: en.tasks }))
  fireEvent.click(screen.getByRole('button', { name: en.taskCalendar }))
  const calendar = screen.getByRole('region', { name: en.taskCalendar })
  fireEvent.click(within(calendar).getByRole('button', { name: child.name }))
  const detail = screen.getByRole('region', { name: en.source })
  expect(within(detail).getByRole('heading', { name: child.name })).toBe(document.activeElement)
  const tree = within(detail).getByRole('navigation', { name: en.taskHierarchy })
  expect(within(tree).queryByRole('button', { name: /Unrelated task/u })).toBeNull()
  fireEvent.click(within(tree).getByRole('button', { name: /Sibling task/u }))
  expect(within(detail).getByRole('heading', { name: sibling.name })).toBeDefined()
  expect(screen.getByRole('region', { name: en.taskCalendar })).toBe(calendar)
  fireEvent.click(within(detail).getByRole('button', { name: en.startTimer }))
  expect(f.store.getSnapshot().timer).toMatchObject({ source: { kind: 'task', id: sibling.id }, locked: true })
  fireEvent.click(within(detail).getByRole('button', { name: en.complete }))
  const dialog = screen.getByRole('dialog', { name: en.confirmAction })
  fireEvent.click(within(dialog).getByRole('button', { name: en.confirmAction }))
  await waitFor(() => {
    expect(f.dispatch).toHaveBeenCalledOnce()
  })
  expect(f.dispatch.mock.calls[0]?.[0]).toMatchObject({
    command: { kind: 'transition', collection: 'tasks', id: sibling.id, expectedRevision: sibling.revision, action: 'complete' },
  })
})

it('groups nested work by goal and starts focus directly without a todo', async () => {
  const snapshot = data()
  const parent = organizerTask('Write', '2026-11-14', { status: 'done' })
  const task = organizerTask('Proofread', '2026-11-14', { goalId: null, parentId: parent.id })
  snapshot.tasks.push(parent, task)
  for (const row of snapshot.tasks) snapshot.times.push({
    ...common, id: row.id, startAt: row.startAt!, endAt: row.endAt!, durationSeconds: 1800,
    notes: '', source: { kind: 'task', id: row.id },
  })
  const f = mountPage(snapshot)
  f.dispatch.mockResolvedValue(true)
  fireEvent.click(screen.getByRole('button', { name: en.tasks }))
  expect(screen.getByRole('heading', { name: 'Write a book' })).toBeDefined()
  expect(screen.getByText('Logged 1h 0m')).toBeDefined()
  expect(screen.getByText('Logged 0h 30m')).toBeDefined()
  expect(screen.getByText('1 of 2 tasks done')).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en.resumeTask }))
  await waitFor(() => { expect(f.store.getSnapshot().timer?.resumedAt).toEqual(expect.any(Number)) })
  expect(f.store.getSnapshot().timer?.source).toEqual({ kind: 'task', id: task.id })
  act(() => { f.store.actions.startTimer({ kind: 'task', id: parent.id }, true, Date.now(), 'other' as G.GrowthCommandId) })
  expect(f.store.getSnapshot().timer?.source).toEqual({ kind: 'task', id: task.id })
  expect(f.store.getSnapshot().error).toBe('focusOccupied')
  expect(f.dispatch.mock.calls.map(([r]) => r.command)).toEqual([
    { kind: 'transition', action: 'start', collection: 'tasks', id: task.id, expectedRevision: task.revision },
  ])
})

it('separates upcoming days and checks off a future todo with its reviewed revision', () => {
  const snapshot = data()
  const next = new Date()
  next.setDate(next.getDate() + 1)
  const tomorrow = next.toLocaleDateString('en-CA')
  next.setDate(next.getDate() + 1)
  snapshot.todos.push({ ...snapshot.todos[0]!, id: 'later' as G.GrowthId, name: 'Later item', planDate: next.toLocaleDateString('en-CA') })
  snapshot.todos[0]!.planDate = tomorrow
  const f = mountPage(snapshot)
  const group = screen.getByRole('region', { name: en.tomorrow })
  expect(within(screen.getByRole('region', { name: en.later })).getByText('Later item')).toBeDefined()
  fireEvent.click(within(group).getByRole('checkbox', { name: 'Complete Review outline' }))
  expect(f.dispatch.mock.calls[0]?.[0].command).toEqual({
    kind: 'transition', collection: 'todos', id: 'todo', expectedRevision: 1, action: 'complete',
  })
})

it('changes task day sections without carrying today-only overdue work into another selected day', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-14T12:00:00Z'))
  const snapshot = data(),
    today = new Date().toLocaleDateString('en-CA'),
    next = new Date(`${today}T12:00:00`)
  next.setDate(next.getDate() + 1)
  const tomorrow = next.toLocaleDateString('en-CA')
  snapshot.tasks.push(
    organizerTask('Unfinished task', today),
    organizerTask('Expired task', today, { startAt: '2020-01-01T00:00:00Z', endAt: '2020-01-02T00:00:00Z' }),
    organizerTask('Done task', today, { status: 'done', doneAt: new Date(`${today}T12:00:00`).toISOString() }),
  )
  mountPage(snapshot)
  fireEvent.click(screen.getByRole('button', { name: en.tasks }))
  fireEvent.click(screen.getByRole('button', { name: en.taskToday }))
  expect(screen.getByRole('region', { name: en.overdue })).toBeDefined()
  expect(screen.getByRole('region', { name: en.taskScheduled })).toBeDefined()
  expect(screen.getByRole('region', { name: en.done })).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: t('selectTaskDay', { date: tomorrow, count: 0 }) }))
  expect(screen.queryByRole('region', { name: en.overdue })).toBeNull()
  expect(screen.queryByRole('region', { name: en.done })).toBeNull()
  expect(screen.getByText(en.taskDayEmpty)).toBeDefined()
})

it('combines all-task start-date, direct-goal, priorities, status and keyword filters and resets them without writes', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-14T12:00:00Z'))
  const snapshot = data(),
    day = new Date().toLocaleDateString('en-CA')
  snapshot.goals.push({ ...snapshot.goals[0]!, id: 'other-goal' as G.GrowthId, name: 'Other goal' })
  snapshot.tasks.push(
    organizerTask('Match task', day),
    organizerTask('Other goal task', day, { goalId: 'other-goal' as G.GrowthId }),
    organizerTask('Other priority task', day, { importance: 3 }),
    organizerTask('Other urgency task', day, { urgency: 1 }),
    organizerTask('Done match', day, { status: 'done' }),
    organizerTask('Old task', '2026-01-01'),
  )
  const f = mountPage(snapshot)
  fireEvent.click(screen.getByRole('button', { name: en.tasks }))
  fireEvent.click(screen.getByRole('button', { name: en.taskAll }))
  const oldTask = screen.getByRole('button', { name: 'Old task' }).closest('article')!
  expect(within(oldTask).getByText(en.overdue)).toBeDefined()
  pickDate(screen.getByLabelText(en.taskStartFrom), day)
  pickDate(screen.getByLabelText(en.taskStartTo), day)
  pickOption(screen.getByRole('combobox', { name: en.goal }), 'Write a book')
  pickOption(screen.getByRole('combobox', { name: en.importance }), '2')
  pickOption(screen.getByRole('combobox', { name: en.urgency }), '4')
  pickOption(screen.getByRole('combobox', { name: en.status }), en.todoStatus)
  fireEvent.change(screen.getByRole('textbox', { name: en.search }), { target: { value: 'Match' } })
  expect(screen.getByRole('button', { name: 'Match task' })).toBeDefined()
  expect(screen.queryByRole('button', { name: 'Other goal task' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Done match' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Old task' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.resetTaskFilters }))
  expect(screen.getByRole('button', { name: 'Other goal task' })).toBeDefined()
  expect(screen.getByRole('button', { name: 'Done match' })).toBeDefined()
  expect(screen.getByRole('button', { name: 'Old task' })).toBeDefined()
  expect(f.dispatch).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en.board }))
  expect(screen.getByRole('heading', { name: en.done })).toBeDefined()
})

function published(workflows: W.WorkflowSnapshot, id = 'completion'): W.WorkflowDefinition {
  const definition: W.WorkflowDefinition = {
    id: id as W.WorkflowDefinitionId,
    revision: 1,
    title: 'Completion review',
    description: '',
    status: 'published',
    currentVersion: 1,
    sourceTemplateKey: null,
    createdAt: common.createdAt,
    updatedAt: common.updatedAt,
    graph: {
      schemaVersion: 1,
      start: { eventContributionId: 'growth.todoCompleted' as W.WorkflowContributionId },
      nodes: [],
      edges: [],
      bindings: [],
      rollbackPolicy: 'confirmThenCompensate',
    },
  }
  workflows.definitions.push(definition)
  return definition
}

function pendingWorkflow(workflows: W.WorkflowSnapshot, owner: string, suffix: string) {
  const definition = published(workflows, suffix),
    planId = `plan-${suffix}` as W.WorkflowPlanId,
    eventId = `event-${suffix}` as W.WorkflowEventId
  workflows.events.push({
    id: eventId,
    type: 'growth.todoCompleted' as W.WorkflowContributionId,
    payload: {},
    source: null,
    owners: [{ namespace: 'growth', kind: 'todo', id: owner as W.WorkflowOwnerResourceId }],
    occurredAt: common.updatedAt,
    causationId: null,
    correlationId: null,
  })
  workflows.plans.push({
    id: planId,
    revision: 1,
    origin: {
      kind: 'event',
      definitionId: definition.id,
      definitionVersion: 1,
      associationId: `association-${suffix}` as W.WorkflowAssociationId,
      triggerEventId: eventId,
    },
    status: 'awaiting_interaction',
    graph: definition.graph,
    pins: { events: {}, commands: {}, workspaces: {} },
    eventPayload: {},
    startedAt: common.updatedAt,
    completedAt: null,
    rollbackStartedAt: null,
    rollbackCompletedAt: null,
    sourceDetachedAt: null,
  })
  workflows.workspaces.push({
    id: `workspace-${suffix}` as W.WorkflowWorkspaceId,
    planId,
    nodeKey: 'review',
    contributionId: 'expense.review' as W.WorkflowContributionId,
    commandId: 'expense.create' as W.WorkflowContributionId,
    revision: 1,
    state: {},
    status: 'pending',
    adoptKey: `adopt-${suffix}` as W.WorkflowCommandKey,
    submittedInput: null,
    attemptId: null,
    openedAt: null,
    adoptedAt: null,
    lastResult: null,
  })
}

function repeat(snapshot: G.GrowthSnapshot) {
  snapshot.repeats.push({
    ...common,
    id: 'series' as G.GrowthId,
    name: 'Morning review',
    description: '',
    importance: 2,
    urgency: 3,
    planStartTime: '09:00',
    planEndTime: '09:30',
    status: 'active',
    schedule: {
      rule: { repeatMode: 'daily', repeatStartDate: '2026-11-13', repeatEndMode: 'forever' },
      currentDate: '2026-11-13',
      occurrenceCount: 1,
    },
    cycleTodoId: null,
    abandonedAt: null,
    reminder: null,
  })
}

it('clears the reviewed future association while editing a repeating template', async () => {
  const snapshot = data(),
    workflows = workflowSnapshot(),
    definition = published(workflows)
  repeat(snapshot)
  workflows.associations.push({
    id: 'repeat-association' as W.WorkflowAssociationId,
    revision: 6,
    owner: { namespace: 'growth', kind: 'repeat', id: 'series' as W.WorkflowOwnerResourceId },
    definitionId: definition.id,
    enabled: true,
    versionPolicy: 'latest_published',
    pinnedVersion: null,
  })
  const f = mountPage(snapshot, workflows)
  fireEvent.click(screen.getByRole('button', { name: en.manageRepeats }))
  fireEvent.click(screen.getByRole('button', { name: en.edit }))
  const dialog = screen.getByRole('dialog', { name: en.edit })
  pickOption(within(dialog).getByRole('combobox', { name: en.workflowOnCompletion }), en.workflowNone)
  fireEvent.click(within(dialog).getByRole('button', { name: en.save }))
  await waitFor(() => {
    expect(f.dispatch).toHaveBeenCalledOnce()
  })
  expect(f.dispatch.mock.calls[0]?.[0]).toMatchObject({
    command: { kind: 'updateRepeat', id: 'series', expectedRevision: 1 },
    workflow: { definitionId: null, expectedRevision: 6 },
  })
})

it('deletes a repeating template after retaining the exact future-association CAS without previewing historical runs', async () => {
  const snapshot = data(),
    workflows = workflowSnapshot(),
    definition = published(workflows)
  repeat(snapshot)
  workflows.associations.push({
    id: 'repeat-association' as W.WorkflowAssociationId,
    revision: 6,
    owner: { namespace: 'growth', kind: 'repeat', id: 'series' as W.WorkflowOwnerResourceId },
    definitionId: definition.id,
    enabled: true,
    versionPolicy: 'latest_published',
    pinnedVersion: null,
  })
  const f = mountPage(snapshot, workflows)
  fireEvent.click(screen.getByRole('button', { name: en.manageRepeats }))
  fireEvent.click(screen.getByRole('button', { name: en.remove }))
  const dialog = screen.getByRole('dialog', { name: en.confirmAction })
  expect(within(dialog).getByText(en.workflowRepeatDelete, { exact: false })).toBeDefined()
  fireEvent.click(within(dialog).getByRole('button', { name: en.confirmAction }))
  await waitFor(() => {
    expect(f.dispatch).toHaveBeenCalledOnce()
  })
  expect(f.dispatch.mock.calls[0]?.[0]).toMatchObject({
    command: { kind: 'delete', collection: 'repeats', id: 'series', expectedRevision: 1 },
    workflow: { definitionId: null, expectedRevision: 6 },
  })
  expect(f.props.workflow.preview).not.toHaveBeenCalled()
  expect(f.props.workflow.rollback).not.toHaveBeenCalled()
})

it('reviews deletion from all todos against only the occurrence and its revision', async () => {
  const snapshot = data()
  repeat(snapshot)
  const occurrence = snapshot.todos[0]!
  occurrence.source = { kind: 'repeat', id: snapshot.repeats[0]!.id }
  snapshot.repeats[0]!.cycleTodoId = occurrence.id
  const f = mountPage(snapshot)
  fireEvent.click(screen.getByRole('button', { name: en.all }))
  fireEvent.click(screen.getByRole('button', { name: en.deleteRepeatOccurrence }))
  const dialog = screen.getByRole('dialog', { name: en.confirmAction })
  expect(within(dialog).getByText(en.deleteRepeatOccurrenceDescription, { exact: false })).toBeDefined()
  fireEvent.click(within(dialog).getByRole('button', { name: en.confirmAction }))
  await waitFor(() => {
    expect(f.dispatch).toHaveBeenCalledOnce()
  })
  expect(f.dispatch.mock.calls[0]?.[0]).toMatchObject({
    command: { kind: 'delete', collection: 'todos', id: occurrence.id, expectedRevision: occurrence.revision },
  })
  expect(f.dispatch.mock.calls[0]?.[0].workflow).toBeUndefined()
})
it('opens pending review only after actual workspaces name one of the completed todo owners', async () => {
  const workflows = workflowSnapshot()
  pendingWorkflow(workflows, 'other-todo', 'unrelated')
  const f = pageProps(data(), workflows)
  f.store.actions.awaitPending('todo' as G.GrowthId)
  const view = render(<GrowthPage {...f.props} />)
  expect(f.props.workflow.openPending).not.toHaveBeenCalled()
  const actual = structuredClone(workflows)
  pendingWorkflow(actual, 'todo', 'actual')
  view.rerender(<GrowthPage {...f.props} useResource={resource(f.snapshot, actual)} />)
  await waitFor(() => {
    expect(f.props.workflow.openPending).toHaveBeenCalledOnce()
  })
  expect(f.store.getSnapshot().awaitingPending).toEqual([])
  expect(f.dispatch).not.toHaveBeenCalled()
})

it('finishes selected todo confirmations before opening their actual pending workflow review', async () => {
  const snapshot = data(),
    workflows = workflowSnapshot()
  snapshot.todos.push({ ...snapshot.todos[0]!, id: 'second' as G.GrowthId, name: 'Review chapter' })
  pendingWorkflow(workflows, 'todo', 'first')
  pendingWorkflow(workflows, 'second', 'second')
  const f = pageProps(snapshot, workflows)
  f.dispatch.mockImplementation(async (request) => {
    if (request.command.kind !== 'transition') throw new Error('Only the explicitly selected completions may run.')
    f.store.actions.begin(request)
    f.store.actions.settled({
      status: 'applied',
      resource: { uri: `tn://growth/todos/${request.command.id}`, revision: 2 },
      output: { id: request.command.id },
    })
    f.store.actions.awaitPending(request.command.id)
    return true
  })
  vi.mocked(f.props.workflow.openPending).mockImplementation(() => {
    expect(f.dispatch).toHaveBeenCalledTimes(2)
    return true
  })
  render(<GrowthPage {...f.props} />)
  fireEvent.click(screen.getByRole('button', { name: en.all }))
  for (const checkbox of screen.getAllByRole('checkbox')) fireEvent.click(checkbox)
  fireEvent.click(screen.getByRole('button', { name: 'Complete selected (2)' }))
  fireEvent.click(
    within(screen.getByRole('dialog', { name: en.batchComplete })).getByRole('button', { name: en.confirmAction }),
  )
  await waitFor(() => {
    expect(f.props.workflow.openPending).toHaveBeenCalledOnce()
  })
})

it('keeps a manually selected published workflow and its original association revision inside the frozen submission', async () => {
  const workflows = workflowSnapshot(),
    old = published(workflows, 'old'),
    next = published(workflows, 'next')
  next.title = 'New completion review'
  workflows.associations.push({
    id: 'association' as W.WorkflowAssociationId,
    revision: 5,
    owner: { namespace: 'growth', kind: 'todo', id: 'todo' as W.WorkflowOwnerResourceId },
    definitionId: old.id,
    enabled: true,
    versionPolicy: 'latest_published',
    pinnedVersion: null,
  })
  const f = mountPage(data(), workflows)
  fireEvent.click(screen.getByRole('button', { name: en.edit }))
  const dialog = screen.getByRole('dialog', { name: en.edit }),
    field = within(dialog).getByRole<HTMLInputElement>('combobox', { name: en.workflowOnCompletion })
  expect(selectLabel(field)).toBe(old.title)
  pickOption(field, next.title)
  expect(f.dispatch).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: en.save }))
  await waitFor(() => {
    expect(f.dispatch).toHaveBeenCalledOnce()
  })
  expect(f.dispatch.mock.calls[0]?.[0]).toMatchObject({
    workflow: { definitionId: next.id, expectedRevision: 5 },
    command: { kind: 'updateTodo', expectedRevision: 1 },
  })
  expect(field.disabled).toBe(true)
})

it('opens the selected todo association through native navigation without writing either domain', async () => {
  const workflows = workflowSnapshot(),
    definition = published(workflows)
  workflows.associations.push({
    id: 'association' as W.WorkflowAssociationId,
    revision: 2,
    owner: { namespace: 'growth', kind: 'todo', id: 'todo' as W.WorkflowOwnerResourceId },
    definitionId: definition.id,
    enabled: true,
    versionPolicy: 'latest_published',
    pinnedVersion: null,
  })
  const f = mountPage(data(), workflows)
  fireEvent.click(screen.getByRole('button', { name: 'Review outline' }))
  fireEvent.click(screen.getByRole('button', { name: en.workflowOpenAssociation }))
  await waitFor(() => {
    expect(f.props.workflow.openAssociation).toHaveBeenCalledWith('association')
  })
  expect(f.dispatch).not.toHaveBeenCalled()
})

it('reviews only the affected fixed plan versions before a user chooses to keep results and restore a todo', async () => {
  const snapshot = data()
  snapshot.todos[0] = { ...snapshot.todos[0]!, status: 'done', doneAt: common.updatedAt }
  const f = mountPage(snapshot),
    plan = 'own-plan' as W.WorkflowPlanId
  vi.mocked(f.props.workflow.preview).mockResolvedValue({
    ok: true,
    value: { needsConfirm: true, plans: [{ id: plan, revision: 7, status: 'completed', appliedCommands: 1 }] },
  })
  fireEvent.click(screen.getByRole('button', { name: en.all }))
  fireEvent.click(screen.getByRole('button', { name: en.restore }))
  fireEvent.click(
    within(screen.getByRole('dialog', { name: en.confirmAction })).getByRole('button', { name: en.confirmAction }),
  )
  const review = await screen.findByRole('dialog', { name: en.workflowPlansTitle })
  expect(f.dispatch).not.toHaveBeenCalled()
  expect(f.props.workflow.preview).toHaveBeenCalledWith({ namespace: 'growth', kind: 'todo', id: 'todo' })
  fireEvent.click(within(review).getByRole('button', { name: en.cancel }))
  expect(f.dispatch).not.toHaveBeenCalled()
  fireEvent.click(
    within(screen.getByRole('dialog', { name: en.confirmAction })).getByRole('button', { name: en.confirmAction }),
  )
  fireEvent.click(
    within(await screen.findByRole('dialog', { name: en.workflowPlansTitle })).getByRole('button', {
      name: en.workflowKeep,
    }),
  )
  await waitFor(() => {
    expect(f.dispatch).toHaveBeenCalledOnce()
  })
  expect(f.dispatch.mock.calls[0]?.[0]).toMatchObject({
    command: { kind: 'transition', action: 'restore', collection: 'todos', id: 'todo' },
    decision: { choice: 'keep', plans: [{ id: plan, revision: 7 }], completed: [] },
  })
})

function suggestionEditor(
  workflows: W.WorkflowSnapshot,
  proposal: BusinessProposal,
  confirmation?: GrowthConfirmationReceipts,
  decomposition = false,
) {
  const base = pageProps(),
    onChange = vi.fn<Parameters<typeof TodoSuggestionEditor>[0]['onChange']>(),
    reviewPending = vi
      .fn<NonNullable<Parameters<typeof TodoSuggestionEditor>[0]['reviewPending']>>()
      .mockResolvedValue(undefined)
  const props: Parameters<typeof TodoSuggestionEditor>[0] = {
    ...base.props,
    useSession: unused,
    sessionId: 'suggestion-session' as never,
    useProjection: unused,
    useConversation: unused,
    useInput: unused,
    useChat: unused,
    useTrajectory: unused,
    inputActions: {
      insertQuote: unused,
      captureInsertion: unused,
      insertText: unused,
      setDraft: unused,
      persistDraft: unused,
      addAttachments: unused,
      removeAttachment: unused,
      pruneAttachments: unused,
      submit: unused,
    },
    useAccess: unused,
    useResource: resource(data(), workflows, confirmation),
    proposal,
    input: proposal.input,
    disabled: proposal.phase !== 'draft',
    onChange,
    reviewPending,
    workflowLabel: (key, fallback) =>
      key === 'trueNorthExpense.workflowTodoCompleteExpense' ? 'Review an expense' : fallback,
  }
  return {
    ...render(proposal.kind === 'growth.create-goal' || proposal.kind === 'growth.create-habit' || proposal.kind === 'growth.create-repeat'
      ? <CreationSuggestionEditor {...props} />
      : decomposition ? <DecompositionSuggestionEditor {...props} /> : <TodoSuggestionEditor {...props} />),
    props,
    onChange,
    reviewPending,
  }
}
const todoProposal = (): BusinessProposal => ({
  id: 'todo-suggestion' as BusinessProposal['id'],
  revision: 1,
  kind: 'growth.create-todo' as BusinessProposal['kind'],
  turn: 1,
  phase: 'draft',
  title: 'Suggested todo',
  input: { title: 'Suggested todo', planned: '2026-11-20', plannedTime: '09:00', note: '' },
})

it('shows the original expense template as a localized unsaved suggestion choice', async () => {
  const workflows = workflowSnapshot(),
    definition = published(workflows)
  definition.sourceTemplateKey = 'expense.todoCompleteExpenseConfirm' as W.WorkflowContributionId
  definition.title = 'trueNorthExpense.workflowTodoCompleteExpense'
  workflows.catalog.templates[definition.sourceTemplateKey] = { nameKey: definition.title, graph: definition.graph }
  const f = suggestionEditor(workflows, todoProposal())
  await waitFor(() => {
    expect(f.onChange).toHaveBeenCalledWith(
      expect.objectContaining({ workflow: { definitionId: definition.id, expectedRevision: null } }),
    )
  })
  fireEvent.mouseDown(screen.getByRole('combobox', { name: en.workflowOnCompletion }))
  expect(screen.getByTitle('Review an expense')).toBeDefined()
  expect(f.reviewPending).not.toHaveBeenCalled()
})

it.each(['conflict', 'notFound'] as const)(
  'shows the saved-domain fact and re-reviews a definite %s association result',
  async (status) => {
    const workflows = workflowSnapshot(),
      definition = published(workflows),
      draft = todoProposal()
    workflows.associations.push({
      id: 'existing' as W.WorkflowAssociationId,
      revision: 4,
      owner: { namespace: 'growth', kind: 'todo', id: 'saved' as W.WorkflowOwnerResourceId },
      definitionId: definition.id,
      versionPolicy: 'latest_published',
      pinnedVersion: null,
      enabled: true,
    })
    const proposal: BusinessProposal = {
      ...draft,
      phase: 'committing',
      revision: 2,
      commandId: 'original-domain-command' as never,
      input: { ...draft.input, workflow: { definitionId: definition.id, expectedRevision: null } },
    }
    const f = suggestionEditor(workflows, proposal, {
      domain: {
        status: 'applied',
        resource: { uri: 'tn://growth/todos/saved', revision: 1 },
        output: { id: 'saved' as G.GrowthId, name: 'Suggested todo' },
      },
      association: status === 'conflict' ? { status, actualRevision: 4 } : { status },
    })
    expect(screen.getByText(en.workflowSuggestionSaved)).toBeDefined()
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: en.name }).matches(':disabled')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: en.workflowSaveReview }))
    await waitFor(() => {
      expect(f.reviewPending).toHaveBeenCalledOnce()
    })
    expect(f.reviewPending.mock.calls[0]?.[0]).toMatchObject({
      title: 'Suggested todo',
      planned: '2026-11-20',
      workflow: { definitionId: definition.id, expectedRevision: 4 },
    })
    expect(f.onChange).not.toHaveBeenCalled()
  },
)

it('does not offer another association write when both receipts already committed before acknowledgement', () => {
  const workflows = workflowSnapshot(),
    definition = published(workflows),
    draft = todoProposal()
  const proposal: BusinessProposal = {
    ...draft,
    phase: 'committing',
    revision: 2,
    commandId: 'original' as never,
    input: { ...draft.input, workflow: { definitionId: definition.id, expectedRevision: null } },
  }
  suggestionEditor(workflows, proposal, {
    domain: {
      status: 'applied',
      resource: { uri: 'tn://growth/todos/saved', revision: 1 },
      output: { id: 'saved' as G.GrowthId },
    },
    association: { status: 'updated', value: null },
  })
  expect(screen.getByText(en.workflowSuggestionComplete)).toBeDefined()
  expect(screen.queryByRole('button', { name: en.workflowSaveReview })).toBeNull()
  expect(screen.queryByText(en.workflowSuggestionSaved)).toBeNull()
})

it('keeps todo edits behind confirmation and retries an unchanged frozen request', async () => {
  const f = mountPage()
  fireEvent.click(screen.getByRole('button', { name: en.edit }))
  const dialog = screen.getByRole('dialog', { name: en.edit })
  fireEvent.change(within(dialog).getByRole('textbox', { name: en.name }), {
    target: { value: 'Review the full outline' },
  })
  expect(f.dispatch).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: en.save }))
  await waitFor(() => {
    expect(within(dialog).getByRole('alert').textContent).toBe(en.saveFailed)
  })
  expect(within(dialog).getByRole<HTMLInputElement>('textbox', { name: en.name }).matches(':disabled')).toBe(true)
  fireEvent.click(within(dialog).getByRole('button', { name: en.retry }))
  await waitFor(() => {
    expect(f.dispatch).toHaveBeenCalledTimes(2)
  })
  expect(f.dispatch.mock.calls[0]?.[0]).toEqual(f.dispatch.mock.calls[1]?.[0])
  expect(f.dispatch.mock.calls[0]?.[0].command).toMatchObject({
    kind: 'updateTodo',
    expectedRevision: 1,
    input: { name: 'Review the full outline' },
  })
  expect(f.snapshot.todos[0]!.name).toBe('Review outline')
})

it('offers todo deletion and selected completion only in the all view', async () => {
  const f = mountPage()
  expect(screen.queryByRole('button', { name: en.remove })).toBeNull()
  expect(screen.queryByRole('checkbox', { name: 'Select Review outline' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.all }))
  expect(screen.getByRole('button', { name: en.remove })).toBeDefined()
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Review outline' }))
  fireEvent.click(screen.getByRole('button', { name: 'Complete selected (1)' }))
  expect(f.dispatch).not.toHaveBeenCalled()
  fireEvent.click(
    within(screen.getByRole('dialog', { name: en.batchComplete })).getByRole('button', { name: en.confirmAction }),
  )
  await waitFor(() => {
    expect(f.dispatch).toHaveBeenCalledOnce()
  })
})

const proposal = (index: number): BusinessProposal => ({
  id: `item-${index}` as BusinessProposal['id'],
  revision: 1,
  kind: 'growth.decompose-item' as BusinessProposal['kind'],
  turn: 1,
  phase: 'draft',
  title: `Suggestion ${index}`,
  input: {
    batchId: 'group',
    itemKey: String(index),
    requestHash: 'request',
    analysisSummary: 'Write and review separately.',
    parent: {
      kind: 'goal',
      id: 'goal',
      revision: 1,
      name: 'Write a book',
      importance: 3,
      difficulty: 2,
      startAt: null,
      endAt: null,
      urgency: 3,
    },
    kind: index === 1 ? 'task' : 'todo',
    title: `Suggestion ${index}`,
    reason: `Reason ${index}`,
    impact: '',
    planned: '2026-11-20',
    importance: 2,
    difficulty: 2,
  },
})
function review(confirm: DecompositionActions['confirm'] = vi.fn(), prefill = vi.fn().mockReturnValue(true)) {
  const save = vi.fn<DecompositionActions['save']>(),
    dismiss = vi.fn<DecompositionActions['dismiss']>(),
    openSuggestion = vi.fn()
  render(
    <DecompositionReview
      proposals={[proposal(1), proposal(2)]}
      data={data()}
      t={t}
      save={save}
      confirm={confirm}
      dismiss={dismiss}
      prefill={prefill}
      openEntity={async () => true}
      openSuggestion={openSuggestion}
    />,
  )
  return { save, confirm, prefill, openSuggestion }
}

it('reviews a decomposed todo in its original individual proposal before saving a workflow choice', () => {
  const workflows = workflowSnapshot(),
    definition = published(workflows)
  const f = suggestionEditor(workflows, proposal(2), undefined, true)
  expect(f.onChange).not.toHaveBeenCalled()
  expect(screen.getAllByRole('textbox', { name: en.name })).toHaveLength(1)
  pickOption(screen.getByRole('combobox', { name: en.workflowOnCompletion }), definition.title)
  expect(f.onChange).toHaveBeenLastCalledWith({
    ...proposal(2).input,
    workflow: { definitionId: definition.id, expectedRevision: null },
  })
  expect(f.reviewPending).not.toHaveBeenCalled()
})

it('uses the growth palette for decomposition selection and actions', () => {
  review()
  const panel = screen.getByRole('region', { name: en.decomposition })
  expect(panel.getAttribute('data-dsw-accent')).toBe('pine')
  expect(within(panel).getAllByRole('checkbox').length).toBeGreaterThan(1)
})

it('keeps the saved record accessible when all decomposition actions are disabled', () => {
  const applied: BusinessProposal = {
    ...proposal(1),
    phase: 'applied',
    commandId: 'confirmed' as never,
    receipt: { status: 'applied', resource: { uri: 'tn://growth/tasks/new', revision: '1' }, output: {} },
  }
  render(<DecompositionReview proposals={[applied]} data={data()} t={t}
    save={vi.fn()} confirm={vi.fn()} dismiss={vi.fn()} prefill={vi.fn()} openEntity={vi.fn()} openSuggestion={vi.fn()} />)
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: en.selectAll }).disabled).toBe(true)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.adoptSelected }).disabled).toBe(true)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: t('openDetails', { name: applied.title }) }).disabled).toBe(false)
})

it('opens the same native todo suggestion from the group and preserves unsaved group edits', () => {
  const f = review(),
    item = document.querySelector<HTMLElement>('[data-growth-suggestion="item-2"]')!
  fireEvent.click(within(item).getByRole('button', { name: en.reviewTodoWorkflow }))
  expect(f.openSuggestion).toHaveBeenCalledWith('item-2')
  fireEvent.change(within(item).getByRole('textbox', { name: en.name }), { target: { value: 'Unsaved title' } })
  expect(within(item).getByRole<HTMLButtonElement>('button', { name: en.reviewTodoWorkflow }).disabled).toBe(true)
  expect(f.save).not.toHaveBeenCalled()
  expect(f.confirm).not.toHaveBeenCalled()
})

it('retries the newly reviewed native association input after its pending-review projection replaces an uncertain group action', async () => {
  const original = proposal(2),
    confirm = vi
      .fn<DecompositionActions['confirm']>()
      .mockResolvedValue({ ok: true, value: { status: 'unconfirmed', proposal: original } })
  const props = {
    data: data(),
    t,
    save: vi.fn(),
    confirm,
    dismiss: vi.fn(),
    prefill: vi.fn().mockReturnValue(true),
    openEntity: async () => true,
    openSuggestion: vi.fn(),
  }
  const view = render(<DecompositionReview {...props} proposals={[original]} />)
  fireEvent.click(screen.getByRole('button', { name: en.adopt }))
  await waitFor(() => {
    expect(screen.getByRole('button', { name: en.retry })).toBeDefined()
  })
  const reviewed: BusinessProposal = {
    ...original,
    revision: 4,
    phase: 'committing',
    commandId: 'one-domain-command' as never,
    pendingReview: { fromRevision: 3 },
    input: {
      ...original.input,
      workflow: { definitionId: 'completion', expectedRevision: 1, requestId: 'new-association-request' },
    },
  }
  view.rerender(<DecompositionReview {...props} proposals={[reviewed]} />)
  fireEvent.click(screen.getByRole('button', { name: en.retry }))
  await waitFor(() => {
    expect(confirm).toHaveBeenCalledTimes(2)
  })
  expect(confirm.mock.calls[1]).toEqual([{ id: reviewed.id, revision: 4 }, reviewed.input])
})

it('adopts selected items independently and sends their edited fields', async () => {
  const confirm = vi.fn<DecompositionActions['confirm']>().mockImplementation(async (ref, input) => ({
    ok: true,
    value: {
      status: 'updated',
      proposal: {
        ...proposal(ref.id === 'item-1' ? 1 : 2),
        input,
        phase: 'applied',
        commandId: 'confirmed' as never,
        receipt: { status: 'applied', resource: { uri: 'tn://growth/tasks/new', revision: '1' }, output: {} },
      },
    },
  }))
  review(confirm)
  const first = document.querySelector<HTMLElement>('[data-growth-suggestion="item-1"]')!,
    second = document.querySelector<HTMLElement>('[data-growth-suggestion="item-2"]')!
  fireEvent.change(within(first).getByRole('textbox', { name: en.name }), {
    target: { value: 'Reviewed first suggestion' },
  })
  fireEvent.click(within(second).getByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: en.adoptSelected }))
  await waitFor(() => {
    expect(confirm).toHaveBeenCalledOnce()
  })
  expect(confirm.mock.calls[0]).toMatchObject([{ id: 'item-1', revision: 1 }, { title: 'Reviewed first suggestion' }])
})

it('drafts a selected-only follow-up without confirming either item', () => {
  const f = review()
  fireEvent.click(
    within(document.querySelector<HTMLElement>('[data-growth-suggestion="item-2"]')!).getByRole('checkbox'),
  )
  fireEvent.click(screen.getByRole('button', { name: en.followup }))
  expect(f.prefill).toHaveBeenCalledOnce()
  expect(f.prefill.mock.calls[0]?.[0]).toContain('Suggestion 1')
  expect(f.prefill.mock.calls[0]?.[0]).not.toContain('Suggestion 2')
  expect(f.confirm).not.toHaveBeenCalled()
})

it('freezes an unconfirmed item and retries its exact native proposal reference and input', async () => {
  const confirm = vi
    .fn<DecompositionActions['confirm']>()
    .mockResolvedValue({ ok: false, error: new RemoteError('business/persistence', 'Unconfirmed', {}) })
  review(confirm)
  const item = document.querySelector<HTMLElement>('[data-growth-suggestion="item-1"]')!
  fireEvent.click(within(item).getByRole('button', { name: en.adopt }))
  await waitFor(() => {
    expect(within(item).getByRole('button', { name: en.retry })).toBeDefined()
  })
  expect(within(item).getByRole<HTMLInputElement>('textbox', { name: en.name }).matches(':disabled')).toBe(true)
  fireEvent.click(within(item).getByRole('button', { name: en.retry }))
  await waitFor(() => {
    expect(confirm).toHaveBeenCalledTimes(2)
  })
  expect(confirm.mock.calls[0]).toEqual(confirm.mock.calls[1])
})

it('retains focus across navigation and records elapsed time without completing its source todo', async () => {
  const snapshot = data(),
    store = createGrowthUiStore(1500).create(),
    dispatch = vi.fn<Parameters<typeof GrowthTimerOverlay>[0]['dispatch']>().mockResolvedValue(true)
  const beganAt = Date.now() - 61000
  store.actions.startTimer(
    { kind: 'todo', id: snapshot.todos[0]!.id },
    true,
    beganAt,
    'focus-record' as G.GrowthCommandId,
  )
  store.actions.resumeTimer(beganAt)
  store.actions.openTarget('goals', snapshot.goals[0]!.id)
  const props: Parameters<typeof GrowthTimerOverlay>[0] = {
    t,
    dispatch,
    actions: store.actions,
    useStore: bindSnapshotSelector(store),
    useResource: resource(snapshot),
    useRemoteAccess: unused,
    usePanelInfo: unused,
    useSessions: unused,
    useSessionStatus: unused,
    useSessionRetainInfo: unused,
    useWorkspaces: unused,
    useSessionAccess: unused,
    useWorkspaceAccess: unused,
    useContextMenu: unused,
  }
  render(<GrowthTimerOverlay {...props} />)
  fireEvent.click(screen.getByRole('button', { name: en.fullscreen }))
  await waitFor(() => {
    expect(screen.getByRole('dialog', { name: en.timer })).toBeDefined()
  })
  expect(screen.queryByRole('combobox')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.finishTimer }))
  expect(dispatch.mock.calls[0]?.[0].command).toMatchObject({
    kind: 'recordTime',
    input: { source: { kind: 'todo', id: 'todo' } },
  })
  const command = dispatch.mock.calls[0]?.[0].command
  if (command?.kind !== 'recordTime') throw new Error('The timer must submit one time record.')
  expect(command.input.durationSeconds).toBeGreaterThanOrEqual(61)
  expect(snapshot.todos[0]!.status).toBe('todo')
})

function countdown(durationSeconds: number) {
  const base = pageProps(),
    store = createGrowthUiStore(durationSeconds).create()
  const dispatch = vi
    .fn<Parameters<typeof GrowthTimerOverlay>[0]['dispatch']>()
    .mockImplementation(async (request, _scope, now) => {
      store.actions.beginTimer(request, now)
      store.actions.uncertainTimer()
      return false
    })
  store.actions.startTimer(
    { kind: 'todo', id: 'todo' as G.GrowthId },
    true,
    Date.now(),
    'one-focus-command' as G.GrowthCommandId,
  )
  const props: Parameters<typeof GrowthTimerOverlay>[0] = {
    ...base.props,
    actions: store.actions,
    useStore: bindSnapshotSelector(store),
    dispatch,
  }
  const view = render(<GrowthTimerOverlay {...props} />)
  return { ...view, store, dispatch, snapshot: base.snapshot }
}

it('keeps a successful focus timer visible and ready with a fresh command identity for the next session', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-14T00:00:00Z'))
  const f = countdown(3)
  let next = 0
  f.dispatch.mockImplementation(async (request, _scope, now) => {
    f.store.actions.beginTimer(request, now)
    f.store.actions.settleTimer(
      {
        status: 'applied',
        resource: { uri: 'tn://growth/times/saved', revision: 1 },
        output: { id: 'saved' as G.GrowthId },
      },
      now,
      `next-focus-${++next}` as G.GrowthCommandId,
    )
    return true
  })
  fireEvent.click(screen.getByRole('button', { name: en.startTimer }))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000)
  })
  expect(f.dispatch).toHaveBeenCalledOnce()
  expect(f.store.getSnapshot().timer).toMatchObject({
    id: 'next-focus-1',
    visible: true,
    resumedAt: null,
    elapsedMs: 0,
    request: null,
  })
  expect(screen.getByText('00:00:03')).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en.startTimer }))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000)
  })
  expect(f.dispatch).toHaveBeenCalledTimes(2)
  expect(f.dispatch.mock.calls[0]?.[0].id).toBe('one-focus-command')
  expect(f.dispatch.mock.calls[1]?.[0].id).toBe('next-focus-1')
  expect(f.snapshot.todos[0]?.status).toBe('todo')
})

it('minimizes a running timer, hides a paused timer without losing elapsed time, and resets visibly without recording', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-14T00:00:00Z'))
  const f = countdown(10)
  fireEvent.click(screen.getByRole('button', { name: en.startTimer }))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000)
  })
  fireEvent.click(screen.getByRole('button', { name: en.fullscreen }))
  fireEvent.click(screen.getByRole('button', { name: en.minimize }))
  expect(f.store.getSnapshot().timer).toMatchObject({ visible: true, expanded: false })
  fireEvent.click(screen.getByRole('button', { name: en.pause }))
  fireEvent.click(screen.getByRole('button', { name: en.close }))
  expect(f.store.getSnapshot().timer).toMatchObject({ visible: false, elapsedMs: 1000 })
  expect(screen.queryByText('00:00:09')).toBeNull()
  act(() => {
    f.store.actions.startTimer(
      { kind: 'todo', id: 'todo' as G.GrowthId },
      true,
      Date.now(),
      'unused-new-open-id' as G.GrowthCommandId,
    )
  })
  expect(screen.getByText('00:00:09')).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en.fullscreen }))
  fireEvent.click(screen.getByRole('button', { name: en.resetTimer }))
  fireEvent.click(
    within(screen.getByRole('dialog', { name: en.resetTimer })).getByRole('button', { name: en.resetTimer }),
  )
  expect(f.store.getSnapshot().timer).toMatchObject({ visible: true, elapsedMs: 0, resumedAt: null })
  expect(f.store.getSnapshot().timer?.id).not.toBe('one-focus-command')
  expect(f.dispatch).not.toHaveBeenCalled()
})

it('counts down the original 25 minutes after explicit start and retains one automatic request through unknown-result retry', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-14T00:00:00Z'))
  const f = countdown(1500)
  expect(screen.getByText('00:25:00')).toBeDefined()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60000)
  })
  expect(screen.getByText('00:25:00')).toBeDefined()
  expect(f.dispatch).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en.startTimer }))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1499000)
  })
  expect(screen.getByText('00:00:01')).toBeDefined()
  act(() => {
    f.store.actions.openTarget('goals', 'goal')
  })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000)
  })
  expect(f.dispatch).toHaveBeenCalledOnce()
  expect(f.dispatch.mock.calls[0]?.[0]).toMatchObject({
    id: 'one-focus-command',
    command: {
      kind: 'recordTime',
      input: {
        durationSeconds: 1500,
        source: { kind: 'todo', id: 'todo' },
        startAt: '2026-11-14T00:01:00.000Z',
        endAt: '2026-11-14T00:26:00.000Z',
      },
    },
  })
  expect(f.store.getSnapshot().timer?.resumedAt).toBeNull()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.close }).disabled).toBe(true)
  act(() => {
    f.store.actions.closeTimer()
    f.store.actions.resetTimer(Date.now(), 'forbidden-reset-id' as G.GrowthCommandId)
  })
  expect(f.store.getSnapshot().timer).toMatchObject({ id: 'one-focus-command', visible: true })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60000)
  })
  expect(f.dispatch).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: en.fullscreen }))
  fireEvent.click(screen.getByRole('button', { name: en.retry }))
  expect(f.dispatch).toHaveBeenCalledTimes(2)
  expect(f.dispatch.mock.calls[1]?.[0]).toEqual(f.dispatch.mock.calls[0]?.[0])
  expect(f.store.getSnapshot().target.collection).toBe('goals')
  expect(f.snapshot.todos[0]?.status).toBe('todo')
  f.unmount()
})

it('excludes paused time from the configured countdown', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-14T00:00:00Z'))
  const f = countdown(3)
  fireEvent.click(screen.getByRole('button', { name: en.startTimer }))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000)
  })
  fireEvent.click(screen.getByRole('button', { name: en.pause }))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50000)
  })
  expect(screen.getByText('00:00:02')).toBeDefined()
  expect(f.dispatch).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en.resume }))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000)
  })
  expect(f.dispatch).toHaveBeenCalledOnce()
  expect(f.dispatch.mock.calls[0]?.[0]).toMatchObject({
    command: {
      kind: 'recordTime',
      input: { durationSeconds: 3, startAt: '2026-11-14T00:00:50.000Z', endAt: '2026-11-14T00:00:53.000Z' },
    },
  })
  f.unmount()
  expect(vi.getTimerCount()).toBe(0)
})

it('cancels a running interval on unload without writing an unfinished focus record', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-14T00:00:00Z'))
  const f = countdown(10)
  fireEvent.click(screen.getByRole('button', { name: en.startTimer }))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000)
  })
  expect(vi.getTimerCount()).toBe(1)
  f.unmount()
  expect(vi.getTimerCount()).toBe(0)
  await vi.advanceTimersByTimeAsync(20000)
  expect(f.dispatch).not.toHaveBeenCalled()
})

it('projects the complete mind forest independently of retained goal-tree filters and shows the original empty state', () => {
  const snapshot = data(),
    root = snapshot.goals[0]!
  snapshot.goals.push({ ...root, id: 'other-goal' as G.GrowthId, name: 'Other root' })
  const f = mountPage(snapshot)
  fireEvent.click(screen.getByRole('button', { name: en.goals }))
  fireEvent.change(screen.getByRole('textbox', { name: en.search }), { target: { value: 'Write' } })
  expect(screen.queryByRole('button', { name: 'Other root' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.mindMap }))
  expect(f.container.querySelector(`[data-cell-id="${goalMindCellId('other-goal')}"]`)).not.toBeNull()
  expect(screen.queryByRole('textbox', { name: en.search })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.list }))
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: en.search }).value).toBe('Write')
  expect(screen.queryByRole('button', { name: 'Other root' })).toBeNull()
  f.rerender(<GrowthPage {...f.props} useResource={resource({ ...snapshot, goals: [], todos: [] })} />)
  fireEvent.click(screen.getByRole('button', { name: en.mindMap }))
  expect(screen.getByText(en.empty)).toBeDefined()
  expect(screen.queryByRole('application')).toBeNull()
  expect(f.dispatch).not.toHaveBeenCalled()
})

it.each(['child', 'sibling'] as const)(
  'prepares the original mind-map %s relation in a reviewed native goal form',
  (relation) => {
    const snapshot = data(),
      parent = snapshot.goals[0]!,
      child = {
        ...parent,
        id: 'child-goal' as G.GrowthId,
        parentId: parent.id,
        type: 'result' as const,
        name: 'Child goal',
      }
    snapshot.goals.push(child)
    const f = mountPage(snapshot)
    fireEvent.click(screen.getByRole('button', { name: en.goals }))
    fireEvent.click(screen.getByRole('button', { name: en.mindMap }))
    const node = f.container.querySelector(`[data-cell-id="${goalMindCellId(child.id)}"]`)
    if (!node) throw new Error('The actual child mind node was not rendered')
    fireEvent.contextMenu(node, { clientX: 30, clientY: 30 })
    fireEvent.click(screen.getByRole('menuitem', { name: relation === 'child' ? en.addChild : en.addSibling }))
    const dialog = screen.getByRole('dialog', { name: en.add })
    expect(selectLabel(within(dialog).getByRole('combobox', { name: en.parent }))).toBe(
      `${en.goal}: ${relation === 'child' ? child.name : parent.name}`,
    )
    expect(selectLabel(within(dialog).getByRole('combobox', { name: en.type }))).toBe(en.result)
    expect(f.dispatch).not.toHaveBeenCalled()
  },
)

it('copies a mind node through a new reviewed domain draft, retaining its parent and resetting its dates', async () => {
  const snapshot = data(),
    parent = snapshot.goals[0]!,
    child = {
      ...parent,
      id: 'child-goal' as G.GrowthId,
      parentId: parent.id,
      type: 'result' as const,
      name: 'Child goal',
      startAt: '2026-11-01T00:00:00Z',
      endAt: '2026-11-30T00:00:00Z',
    }
  snapshot.goals.push(child)
  const f = mountPage(snapshot)
  fireEvent.click(screen.getByRole('button', { name: en.goals }))
  fireEvent.click(screen.getByRole('button', { name: en.mindMap }))
  const node = f.container.querySelector(`[data-cell-id="${goalMindCellId(child.id)}"]`)
  if (!node) throw new Error('The actual child mind node was not rendered')
  fireEvent.contextMenu(node, { clientX: 30, clientY: 30 })
  fireEvent.click(screen.getByRole('menuitem', { name: en.copy }))
  const dialog = screen.getByRole('dialog', { name: en.add })
  expect(within(dialog).getByLabelText<HTMLInputElement>(en.name).value).toBe(t('copiedGoalName', { name: child.name }))
  expect(selectLabel(within(dialog).getByRole('combobox', { name: en.parent }))).toBe(`${en.goal}: ${parent.name}`)
  expect(within(dialog).getByLabelText<HTMLInputElement>(en.startAt).value).toBe('')
  expect(within(dialog).getByLabelText<HTMLInputElement>(en.endAt).value).toBe('')
  expect(f.dispatch).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: en.save }))
  await waitFor(() => {
    expect(f.dispatch).toHaveBeenCalledOnce()
  })
  expect(f.dispatch.mock.calls[0]?.[0].command).toMatchObject({
    kind: 'createGoal',
    input: { parentId: parent.id, startAt: null, endAt: null, type: 'result' },
  })
  expect(snapshot.goals).toHaveLength(2)
})

it('edits custom monthly ordinal rules and removes old termination fields when changing the end mode', () => {
  let latest: G.GrowthRepeatRule = {
    repeatMode: 'daily',
    repeatStartDate: '2026-11-13',
    repeatEndMode: 'forTimes',
    repeatTimes: 10,
  }
  function Harness() {
    const [value, setValue] = useState<G.GrowthRepeatRule>(latest)
    return (
      <RecurrenceEditor
        value={value}
        t={t}
        onChange={(value) => {
          latest = value
          setValue(value)
        }}
      />
    )
  }
  render(<Harness />)
  pickOption(screen.getByRole('combobox', { name: en.repeatRule }), en.custom)
  pickOption(screen.getAllByRole('combobox', { name: en.repeatRule })[1]!, en.monthUnit)
  pickOption(screen.getByRole('combobox', { name: en.monthlyMode }), en.ordinalDay)
  pickOption(screen.getByRole('combobox', { name: en.dayKind }), en.weekdays)
  pickOption(screen.getByRole('combobox', { name: en.repeatEnd }), en.forever)
  expect(parseGrowthRepeatRule(latest)).toMatchObject({ ok: true })
  expect(latest).toMatchObject({
    repeatMode: 'custom',
    repeatEndMode: 'forever',
    repeatConfig: { intervalUnit: 'month', month: { monthlyType: 'ordinalDay' } },
  })
  expect(latest).not.toHaveProperty('repeatTimes')
})

it('edits default reminder slots in the dedicated Settings page and submits their reviewed preference version', async () => {
  const f = mountPage()
  fireEvent.click(screen.getByRole('button', { name: en.settings }))
  const nav = screen.getByRole('navigation', { name: en.settingsCategories })
  fireEvent.click(within(nav).getByRole('button', { name: en.reminderTodoTitle }))
  const page = screen.getByRole('form', { name: en.reminderSettings }),
    todoSection = within(page).getByRole('region', { name: en.todos })
  fireEvent.click(
    within(todoSection).getByRole('button', {
      name: `${en.reminderOverdue} — ${t('reminderRemoveTime', { time: '21:00' })}`,
    }),
  )
  const overdueInput = within(todoSection).getByLabelText(`${en.reminderOverdue} — ${en.reminderAddTime}`)
  pickDate(overdueInput, '22:00')
  fireEvent.click(within(overdueInput.closest('.sue-picker')!.parentElement!).getByRole('button', { name: en.reminderAddTime }))
  expect(f.dispatch).not.toHaveBeenCalled()
  fireEvent.click(within(page).getByRole('button', { name: en.save }))
  await waitFor(() => {
    expect(f.dispatch).toHaveBeenCalledOnce()
  })
  expect(f.dispatch.mock.calls[0]?.[0].command).toMatchObject({
    kind: 'updateReminders',
    expectedRevision: 0,
    input: { todo: { overdueTimes: ['08:00', '22:00'] } },
  })
})

it('prepares native decomposition from a goal page without dispatching a business mutation', async () => {
  const f = mountPage()
  fireEvent.click(screen.getByRole('button', { name: en.goals }))
  await screen.findByRole('button', { name: en.askDecompose })
  fireEvent.click(screen.getByRole('button', { name: en.askDecompose }))
  expect(f.prepareDecomposition).toHaveBeenCalledWith('goal', 'goal', 'Write a book')
  expect(f.dispatch).not.toHaveBeenCalled()
})

it('reviews a standalone goal without losing the planned date or goal type on rename', () => {
  const input = {
    title: 'Read', description: '', importance: 3, difficulty: 2, parentId: null, goalType: 'vision',
    startAt: '2027-01-01T08:00:23+08:00', endAt: null,
  }
  const f = suggestionEditor(workflowSnapshot(), {
    ...todoProposal(), kind: 'growth.create-goal' as BusinessProposal['kind'], input,
  })
  fireEvent.change(screen.getByLabelText(en.name), { target: { value: 'Read 30 books' } })
  expect(f.onChange).toHaveBeenCalledWith({ ...input, title: 'Read 30 books' })
})

it('keeps the AI check-in schedule and reminder when editing an independent habit', () => {
  const input = {
    title: 'Jog', description: '', importance: 3, difficulty: 2, goalIds: [], tags: [], reminderTimes: ['19:30'],
    rule: { repeatStartDate: '2027-01-04', repeatMode: 'weekly', repeatConfig: { weekdays: [1, 3, 5] }, repeatEndMode: 'forever' },
  }
  const f = suggestionEditor(workflowSnapshot(), {
    ...todoProposal(), kind: 'growth.create-habit' as BusinessProposal['kind'], input,
  })
  fireEvent.click(screen.getByRole('checkbox', { name: t('weekdayNumber', { day: 3 }) }))
  expect(f.onChange).toHaveBeenCalledWith({ ...input, rule: { ...input.rule, repeatConfig: { weekdays: [1, 5] } } })
})

it('shows the first eligible occurrence when reviewing a recurring errand', () => {
  const input = {
    title: 'Rent', description: '', importance: null, urgency: null, reminder: null,
    planStartTime: '09:00', planEndTime: '09:00',
    rule: { repeatStartDate: '2027-01-01', repeatMode: 'monthly', repeatConfig: { monthlyType: 'day', day: 12 }, repeatEndMode: 'forever' },
  }
  const f = suggestionEditor(workflowSnapshot(), {
    ...todoProposal(), kind: 'growth.create-repeat' as BusinessProposal['kind'], input,
  })
  expect(screen.getByText(en.firstOccurrence + ' 2027-01-12')).toBeTruthy()
  fireEvent.change(screen.getByLabelText(en.name), { target: { value: 'Rent 320' } })
  expect(f.onChange).toHaveBeenCalledWith({ ...input, title: 'Rent 320' })
})

it('saves a separate agenda window and preserves automatic habit visibility', async () => {
  const f = mountPage()
  fireEvent.click(screen.getByRole('button', { name: en.settings }))
  const form = within(screen.getByRole('form', { name: en.agendaTitle }))
  fireEvent.click(within(form.getByRole('region', { name: en.repeats })).getByRole('switch'))
  fireEvent.change(form.getByLabelText(en.repeats + ' ' + en.agendaDays), { target: { value: '0' } })
  fireEvent.click(form.getByRole('button', { name: en.save }))
  await waitFor(() => { expect(f.dispatch).toHaveBeenCalledOnce() })
  expect(f.dispatch.mock.calls[0]?.[0].command).toEqual({
    kind: 'updateAgenda', expectedRevision: 0, input: { todo: 3, repeat: 0, habit: null },
  })
})

it('navigates settings categories, preserves cross-category drafts, and resets or discards per category', async () => {
  const f = mountPage()
  f.dispatch.mockImplementation(async (request) => {
    f.store.actions.begin(request)
    f.store.actions.settled({
      status: 'applied',
      resource: { uri: 'tn://growth/settings', revision: 1 },
      output: { id: f.snapshot.goals[0]!.id },
    })
    return true
  })
  fireEvent.click(screen.getByRole('button', { name: en.settings }))
  const nav = screen.getByRole('navigation', { name: en.settingsCategories })

  // Edit agenda todos days ahead, switch away and back, verify draft survives
  const agendaForm = within(screen.getByRole('form', { name: en.agendaTitle }))
  fireEvent.change(agendaForm.getByLabelText(`${en.todos} ${en.agendaDays}`), { target: { value: '5' } })
  fireEvent.click(within(nav).getByRole('button', { name: en.reminderTaskTitle }))
  const taskForm = within(screen.getByRole('form', { name: en.reminderSettings }))
  const taskSection = within(taskForm.getByRole('region', { name: en.tasks }))
  fireEvent.click(taskSection.getByRole('switch'))
  fireEvent.click(within(nav).getByRole('button', { name: en.reminderHabitTitle }))
  const habitForm = within(screen.getByRole('form', { name: en.reminderSettings }))
  const habitSection = within(habitForm.getByRole('region', { name: en.habits }))
  fireEvent.click(
    habitSection.getByRole('button', {
      name: `${en.reminderTimes} — ${t('reminderRemoveTime', { time: '21:00' })}`,
    }),
  )
  // Discard only habit changes, preserving task changes for save
  fireEvent.click(habitForm.getByRole('button', { name: en.reminderDiscard }))
  expect(habitForm.getByRole<HTMLButtonElement>('button', { name: en.reminderDiscard }).disabled).toBe(true)
  fireEvent.click(habitForm.getByRole('button', { name: en.save }))
  await waitFor(() => { expect(f.dispatch).toHaveBeenCalledOnce() })
  expect(f.dispatch.mock.calls[0]?.[0].command).toMatchObject({
    kind: 'updateReminders',
    expectedRevision: 0,
    input: {
      task: { currentTimes: [], overdueTimes: ['08:00', '21:00'] },
      habit: { times: ['21:00'] },
    },
  })

  // Switch back to agenda and verify the unsaved draft is still intact, then reset defaults
  fireEvent.click(within(nav).getByRole('button', { name: en.agendaTitle }))
  const agendaAgain = within(screen.getByRole('form', { name: en.agendaTitle }))
  expect(agendaAgain.getByLabelText<HTMLInputElement>(`${en.todos} ${en.agendaDays}`).value).toBe('5')
  fireEvent.click(agendaAgain.getByRole('button', { name: en.reminderResetDefaults }))
  expect(agendaAgain.getByLabelText<HTMLInputElement>(`${en.todos} ${en.agendaDays}`).value).toBe('3')
})

it('handles agenda/reminder conflicts, resets, discards, empty inputs, and committed revision sync', async () => {
  const initial = data()
  const dispatch = vi.fn<Parameters<typeof GrowthPage>[0]['dispatch']>()
  const rendered = render(
    <GrowthSettings
      data={initial}
      t={t}
      busy={false}
      request={null}
      error={null}
      dispatch={dispatch}
    />,
  )
  const nav = screen.getByRole('navigation', { name: en.settingsCategories })
  const agendaNav = within(nav).getByRole('button', { name: en.agendaTitle })
  agendaNav.scrollIntoView = vi.fn()
  fireEvent.focus(agendaNav)

  // Agenda: empty number input, switch off & back on, discard, save success
  const agendaForm = screen.getByRole('form', { name: en.agendaTitle })
  const todoInput = within(agendaForm).getByLabelText<HTMLInputElement>(`${en.todos} ${en.agendaDays}`)
  fireEvent.change(todoInput, { target: { value: '' } })
  expect(todoInput.value).toBe('')
  fireEvent.change(todoInput, { target: { value: '4' } })
  const repeatSwitch = within(within(agendaForm).getByRole('region', { name: en.repeats })).getByRole('switch')
  fireEvent.click(repeatSwitch)
  const repeatInput = within(agendaForm).getByLabelText<HTMLInputElement>(`${en.repeats} ${en.agendaDays}`)
  fireEvent.change(repeatInput, { target: { value: '' } })
  expect(repeatInput.value).toBe('')
  fireEvent.click(repeatSwitch)
  fireEvent.click(within(agendaForm).getByRole('button', { name: en.reminderDiscard }))
  expect(todoInput.value).toBe('3')

  // Save agenda successfully and confirm saved notice
  fireEvent.change(todoInput, { target: { value: '2' } })
  dispatch.mockResolvedValueOnce(true)
  fireEvent.submit(agendaForm)
  await waitFor(() => { expect(screen.getByText(en.agendaSaved)).toBeTruthy() })

  // Agenda conflict state & reviewLatest button, plus busy submit guard
  fireEvent.change(todoInput, { target: { value: '6' } })
  rendered.rerender(
    <GrowthSettings data={initial} t={t} busy={true} request={null} error="conflict" dispatch={dispatch} />,
  )
  fireEvent.submit(screen.getByRole('form', { name: en.agendaTitle }))
  expect(dispatch).toHaveBeenCalledTimes(1)
  rendered.rerender(
    <GrowthSettings data={initial} t={t} busy={false} request={null} error="conflict" dispatch={dispatch} />,
  )
  fireEvent.click(within(screen.getByRole('form', { name: en.agendaTitle })).getByRole('button', { name: en.reviewLatest }))

  // Reminders: todo todayTimes, task overdueTimes, reset defaults, busy guard, save, external sync, conflict review
  fireEvent.click(within(nav).getByRole('button', { name: en.reminderTodoTitle }))
  const todoReminderSection = within(screen.getByRole('form', { name: en.reminderSettings })).getByRole('region', { name: en.todos })
  fireEvent.click(within(todoReminderSection).getByRole('switch'))
  fireEvent.click(within(screen.getByRole('form', { name: en.reminderSettings })).getByRole('button', { name: en.reminderResetDefaults }))

  fireEvent.click(within(nav).getByRole('button', { name: en.reminderTaskTitle }))
  const taskReminderSection = within(screen.getByRole('form', { name: en.reminderSettings })).getByRole('region', { name: en.tasks })
  fireEvent.click(
    within(taskReminderSection).getByRole('button', {
      name: `${en.reminderOverdue} — ${t('reminderRemoveTime', { time: '21:00' })}`,
    }),
  )
  // Busy guard prevents duplicate reminder submission
  rendered.rerender(
    <GrowthSettings data={initial} t={t} busy={true} request={null} error={null} dispatch={dispatch} />,
  )
  fireEvent.submit(screen.getByRole('form', { name: en.reminderSettings }))
  expect(dispatch).toHaveBeenCalledTimes(1)

  // Successful reminder save + committed snapshot update shows saved notice and syncs newer external revision
  rendered.rerender(
    <GrowthSettings data={initial} t={t} busy={false} request={null} error={null} dispatch={dispatch} />,
  )
  dispatch.mockResolvedValueOnce(true)
  fireEvent.submit(screen.getByRole('form', { name: en.reminderSettings }))
  await waitFor(() => { expect(dispatch).toHaveBeenCalledTimes(2) })
  const updatedSnapshot = {
    ...initial,
    reminderSettings: {
      revision: 1,
      settings: {
        ...initial.reminderSettings.settings,
        task: { ...initial.reminderSettings.settings.task, overdueTimes: ['08:00'] },
      },
    },
  }
  rendered.rerender(
    <GrowthSettings data={updatedSnapshot} t={t} busy={false} request={null} error={null} dispatch={dispatch} />,
  )
  expect(screen.getByText(en.reminderSaved)).toBeTruthy()
  const externalSyncSnapshot = { ...updatedSnapshot, reminderSettings: { ...updatedSnapshot.reminderSettings, revision: 2 } }
  rendered.rerender(
    <GrowthSettings data={externalSyncSnapshot} t={t} busy={false} request={null} error={null} dispatch={dispatch} />,
  )

  // Reminder conflict view and reviewLatest action
  rendered.rerender(
    <GrowthSettings data={externalSyncSnapshot} t={t} busy={false} request={null} error="conflict" dispatch={dispatch} />,
  )
  expect(screen.getByRole('alert')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en.reviewLatest }))
})

it('checks in from a single weekly agenda row without a scheduled todo', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-27T02:00:00Z'))
  const snapshot = habitCycle('missing')
  const habit = snapshot.habits[0]!
  habit.cycleTodoId = null
  habit.schedule.rule = { repeatMode: 'weeklyGoal', repeatConfig: { days: 2 }, repeatStartDate: '2026-12-24', repeatEndMode: 'forever' }
  snapshot.timeZone = 'Asia/Shanghai'
  const f = mountPage(snapshot)
  fireEvent.click(screen.getByRole('button', { name: en.todos }))
  expect(screen.getByText(/2026-12-21 – 2026-12-27 · 0\/2/u)).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en.checkIn }))
  const dialog = screen.getByRole('dialog', { name: en.confirmAction })
  fireEvent.click(within(dialog).getByRole('button', { name: en.confirmAction }))
  await waitFor(() => expect(f.dispatch).toHaveBeenCalledOnce())
  expect(f.dispatch.mock.calls[0]?.[0]).toMatchObject({
    command: { kind: 'transition', collection: 'habits', id: habit.id, expectedRevision: 5, action: 'complete' },
  })
})

it('presents Growth digest and individual notifications in active locale and reveals today schedule for digests', () => {
  const tz = makeTranslate(zh)
  const baseRow = {
    id: 'n1' as never,
    source: 'growth',
    dedupeKey: 'k1',
    muteKey: 'todo:digest-todo:2026-11-13',
    title: 'Alpha · Beta',
    body: '2026-11-13 09:00',
    target: { kind: 'entity' as const, uri: 'tn://growth/todos/digest-todo' },
    createdAt: '2026-11-13T01:00:00.000Z',
    updatedAt: '2026-11-13T01:00:00.000Z',
    readAt: null,
  }
  expect(growthNotificationPresentation(baseRow, tz)).toEqual({
    title: zh.todoDigestTitle,
    body: 'Alpha · Beta · 2026-11-13 09:00',
    source: zh.title,
  })
  expect(growthNotificationPresentation({ ...baseRow, body: '', target: { kind: 'entity', uri: 'tn://growth/tasks/digest-task' } }, t)).toEqual({
    title: en.taskDigestTitle,
    body: 'Alpha · Beta',
    source: en.title,
  })
  expect(growthNotificationPresentation({ ...baseRow, target: { kind: 'entity', uri: 'tn://growth/habits/digest-habit' } }, t)).toEqual({
    title: en.habitDigestTitle,
    body: 'Alpha · Beta · 2026-11-13 09:00',
    source: en.title,
  })
  expect(growthNotificationPresentation({ ...baseRow, target: { kind: 'entity', uri: 'tn://growth/todos/single-1' } }, t)).toEqual({
    title: 'Alpha · Beta',
    body: '2026-11-13 09:00',
    source: en.title,
  })
  expect(growthNotificationPresentation({ ...baseRow, target: null }, t)).toEqual({
    title: 'Alpha · Beta',
    body: '2026-11-13 09:00',
    source: en.title,
  })

  const f = mountPage(data())
  act(() => {
    f.store.actions.openTarget('todos', 'digest-todo')
  })
  expect(screen.getByRole('button', { name: en.scheduleView }).getAttribute('aria-pressed')).toBe('true')
  act(() => {
    f.store.actions.openTarget('tasks', 'digest-task')
  })
  expect(screen.getByRole('button', { name: en.taskToday }).getAttribute('aria-pressed')).toBe('true')
})
