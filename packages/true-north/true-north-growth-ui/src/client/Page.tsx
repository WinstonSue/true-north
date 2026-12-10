/** Native organizer views derive lists, boards and progress directly from committed domain records. */
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { useEffect, useRef, useState } from 'react'
import {
  Button,
  Checkbox,
  DesignSelect,
  EmptyState,
  IconGoalOutlineRegular,
  IconPlusOutlineRegular,
  IconSearchOutlineRegular,
  InlineNotice,
  Input,
  ListSkeleton,
  Modal,
  PanelHeader,
  Pill,
  SplitButton,
  Tag,
  type TagTone,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsStore } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type * as G from '@deepseek-ai/dsh-true-north-growth/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-true-north-workflow-ui/client'
import type { createGrowthUiStore } from './store.ts'
import type { GrowthPageActions } from './types.ts'
import { editGrowth, editorCommand, localInput } from './model.ts'
import { GrowthForm } from './GrowthForm.tsx'
import { MindMap } from './MindMap.tsx'
import { GrowthSettings } from './GrowthSettings.tsx'
import { AssociationRecovery, WorkflowAssociationSummary } from './WorkflowFields.tsx'
import { growthAssociation, pendingTodoWorkspaces } from './workflow.ts'
import type { GrowthRequest } from './store.ts'
import type { GrowthLocaleKey } from './locales.ts'
import { TaskCalendar } from './TaskCalendar.tsx'
import { TaskAgenda } from './TaskAgenda.tsx'
import { TodoAgenda, TodoCalendar } from './TodoCalendar.tsx'
import { CollectionFilters } from './CollectionFilters.tsx'
import { emptyGoalFilters, emptyTodoFilters, filterGoals, matchesTodoFilters } from './collection-filters.ts'
import { GoalOverview } from './GoalOverview.tsx'
import { RecordFacts } from './RecordFacts.tsx'
import { CompletionTime } from './CompletionTime.tsx'
import { GoalTree } from './GoalTree.tsx'
import { TaskFilters } from './TaskFilters.tsx'
import { TaskTree } from './TaskTree.tsx'
import { emptyTaskFilters, matchesTaskFilters } from './task-agenda.ts'
import { habitOccurrence, type HabitOccurrence } from './habit-occurrence.ts'
import css from './Growth.module.css'

type Store = PropsStore<ReturnType<typeof createGrowthUiStore>>
type Locale = PropsLocale<'trueNorthGrowth'>
type Props = PropsRuntime<'main'> & PropsRenderFactories & Store & Locale & InjectFace<GrowthPageActions>
type Record = G.GrowthRecords[G.GrowthCollection]
type Transition = Extract<G.GrowthCommand, { kind: 'transition' }>['action']

/**
 * Use the existing goal glyph for native Growth navigation.
 * @param props - Sidebar-owned glyph dimensions.
 * @returns decorative native icon.
 */
export function GrowthIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconGoalOutlineRegular size={size} />
}

function growthStatusTone(status: string): TagTone {
  switch (status) {
    case 'done':
    case 'completed':
      return 'success'
    case 'doing':
    case 'active':
      return 'info'
    case 'paused':
      return 'warning'
    case 'abandoned':
      return 'danger'
    default:
      return 'neutral'
  }
}

function transitions(collection: G.GrowthCollection, row: Record): Transition[] {
  if (!('status' in row)) return []
  if (collection === 'todos') return row.status === 'todo' ? ['complete', 'miss'] : ['restore']
  if (collection === 'goals' || collection === 'tasks')
    return row.status === 'todo' || row.status === 'doing'
      ? [
        ...(collection === 'tasks' ? [row.status === 'todo' ? ('start' as const) : ('pause' as const)] : []),
        'complete',
        'abandon',
      ]
      : ['restore']
  if (collection === 'habits')
    return row.status === 'active'
      ? ['pause', 'complete', 'miss', 'abandon']
      : row.status === 'paused'
        ? ['activate', 'abandon']
        : row.status === 'abandoned'
          ? ['restore']
          : []
  return row.status === 'active' ? ['complete', 'abandon'] : ['activate']
}
function related(
  data: G.GrowthSnapshot,
  collection: G.GrowthCollection,
  row: Record,
): { collection: G.GrowthCollection; record: Record }[] {
  const result: { collection: G.GrowthCollection; record: Record }[] = []
  const add = (collection: G.GrowthCollection, record: Record | undefined) => {
    if (record) result.push({ collection, record })
  }
  if ('parentId' in row && row.parentId)
    add(
      collection,
      data[collection].find(item => item.id === row.parentId),
    )
  if ('goalId' in row && row.goalId)
    add(
      'goals',
      data.goals.find(item => item.id === row.goalId),
    )
  if ('goalIds' in row)
    for (const id of row.goalIds)
      add(
        'goals',
        data.goals.find(item => item.id === id),
      )
  if ('source' in row && row.source.kind !== 'none') {
    const source = row.source,
      sourceCollection =
        source.kind === 'goal'
          ? 'goals'
          : source.kind === 'task'
            ? 'tasks'
            : source.kind === 'habit'
              ? 'habits'
              : source.kind === 'repeat'
                ? 'repeats'
                : 'todos'
    add(
      sourceCollection,
      data[sourceCollection].find(item => item.id === source.id),
    )
  }
  for (const item of data.goals) if (collection === 'goals' && item.parentId === row.id) add('goals', item)
  for (const item of data.tasks)
    if ((collection === 'goals' && item.goalId === row.id) || (collection === 'tasks' && item.parentId === row.id))
      add('tasks', item)
  for (const item of data.habits) if (collection === 'goals' && item.goalIds.includes(row.id)) add('habits', item)
  for (const item of data.todos) if (item.source.kind !== 'none' && item.source.id === row.id) add('todos', item)
  for (const item of data.times) if (item.source.kind !== 'none' && item.source.id === row.id) add('times', item)
  return result
}

/**
 * Render all Growth collections with explicit lifecycle confirmation and preserved uncertain retries.
 * @param props - Native committed resource, declared UI store, localized copy and command owner.
 * @returns organizer pages, linked details and the reviewed mutation dialog.
 */
export function GrowthPage(props: Props) {
  const { t, actions } = props
  const target = props.useStore(state => state.target),
    editor = props.useStore(state => state.editor),
    busy = props.useStore(state => state.busy),
    request = props.useStore(state => state.request),
    error = props.useStore(state => state.error)
  const section = target.collection
  const isSettings = section === 'settings'
  const collection: G.GrowthCollection = isSettings ? 'todos' : section
  const [view, setView] = useState<'list' | 'board' | 'mindMap' | 'overview'>('list'),
    [todoView, setTodoView] = useState<'today' | 'calendar' | 'all'>('today'),
    [taskView, setTaskView] = useState<'today' | 'calendar' | 'all'>('today'),
    [taskFilters, setTaskFilters] = useState(emptyTaskFilters),
    [goalFilters, setGoalFilters] = useState(emptyGoalFilters),
    [todoFilters, setTodoFilters] = useState(emptyTodoFilters),
    [month, setMonth] = useState(new Date().toLocaleDateString('en-CA').slice(0, 7))
  const [date, setDate] = useState(new Date().toLocaleDateString('en-CA')),
    [query, setQuery] = useState(''),
    [status, setStatus] = useState(''),
    [selected, setSelected] = useState<string[]>([]),
    [batch, setBatch] = useState(false),
    [retry, setRetry] = useState(0)
  const [preparing, setPreparing] = useState(false),
    [review, setReview] = useState<{
      request: GrowthRequest
      plans: { id: W.WorkflowPlanId; revision: number }[]
    } | null>(null)
  const awaitingPending = props.useStore(state => state.awaitingPending)
  const taskHeading = useRef<HTMLHeadingElement>(null)
  const [calendarSelection, setCalendarSelection] = useState(0)
  useEffect(() => {
    if (calendarSelection) taskHeading.current?.focus()
  }, [calendarSelection])
  useEffect(() => {
    if (target.reveal && target.id) {
      setQuery('')
      setStatus('')
      setTodoView('all')
      setTaskView('all')
      setTaskFilters(emptyTaskFilters())
      setGoalFilters(emptyGoalFilters())
      setTodoFilters(emptyTodoFilters())
      setView('list')
    }
  }, [target.request, target.reveal, target.id])
  const resource = props.useResource<'true-north-growth'>(`dsh-resource://true-north-growth/snapshot?retry=${retry}`),
    data = resource.value
  const workflows = props.useResource<'true-north-workflow'>(
      `dsh-resource://true-north-workflow/snapshot?retry=${retry}`,
    ),
    workflowData = workflows.value
  useEffect(() => {
    if (
      !batch &&
      workflowData &&
      awaitingPending.length &&
      pendingTodoWorkspaces(workflowData, awaitingPending).length
    ) {
      if (props.workflow.openPending()) actions.pendingOpened()
      else actions.invalid('workflowUnavailable')
    }
  }, [workflowData, awaitingPending, batch, props.workflow, actions])
  const today = new Date().toLocaleDateString('en-CA'),
    needle = query.trim().toLocaleLowerCase()
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const taskRecords = (data?.tasks ?? []).filter(
    task =>
      (!status || task.status === status) &&
      (!needle || `${task.name} ${task.description}`.toLocaleLowerCase().includes(needle)) &&
      (taskView !== 'all' || matchesTaskFilters(task, taskFilters, timeZone)),
  )
  const todoRecords = (data?.todos ?? []).filter(
    row =>
      (!status || row.status === status) &&
      (!needle || `${row.name} ${row.description}`.toLocaleLowerCase().includes(needle)) &&
      (todoView !== 'all' || matchesTodoFilters(row, todoFilters)),
  )
  const goalRecords = filterGoals(data?.goals ?? [], goalFilters, query, timeZone)
  const records: Record[] =
    collection === 'tasks'
      ? taskRecords
      : collection === 'todos'
        ? todoRecords
        : collection === 'goals'
          ? goalRecords
          : (data?.[collection].filter(
            row =>
              (!status || ('status' in row && row.status === status)) &&
                (!needle ||
                  ('name' in row ? `${row.name} ${row.description}` : row.notes).toLocaleLowerCase().includes(needle)),
          ) ?? [])
  const visible = records
  const selectedRecord = data?.[collection].find(row => row.id === target.id)
  const selectedGoal = collection === 'goals' ? data?.goals.find(row => row.id === target.id) : undefined
  const selectedTask = collection === 'tasks' ? data?.tasks.find(row => row.id === target.id) : undefined
  const addTodoDay = (day: string) => {
    actions.edit({ ...editGrowth('todos'), planDate: day })
  }
  const addTaskDay = (day: string) => {
    actions.edit({ ...editGrowth('tasks'), startAt: `${day}T00:00`, endAt: `${day}T23:59` })
  }
  const open = (row?: Record, action: 'edit' | 'delete' | Transition = 'edit') => {
    if (collection === 'habits' && (action === 'complete' || action === 'miss')) {
      const cycle = row && data ? habitOccurrence(data, row.id) : { status: 'missing' as const }
      if (cycle.status === 'missing') {
        actions.invalid('habitCycleMissing')
        return
      }
      if (cycle.status !== 'todo') {
        actions.invalid(cycle.status === 'done' ? 'habitCycleDone' : 'habitCycleAbandoned')
        return
      }
      actions.edit({ ...editGrowth('todos', cycle.todo), action })
      return
    }
    if (!row && collection === 'todos' && todoView !== 'all') {
      addTodoDay(date)
      return
    }
    if (!row && collection === 'tasks' && taskView !== 'all') {
      addTaskDay(date)
      return
    }
    const next = { ...editGrowth(collection, row ?? null), action }
    if (
      collection === 'todos' &&
      todoView !== 'all' &&
      action === 'complete' &&
      row &&
      'planDate' in row &&
      new Date(`${row.planDate}T${row.planEndTime}`).getTime() < Date.now()
    ) {
      next.completionTime = 'planned'
      next.doneAt = `${row.planDate}T${row.planEndTime}`
    }
    actions.edit(next)
  }
  const addChild = (parent: G.GrowthGoal) => {
    actions.edit({
      ...editGrowth('goals'),
      parent: `goal/${parent.id}`,
      goalType: 'result',
      importance: String(parent.importance),
      difficulty: String(parent.difficulty),
    })
  }
  const canTimer = (row: Record) =>
    collection === 'tasks' ||
    (collection === 'todos' && 'planDate' in row && row.status === 'todo' && row.planStartTime !== row.planEndTime)
  const timer = (row: Record) => {
    if (collection === 'tasks' || collection === 'todos')
      actions.startTimer(
        { kind: collection === 'tasks' ? 'task' : 'todo', id: row.id },
        true,
        Date.now(),
        brandString<G.GrowthCommandId>(randomUUID()),
      )
  }
  const prepare = async (next: GrowthRequest): Promise<boolean> => {
    if (
      (next.command.kind === 'delete' && next.command.collection === 'todos') ||
      (next.command.kind === 'transition' && next.command.collection === 'todos' && next.command.action === 'restore')
    ) {
      setPreparing(true)
      try {
        const result = await props.workflow.preview({
          namespace: 'growth',
          kind: 'todo',
          id: brandString<W.WorkflowOwnerResourceId>(next.command.id),
        })
        if (!result.ok) {
          actions.invalid('workflowReadFailed')
          return false
        }
        if (result.value.needsConfirm) {
          setReview({ request: next, plans: result.value.plans.map(({ id, revision }) => ({ id, revision })) })
          return false
        }
      } catch (_error) {
        actions.invalid('workflowReadFailed')
        return false
      } finally {
        setPreparing(false)
      }
    }
    return props.dispatch(next, 'editor', Date.now())
  }
  const submit = async (command?: G.GrowthCommand): Promise<boolean> => {
    if (busy || preparing) return false
    try {
      if (!request && !command && !editor) return false
      if (request) return await props.dispatch(request, 'editor', Date.now())
      const candidate = command ?? (editor && editorCommand(editor))
      if (!candidate) return false
      const next: GrowthRequest = { command: candidate, id: randomUUID() as G.GrowthCommandId }
      if (!command && editor?.workflow) next.workflow = editor.workflow
      if (next.command.kind === 'delete' && next.command.collection === 'repeats') {
        if (!workflowData) {
          actions.invalid('workflowReadFailed')
          return false
        }
        const association = growthAssociation(workflowData, 'repeats', next.command.id)
        if (association?.enabled) next.workflow = { definitionId: null, expectedRevision: association.revision }
      }
      return await prepare(next)
    } catch (_error) {
      actions.invalid('invalidInput')
      return false
    }
  }
  const decide = (choice: 'rollback' | 'keep') => {
    if (!review) return
    const decision = { choice, plans: review.plans, completed: [] }
    const next = { ...review.request, decision }
    if (request) props.reviewPlans(decision)
    setReview(null)
    void props.dispatch(next, 'editor', Date.now())
  }
  const renderTimer = (row: Record) => canTimer(row) && (
    <Button
      size="sm"
      variant="outline"
      onClick={() => {
        timer(row)
      }}
    >
      {t('startTimer')}
    </Button>
  )
  const renderDecomposition = (row: Record) => (collection === 'goals' || collection === 'tasks') && 'name' in row && (
    <Button
      size="sm"
      variant="outline"
      onClick={() => {
        props.prepareDecomposition(collection === 'goals' ? 'goal' : 'task', row.id, row.name)
      }}
    >
      {t('askDecompose')}
    </Button>
  )
  const renderTransitions = (row: Record, cycle?: HabitOccurrence) => transitions(collection, row)
    .filter(action => !(
      collection === 'todos' &&
      'planDate' in row &&
      (row.source.kind === 'habit' || row.source.kind === 'repeat') &&
      action === 'restore'
    ))
    .map(action => (
      <Button
        size="sm"
        variant="outline"
        key={action}
        disabled={cycle !== undefined && cycle.status !== 'todo' && (action === 'complete' || action === 'miss')}
        onClick={() => {
          open(row, action)
        }}
      >
        {t(collection === 'habits' && action === 'miss' ? 'missHabitCycle' : action)}
      </Button>
    ))
  const renderDelete = (row: Record) => (
    <Button
      size="sm"
      variant="outline"
      tone="danger"
      onClick={() => {
        open(row, 'delete')
      }}
    >
      {t('planDate' in row && row.source.kind === 'repeat' && row.status === 'todo' ? 'deleteRepeatOccurrence' : 'remove')}
    </Button>
  )
  const renderRow = (row: Record) => {
    const cycle =
      collection === 'habits' && 'status' in row && row.status === 'active' && data
        ? habitOccurrence(data, row.id)
        : undefined
    return (
      <article className={css.row} key={row.id} data-selected={target.id === row.id || undefined}>
        {collection === 'todos' && todoView === 'all' && 'status' in row && row.status === 'todo' && (
          <Checkbox
            label={t('selectRecord', { name: row.name })}
            checked={selected.includes(row.id)}
            onChange={(checked) => {
              setSelected(checked ? [...selected, row.id] : selected.filter(id => id !== row.id))
            }}
          />
        )}
        <div className={css.rowText}>
          <button
            type="button"
            className={css.titleButton}
            onClick={() => {
              actions.selectRecord(collection, row.id)
            }}
          >
            {'name' in row ? row.name : row.notes || t('focusRecord')}
          </button>
          <div className={css.rowMeta}>
            {'status' in row && (
              <Tag tone={growthStatusTone(row.status)}>{t(row.status === 'todo' ? 'todoStatus' : row.status)}</Tag>
            )}
            {'planDate' in row && (
              <span>
                {row.planDate} · {row.planStartTime}
                {row.planEndTime !== row.planStartTime ? `–${row.planEndTime}` : ''}
              </span>
            )}
            {'importance' in row && row.importance !== null && (
              <span>
                {t('importance')} {row.importance}
              </span>
            )}
            {'durationSeconds' in row && (
              <span>
                {row.durationSeconds} {t('duration')}
              </span>
            )}
            {'schedule' in row && (
              <span>
                {t(row.schedule.rule.repeatMode)} · {row.schedule.currentDate}
              </span>
            )}
          </div>
          {cycle && (
            <p className={css.help} role="status">
              {t(
                cycle.status === 'missing'
                  ? 'habitCycleMissing'
                  : cycle.status === 'done'
                    ? 'habitCycleDone'
                    : cycle.status === 'abandoned'
                      ? 'habitCycleAbandoned'
                      : 'habitCycleOpen',
              )}
            </p>
          )}
          {'currentStreak' in row && (
            <p className={css.help}>
              {t('currentStreak')} {row.currentStreak} · {t('longestStreak')} {row.longestStreak} ·{' '}
              {t('completedCount')} {row.completedCount}
            </p>
          )}
        </div>
        <div className={css.actions}>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              open(row)
            }}
          >
            {t('edit')}
          </Button>
          {renderDecomposition(row)}
          {renderTimer(row)}
          {renderTransitions(row, cycle)}
          {(collection !== 'todos' || todoView === 'all') && renderDelete(row)}
        </div>
      </article>
    )
  }
  const batchRun = async () => {
    if (!data) return
    for (const id of selected) {
      const row = data.todos.find(row => row.id === id && row.status === 'todo')
      if (
        row &&
        !(await submit({
          kind: 'transition',
          collection: 'todos',
          id: row.id,
          expectedRevision: row.revision,
          action: 'complete',
        }))
      )
        return
      setSelected(values => values.filter(value => value !== id))
    }
    setSelected([])
    setBatch(false)
  }
  const wideView =
    !isSettings &&
    ((collection === 'goals' && (view === 'board' || view === 'mindMap')) ||
      (collection === 'tasks' && (taskView === 'calendar' || (taskView === 'all' && view === 'board'))) ||
      (collection === 'todos' && todoView === 'calendar'))
  const isDelete = !review && editor?.action === 'delete'
  const addLabel = t('addItem', { item: t(collection) })
  return (
    <section className={css.page} aria-label={t('title')}>
      <PanelHeader
        back={props.renderFactorySlot('trueNorth.plugins.back', { onBack: props.backToPlugins })}
        title={t('title')}
        actions={(
          <>
            <Button
              size="sm"
              variant="outline"
              className={css.headerAction}
              onClick={() => {
                actions.startTimer({ kind: 'none' }, false, Date.now(), brandString<G.GrowthCommandId>(randomUUID()))
              }}
            >
              {t('startTimer')}
            </Button>
            {!isSettings && (collection === 'tasks' || collection === 'todos' ? (
              <SplitButton
                label={addLabel}
                icon={<IconPlusOutlineRegular size={13} />}
                menuLabel={t('createOptions')}
                onClick={() => {
                  open()
                }}
                items={[
                  {
                    key: 'manual',
                    label: t('createManually'),
                    onSelect: () => {
                      open()
                    },
                  },
                  {
                    key: 'ai',
                    label: t('createWithAi'),
                    onSelect: () => {
                      props.prepareCreation(collection === 'tasks' ? 'task' : 'todo')
                    },
                  },
                ]}
              />
            ) : (
              <Button
                size="sm"
                variant="primary"
                className={css.headerAction}
                icon={<IconPlusOutlineRegular size={13} />}
                onClick={() => {
                  open()
                }}
              >
                {addLabel}
              </Button>
            ))}
          </>
        )}
        tabs={(
          <nav className={css.viewTabs} aria-label={t('views')}>
            {(['goals', 'tasks', 'todos', 'habits', 'repeats', 'times', 'settings'] as const).map(kind => (
              <button
                key={kind}
                type="button"
                className={css.viewTab}
                aria-pressed={section === kind}
                onClick={() => {
                  actions.openTarget(kind)
                  setSelected([])
                  setQuery('')
                  setStatus('')
                }}
              >
                {t(kind)}
              </button>
            ))}
          </nav>
        )}
      />
      <div className={css.pageScroll}>
        <div className={wideView ? `${css.pageContent} ${css.pageContentWide}` : css.pageContent}>
          {isSettings ? (
            <>
              {resource.status === 'failed' && (
                <div className={css.bannerNotice}>
                  <InlineNotice
                    tone="danger"
                    action={(
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setRetry(value => value + 1)
                        }}
                      >
                        {t('retry')}
                      </Button>
                    )}
                  >
                    {t('loadFailed')}
                  </InlineNotice>
                </div>
              )}
              {data ? (
                <GrowthSettings
                  data={data}
                  t={t}
                  busy={busy}
                  request={request}
                  error={error}
                  dispatch={props.dispatch}
                />
              ) : resource.status !== 'failed' ? (
                <ListSkeleton label={t('loading')} />
              ) : null}
            </>
          ) : (
            <>
              <div className={css.toolbar}>
                <div className={css.toolbarRow}>
                  <div className={css.toolbarControls}>
                    {!(collection === 'goals' && (view === 'mindMap' || view === 'overview')) && (
                      <div className={css.filterSearch}>
                        <Input
                          icon={<IconSearchOutlineRegular size={14} />}
                          aria-label={t('search')}
                          placeholder={t('search')}
                          value={query}
                          onChange={(event) => {
                            setQuery(event.target.value)
                          }}
                        />
                      </div>
                    )}
                    {collection !== 'times' && collection !== 'goals' && (
                      <div className={css.filterSelect}>
                        <DesignSelect
                          aria-label={t('status')}
                          value={status}
                          options={[
                            { value: '', label: t('all') },
                            ...(collection === 'habits'
                              ? ['active', 'paused', 'completed', 'abandoned']
                              : collection === 'repeats'
                                ? ['active', 'ended', 'abandoned']
                                : collection === 'todos'
                                  ? ['todo', 'done', 'abandoned']
                                  : ['todo', 'doing', 'done', 'abandoned']
                            ).map(item => ({
                              value: item,
                              label: t(item === 'todo' ? 'todoStatus' : (item as GrowthLocaleKey)),
                            })),
                          ]}
                          onChange={(next) => {
                            setStatus(next)
                          }}
                        />
                      </div>
                    )}
                    {collection === 'todos' && todoView === 'all' && selected.length > 0 && (
                      <Button
                        size="sm"
                        variant="outline"
                        className={css.filterReset}
                        onClick={() => {
                          setBatch(true)
                        }}
                      >
                        {t('batchComplete')} ({selected.length})
                      </Button>
                    )}
                  </div>
                  <div className={css.toolbarViews}>
                    {collection === 'tasks' && (
                      <nav className={css.viewGroup} aria-label={t('taskViews')}>
                        {(['today', 'calendar', 'all'] as const).map(mode => (
                          <Pill
                            key={mode}
                            active={taskView === mode}
                            aria-pressed={taskView === mode}
                            onClick={() => {
                              setTaskView(mode)
                            }}
                          >
                            {t(mode === 'today' ? 'taskToday' : mode === 'calendar' ? 'taskCalendar' : 'taskAll')}
                          </Pill>
                        ))}
                      </nav>
                    )}
                    {collection === 'todos' && (
                      <div className={css.viewGroup}>
                        {(['today', 'calendar', 'all'] as const).map(mode => (
                          <Pill
                            key={mode}
                            active={todoView === mode}
                            aria-pressed={todoView === mode}
                            onClick={() => {
                              setTodoView(mode)
                            }}
                          >
                            {t(mode)}
                          </Pill>
                        ))}
                      </div>
                    )}
                    {(collection === 'goals' || (collection === 'tasks' && taskView === 'all')) && (
                      <div className={css.viewGroup}>
                        {(['list', 'board', ...(collection === 'goals' ? (['mindMap', 'overview'] as const) : [])] as const).map(
                          mode => (
                            <Pill
                              active={view === mode}
                              aria-pressed={view === mode}
                              key={mode}
                              onClick={() => {
                                setView(mode)
                              }}
                            >
                              {t(mode)}
                            </Pill>
                          ),
                        )}
                      </div>
                    )}
                  </div>
                </div>
                {collection === 'tasks' && taskView === 'all' && (
                  <TaskFilters
                    filters={taskFilters}
                    goals={data?.goals ?? []}
                    change={setTaskFilters}
                    reset={() => {
                      setTaskFilters(emptyTaskFilters())
                      setQuery('')
                      setStatus('')
                    }}
                    t={t}
                  />
                )}
                {collection === 'goals' && (view === 'list' || view === 'board') && (
                  <CollectionFilters
                    kind="goals"
                    filters={goalFilters}
                    change={setGoalFilters}
                    reset={() => {
                      setGoalFilters(emptyGoalFilters())
                      setQuery('')
                    }}
                    t={t}
                  />
                )}
                {collection === 'todos' && todoView === 'all' && (
                  <CollectionFilters
                    kind="todos"
                    filters={todoFilters}
                    change={setTodoFilters}
                    reset={() => {
                      setTodoFilters(emptyTodoFilters())
                      setQuery('')
                      setStatus('')
                    }}
                    t={t}
                  />
                )}
              </div>
              {resource.status === 'failed' && (
                <div className={css.bannerNotice}>
                  <InlineNotice
                    tone="danger"
                    action={(
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setRetry(value => value + 1)
                        }}
                      >
                        {t('retry')}
                      </Button>
                    )}
                  >
                    {t('loadFailed')}
                  </InlineNotice>
                </div>
              )}
              {error && !editor && (
                <div className={css.bannerNotice}>
                  <InlineNotice
                    tone="danger"
                    action={request ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => {
                          void submit()
                        }}
                      >
                        {t('retry')}
                      </Button>
                    ) : undefined}
                  >
                    {t(error)}
                  </InlineNotice>
                </div>
              )}
              <div className={css.content}>
                {!data && resource.status !== 'failed' ? (
                  <ListSkeleton label={t('loading')} />
                ) : data && collection === 'tasks' && taskView !== 'all' ? (
                  taskView === 'today' ? (
                    <TaskAgenda
                      tasks={taskRecords}
                      day={date}
                      month={month}
                      today={today}
                      timeZone={timeZone}
                      select={(day) => {
                        setDate(day)
                        setMonth(day.slice(0, 7))
                      }}
                      changeMonth={setMonth}
                      open={(task) => {
                        actions.selectRecord('tasks', task.id)
                      }}
                      add={addTaskDay}
                      renderTask={renderRow}
                      t={t}
                    />
                  ) : (
                    <TaskCalendar
                      tasks={taskRecords}
                      day={date}
                      month={month}
                      today={today}
                      timeZone={timeZone}
                      select={(day) => {
                        setDate(day)
                        setMonth(day.slice(0, 7))
                      }}
                      changeMonth={setMonth}
                      open={(task) => {
                        actions.selectRecord('tasks', task.id)
                        setCalendarSelection(value => value + 1)
                      }}
                      add={addTaskDay}
                      t={t}
                    />
                  )
                ) : data && collection === 'todos' && todoView !== 'all' ? (
                  todoView === 'today' ? (
                    <TodoAgenda
                      todos={todoRecords}
                      day={date}
                      month={month}
                      today={today}
                      timeZone={timeZone}
                      select={(day) => {
                        setDate(day)
                        setMonth(day.slice(0, 7))
                      }}
                      changeMonth={setMonth}
                      open={(todo) => {
                        actions.selectRecord('todos', todo.id)
                      }}
                      add={addTodoDay}
                      renderTodo={renderRow}
                      t={t}
                    />
                  ) : (
                    <TodoCalendar
                      todos={todoRecords}
                      day={date}
                      month={month}
                      today={today}
                      timeZone={timeZone}
                      select={(day) => {
                        setDate(day)
                        setMonth(day.slice(0, 7))
                      }}
                      changeMonth={setMonth}
                      open={(todo) => {
                        actions.selectRecord('todos', todo.id)
                      }}
                      add={addTodoDay}
                      t={t}
                    />
                  )
                ) : data && collection === 'goals' && view === 'mindMap' ? (
                  data.goals.length ? (
                    <MindMap
                      goals={data.goals}
                      selectedId={target.id}
                      t={t}
                      onSelect={(id) => {
                        actions.selectRecord('goals', id)
                      }}
                      onEdit={(row) => {
                        open(row)
                      }}
                      onAdd={addChild}
                      onAddSibling={(goal) => {
                        actions.edit({
                          ...editGrowth('goals'),
                          parent: goal.parentId ? `goal/${goal.parentId}` : '',
                          goalType: goal.type,
                          importance: String(goal.importance),
                          difficulty: String(goal.difficulty),
                        })
                      }}
                      onCopy={(goal) => {
                        actions.edit({
                          ...editGrowth('goals', goal),
                          record: null,
                          name: t('copiedGoalName', { name: goal.name }),
                          startAt: '',
                          endAt: '',
                        })
                      }}
                      onDelete={(row) => {
                        open(row, 'delete')
                      }}
                    />
                  ) : (
                    <EmptyState icon={<IconGoalOutlineRegular size={22} />} title={t('empty')} />
                  )
                ) : data && collection === 'goals' && view === 'overview' ? (
                  <GoalOverview
                    data={data}
                    goal={selectedGoal}
                    timeZone={timeZone}
                    select={(id) => {
                      actions.selectRecord('goals', id)
                    }}
                    edit={(goal) => {
                      open(goal)
                    }}
                    decompose={(goal) => {
                      props.prepareDecomposition('goal', goal.id, goal.name)
                    }}
                    addTask={(goal) => {
                      actions.edit({
                        ...editGrowth('tasks'),
                        parent: `goal/${goal.id}`,
                        startAt: localInput(goal.startAt),
                        endAt: localInput(goal.endAt),
                        importance: String(goal.importance),
                        difficulty: String(goal.difficulty),
                      })
                    }}
                    addChild={addChild}
                    t={t}
                  />
                ) : data && (collection === 'goals' || collection === 'tasks') && view === 'board' ? (
                  <div className={css.board}>
                    {(['todo', 'doing', 'done', 'abandoned'] as const).map((columnStatus) => {
                      const items = records.filter(row => 'status' in row && row.status === columnStatus)
                      return (
                        <section className={css.column} key={columnStatus}>
                          <div className={css.columnHeader}>
                            <span className={css.columnDot} data-status={columnStatus} aria-hidden="true" />
                            <h2>{t(columnStatus === 'todo' ? 'todoStatus' : columnStatus)}</h2>
                            <span className={css.columnCount}>{items.length}</span>
                          </div>
                          {items.length > 0 ? items.map(renderRow) : <p className={css.columnEmpty}>{t('boardEmpty')}</p>}
                        </section>
                      )
                    })}
                  </div>
                ) : visible.length ? (
                  collection === 'goals' ? (
                    <GoalTree goals={goalRecords} renderGoal={renderRow} t={t} />
                  ) : (
                    <div className={css.rows}>{visible.map(renderRow)}</div>
                  )
                ) : (
                  <EmptyState icon={<IconGoalOutlineRegular size={22} />} title={t('empty')} />
                )}
                {data && selectedRecord && (
                  <section className={selectedTask ? `${css.detail} ${css.taskDetail}` : css.detail} aria-label={t('source')}>
                    {selectedTask && (
                      <TaskTree
                        tasks={data.tasks}
                        selected={selectedTask}
                        select={(id) => {
                          actions.selectRecord('tasks', id)
                        }}
                        t={t}
                      />
                    )}
                    <div className={css.detailBody}>
                      {!(collection === 'goals' && view === 'overview') && (
                        <>
                          <h2 ref={selectedTask ? taskHeading : undefined} tabIndex={selectedTask ? -1 : undefined}>
                            {'name' in selectedRecord ? selectedRecord.name : t('focusRecord')}
                          </h2>
                          <p className={css.help}>
                            {'description' in selectedRecord ? selectedRecord.description : selectedRecord.notes}
                          </p>
                          <RecordFacts record={selectedRecord} timeZone={timeZone} t={t} />
                          <div className={css.actions}>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                open(selectedRecord)
                              }}
                            >
                              {t('edit')}
                            </Button>
                            {collection === 'goals' && 'type' in selectedRecord && (
                              <>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    addChild(selectedRecord)
                                  }}
                                >
                                  {t('addChild')}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    actions.edit({
                                      ...editGrowth('tasks'),
                                      parent: `goal/${selectedRecord.id}`,
                                      startAt: localInput(selectedRecord.startAt),
                                      endAt: localInput(selectedRecord.endAt),
                                      importance: String(selectedRecord.importance),
                                      difficulty: String(selectedRecord.difficulty),
                                    })
                                  }}
                                >
                                  {t('addItem', { item: t('task') })}
                                </Button>
                              </>
                            )}
                            {collection === 'tasks' && 'goalId' in selectedRecord && (
                              <>
                                {renderDecomposition(selectedRecord)}
                                {renderTransitions(selectedRecord)}
                                {renderTimer(selectedRecord)}
                                {renderDelete(selectedRecord)}
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    actions.edit({
                                      ...editGrowth('todos'),
                                      source: `task/${selectedRecord.id}`,
                                      importance: String(selectedRecord.importance),
                                    })
                                  }}
                                >
                                  {t('addItem', { item: t('todo') })}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    actions.edit({
                                      ...editGrowth('tasks'),
                                      parent: `task/${selectedRecord.id}`,
                                      startAt: localInput(selectedRecord.startAt),
                                      endAt: localInput(selectedRecord.endAt),
                                      importance: String(selectedRecord.importance),
                                      difficulty: String(selectedRecord.difficulty),
                                    })
                                  }}
                                >
                                  {t('addChildTask')}
                                </Button>
                              </>
                            )}
                          </div>
                        </>
                      )}
                      <div className={css.links}>
                        {related(data, collection, selectedRecord)
                          .filter(link => !selectedTask || link.collection !== 'tasks')
                          .map(({ collection, record }) => (
                            <button
                              key={`${collection}/${record.id}`}
                              type="button"
                              onClick={() => {
                                actions.openTarget(collection, record.id)
                              }}
                            >
                              {t(collection)} · {'name' in record ? record.name : record.notes || t('focusRecord')}
                            </button>
                          ))}
                      </div>
                      {(collection === 'todos' || collection === 'repeats') && (
                        <WorkflowAssociationSummary
                          label={props.workflow.label}
                          data={workflowData}
                          association={workflowData ? growthAssociation(workflowData, collection, selectedRecord.id) : undefined}
                          t={t}
                          open={(id) => {
                            void props.workflow.openAssociation(id).then(
                              (opened) => {
                                if (!opened) actions.invalid('workflowUnavailable')
                              },
                              () => {
                                actions.invalid('workflowReadFailed')
                              },
                            )
                          }}
                        />
                      )}
                      {workflowData &&
                    collection === 'todos' &&
                    pendingTodoWorkspaces(workflowData, [selectedRecord.id]).length > 0 && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            if (!props.workflow.openPending()) actions.invalid('workflowUnavailable')
                          }}
                        >
                          {t('workflowPending')}
                        </Button>
                      )}
                    </div>
                  </section>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      <Modal
        open={editor !== null}
        {...(isDelete ? { tone: 'warning' as const } : {})}
        title={
          review
            ? t('workflowPlansTitle')
            : editor?.action === 'edit'
              ? t(editor.record ? 'edit' : 'add')
              : t('confirmAction')
        }
        closeLabel={t('close')}
        onClose={() => {
          if (!preparing) {
            setReview(null)
            actions.edit(null)
          }
        }}
      >
        {review ? (
          <div className={css.form}>
            <p>{t('workflowPlansHelp')}</p>
            <p>{review.plans.length}</p>
            <div className={css.formActions}>
              <Button
                variant="outline"
                onClick={() => {
                  setReview(null)
                }}
              >
                {t('cancel')}
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  decide('keep')
                }}
              >
                {t('workflowKeep')}
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  decide('rollback')
                }}
              >
                {t('workflowRollback')}
              </Button>
            </div>
          </div>
        ) : (
          editor &&
          data && (
            <form
              className={css.form}
              onSubmit={(event) => {
                event.preventDefault()
                void submit()
              }}
            >
              {editor.action === 'edit' ? (
                <GrowthForm
                  editor={editor}
                  data={data}
                  workflowData={workflowData}
                  workflowFailure={workflows.failure !== undefined}
                  workflowLabel={props.workflow.label}
                  disabled={busy || preparing || request !== null}
                  onChange={actions.change}
                  t={t}
                />
              ) : (
                <p>
                  {editor.name} ·{' '}
                  {t(
                    editor.action === 'delete'
                      ? editor.collection === 'repeats'
                        ? 'workflowRepeatDelete'
                        : editor.record && 'planDate' in editor.record &&
                            editor.record.source.kind === 'repeat' && editor.record.status === 'todo'
                          ? 'deleteRepeatOccurrenceDescription'
                          : 'deleteDescription'
                      : editor.action,
                  )}
                </p>
              )}
              {editor.completionTime !== 'default' && editor.collection === 'todos' && editor.action === 'complete' && (
                <CompletionTime
                  editor={editor}
                  disabled={busy || preparing || request !== null}
                  change={actions.change}
                  t={t}
                />
              )}
              {request?.domainReceipt && (
                <InlineNotice tone="success" role="status">
                  {t('workflowDomainSaved')}
                </InlineNotice>
              )}
              {request?.association?.result &&
                request.association.result.status !== 'updated' &&
                workflowData &&
                !busy && (
                <AssociationRecovery
                  key={request.association.id}
                  association={request.association}
                  command={request.command}
                  data={workflowData}
                  label={props.workflow.label}
                  review={props.reviewAssociation}
                  t={t}
                />
              )}
              {request?.decision?.failure && request.decision.failure !== 'unknown' && !busy && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void prepare(request)
                  }}
                >
                  {t('workflowPlansTitle')}
                </Button>
              )}
              {error && (
                <InlineNotice
                  tone="danger"
                  action={error === 'conflict' && editor.record ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const current = data[editor.collection].find(row => row.id === editor.record?.id)
                        if (current) actions.change({ ...editor, record: current })
                      }}
                    >
                      {t('reviewLatest')}
                    </Button>
                  ) : undefined}
                >
                  {t(error)}
                </InlineNotice>
              )}
              <div className={css.formActions}>
                <Button
                  variant="outline"
                  disabled={busy || preparing || request !== null}
                  onClick={() => {
                    actions.edit(null)
                  }}
                >
                  {t('cancel')}
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  {...(isDelete ? { tone: 'danger' as const } : {})}
                  disabled={busy || preparing}
                >
                  {t(request ? 'retry' : editor.action === 'edit' ? 'save' : 'confirmAction')}
                </Button>
              </div>
            </form>
          )
        )}
      </Modal>
      <Modal
        open={batch}
        title={t('batchComplete')}
        closeLabel={t('close')}
        onClose={() => {
          if (!busy && !request) setBatch(false)
        }}
      >
        <div className={css.form}>
          <p>{t('selectedCount', { count: selected.length })}</p>
          {error && <InlineNotice tone="danger">{t(error)}</InlineNotice>}
          <div className={css.formActions}>
            <Button
              variant="outline"
              disabled={busy || request !== null}
              onClick={() => {
                setBatch(false)
              }}
            >
              {t('cancel')}
            </Button>
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => {
                void batchRun()
              }}
            >
              {t(request ? 'retry' : 'confirmAction')}
            </Button>
          </div>
        </div>
      </Modal>
    </section>
  )
}
