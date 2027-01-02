/** Native organizer views derive lists, boards and progress directly from committed domain records. */
import { weeklyProgress } from '@deepseek-ai/dsh-true-north-growth/recurrence'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AccentSurface,
  Button,
  Checkbox,
  DesignSelect,
  EmptyState,
  IconAlarmClockOutlineRegular,
  IconGoalOutlineRegular,
  IconPlusOutlineRegular,
  IconSearchOutlineRegular,
  InlineNotice,
  Input,
  ListSkeleton,
  PanelHeader,
  Pill,
  SplitButton,
  Tag,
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
import { MindMap } from './MindMap.tsx'
import { GrowthSettings } from './GrowthSettings.tsx'
import { growthAssociation, pendingTodoWorkspaces } from './workflow.ts'
import type { GrowthRequest } from './store.ts'
import type { GrowthLocaleKey } from './locales.ts'
import { TaskCalendar } from './TaskCalendar.tsx'
import { taskWork } from './task-work.ts'
import { TaskAgenda } from './TaskAgenda.tsx'
import { TodoAgenda, TodoCalendar } from './TodoCalendar.tsx'
import { CollectionFilters } from './CollectionFilters.tsx'
import { emptyGoalFilters, emptyTodoFilters, filterGoals, matchesTodoFilters } from './collection-filters.ts'
import { GoalOverview } from './GoalOverview.tsx'
import { GoalTree } from './GoalTree.tsx'
import { TaskFilters } from './TaskFilters.tsx'
import { emptyTaskFilters, matchesTaskFilters } from './task-agenda.ts'
import { habitOccurrence, type HabitOccurrence } from './habit-occurrence.ts'
import { GrowthDetailPanel } from './GrowthDetailPanel.tsx'
import { GrowthModals, type GrowthWorkflowReview } from './GrowthModals.tsx'
import {
  growthStatusTone,
  transitions,
  type GrowthRecord as Record,
  type GrowthTransition as Transition,
} from './page-helpers.ts'
import css from './Growth.module.css'

type Store = PropsStore<ReturnType<typeof createGrowthUiStore>>
type Locale = PropsLocale<'trueNorthGrowth'>
type Props = PropsRuntime<'main'> & PropsRenderFactories & Store & Locale & InjectFace<GrowthPageActions>

/**
 * Use the existing goal glyph for native Growth navigation.
 * @param props - Sidebar-owned glyph dimensions.
 * @returns decorative native icon.
 */
export function GrowthIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconGoalOutlineRegular size={size} />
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
    focus = props.useStore(state => state.timer),
    error = props.useStore(state => state.error)
  const section = target.collection
  const activeTab = section === 'repeats' ? 'todos' : section
  const isSettings = section === 'settings'
  const collection: G.GrowthCollection = isSettings ? 'todos' : section
  const [view, setView] = useState<'list' | 'board' | 'mindMap' | 'overview'>('list'),
    [todoView, setTodoView] = useState<'today' | 'calendar' | 'all'>('today'),
    [taskView, setTaskView] = useState<'byGoal' | 'today' | 'calendar' | 'all'>('byGoal'),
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
    [review, setReview] = useState<GrowthWorkflowReview | null>(null)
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
      const digest = target.id === 'digest-todo' || target.id === 'digest-task' || target.id === 'digest-habit'
      setTodoView(target.id === 'digest-todo' ? 'today' : 'all')
      setTaskView(target.id === 'digest-task' ? 'today' : 'all')
      if (digest) {
        const current = new Date().toLocaleDateString('en-CA')
        setDate(current)
        setMonth(current.slice(0, 7))
      }
      setTaskFilters(emptyTaskFilters())
      setGoalFilters(emptyGoalFilters())
      setTodoFilters(emptyTodoFilters())
      setView('list')
    }
  }, [target.request, target.reveal, target.id])
  const navigate = (next: typeof section) => {
    actions.openTarget(next)
    setSelected([])
    setQuery('')
    setStatus('')
  }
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
  const [today, setToday] = useState(() => new Date().toLocaleDateString('en-CA'))
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const refresh = () => {
      clearTimeout(timer)
      const now = new Date()
      const next = now.toLocaleDateString('en-CA')
      if (next !== today) {
        if (date === today) {
          setDate(next)
          setMonth(next.slice(0, 7))
        }
        setToday(next)
      }
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      timer = setTimeout(refresh, midnight.getTime() - now.getTime())
    }
    refresh()
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [date, today])
  const needle = query.trim().toLocaleLowerCase()
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const businessZone = data?.timeZone ?? timeZone
  const businessDay = new Date().toLocaleDateString('sv-SE', { timeZone: businessZone })
  const taskRecords = useMemo(() => (data?.tasks ?? []).filter(
    task =>
      (status ? task.status === status : taskView !== 'byGoal' || task.status === 'doing' || task.status === 'todo') &&
      (!needle || `${task.name} ${task.description}`.toLocaleLowerCase().includes(needle)) &&
      (taskView !== 'all' || matchesTaskFilters(task, taskFilters, timeZone)),
  ), [data, status, needle, taskView, taskFilters, timeZone])
  const work = useMemo(() => data && collection === 'tasks' && taskView === 'byGoal'
    ? taskWork(data, taskRecords) : undefined, [data, collection, taskView, taskRecords])
  const duration = (seconds: number) => t('focusLength', {
    hours: Math.floor(seconds / 3600), minutes: Math.floor(seconds / 60) % 60,
  })
  const backlog = collection === 'todos' && target.id?.startsWith('overdue-') ? target.id : null
  const todoRecords = (data?.todos ?? []).filter(
    row =>
      (!backlog || (row.source.kind !== 'none' && row.status === 'todo' && row.planDate < today &&
        backlog === `overdue-${row.source.kind}-${row.source.id}`)) &&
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
  const isOverdue = (todo: G.GrowthTodo) =>
    new Date(`${todo.planDate}T${todo.planEndTime}`).getTime() < Date.now()
  const open = (row?: Record, action: 'edit' | 'delete' | Transition = 'edit') => {
    if (row && 'currentStreak' in row && row.schedule.rule.repeatMode === 'weeklyGoal' && action === 'complete') {
      actions.edit({ ...editGrowth('habits', row), action, completionTime: 'now', doneAt: new Date().toISOString() })
      return
    }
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
    if (!row && collection === 'tasks' && (taskView === 'today' || taskView === 'calendar')) {
      addTaskDay(date)
      return
    }
    const next = { ...editGrowth(collection, row ?? null), action }
    if (
      collection === 'todos' &&
      action === 'complete' &&
      row &&
      'planDate' in row &&
      (isOverdue(row) || row.status !== 'todo')
    ) {
      next.completionTime = row.doneAt ? 'custom' : 'planned'
      next.doneAt = row.doneAt ? new Date(Date.parse(row.doneAt) - new Date(row.doneAt).getTimezoneOffset() * 60000).toISOString().slice(0, 19) : `${row.planDate}T${row.planEndTime}`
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
  const timer = (row: Record, run = false) => {
    if (collection === 'tasks' || collection === 'todos')
      actions.startTimer(
        { kind: collection === 'tasks' ? 'task' : 'todo', id: row.id },
        true,
        Date.now(),
        brandString<G.GrowthCommandId>(randomUUID()),
        run,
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
      const applied = await prepare(next)
      if (applied && candidate.kind === 'transition' && candidate.collection === 'tasks' &&
          focus?.source.kind === 'task' && focus.source.id === candidate.id &&
          (candidate.action === 'pause' || candidate.action === 'complete' || candidate.action === 'abandon'))
        actions.pauseTimer(Date.now())
      return applied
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
      variant="soft"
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
    .filter(action => !(collection === 'todos' && todoView === 'today' && 'status' in row && row.status === 'todo' && action === 'complete'))
    .filter(action => !(action === 'miss' && 'currentStreak' in row && row.schedule.rule.repeatMode === 'weeklyGoal'))
    .filter(action => !(work && action === 'start'))
    .map(action => (
      <Button
        size="sm"
        variant={action === 'start' && collection !== 'tasks' ? 'soft' : 'outline'}
        key={action}
        disabled={cycle !== undefined && cycle.status !== 'todo' && (action === 'complete' || action === 'miss')}
        onClick={() => {
          open(row, action)
        }}
      >
        {t('currentStreak' in row && row.schedule.rule.repeatMode === 'weeklyGoal' && action === 'complete' ? 'checkIn' : collection === 'todos' && action === 'complete' && 'status' in row && row.status === 'done' ? 'editDoneAt' : collection === 'habits' && action === 'miss' ? 'missHabitCycle' : action)}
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
  const executeTask = async (task: G.GrowthTask) => {
    if (request || busy || preparing) return
    if (focus && (focus.request || focus.busy || ((focus.elapsedMs || focus.resumedAt !== null || focus.notes) &&
        (focus.source.kind !== 'task' || focus.source.id !== task.id)))) {
      actions.invalid('focusOccupied')
      return
    }
    if (task.status === 'todo' && !(await submit({
      kind: 'transition', collection: 'tasks', id: task.id, expectedRevision: task.revision, action: 'start',
    }))) return
    timer(task, true)
  }
  const renderRow = (row: Record) => {
    const listedTask = 'estimateSeconds' in row ? row : undefined
    const task = work ? listedTask : undefined
    const todo = collection === 'todos' && todoView === 'today' && 'planDate' in row ? row : undefined
    const taskRule = task?.reminder ?? data?.reminderSettings.settings.task
    const todoRule = todo?.reminder ?? data?.reminderSettings.settings.todo
    const notify = task && taskRule
      ? (task.startAt && taskRule.currentTimes.length) || (task.endAt && (taskRule.overdueTimes.length || taskRule.beforeEndMinutes))
      : todo && todoRule && (todoRule.todayTimes.length || todoRule.overdueTimes.length || todoRule.beforeEndMinutes)
    const active = task?.status === 'todo' || task?.status === 'doing'
    const running = listedTask && focus?.source.kind === 'task' && focus.source.id === listedTask.id && focus.resumedAt !== null
    const pastDeadline = listedTask?.endAt && (listedTask.status === 'todo' || listedTask.status === 'doing') &&
      Date.parse(listedTask.endAt) < Date.now()
    const quick = todo?.status === 'todo'
    const week = 'currentStreak' in row && data ? weeklyProgress(row, data.todos, businessDay, businessZone) : null
    const cycle =
      !week && collection === 'habits' && 'status' in row && row.status === 'active' && data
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
        {quick && (
          <Checkbox className={css.quickDone} label={t('quickDone', { name: todo.name })} checked={false} disabled={busy || preparing || !!request}
            onChange={() => {
              if (isOverdue(todo)) open(todo, 'complete')
              else void submit({ kind: 'transition', collection: 'todos', id: todo.id, expectedRevision: todo.revision, action: 'complete' })
            }} />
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
            {task && (
              <>
                <span data-running={running || undefined}>{t('focusSpent', { time: duration(work?.seconds.get(task.id) ?? 0) })}</span>
                {task.estimateSeconds !== null && <span>{t('focusEstimate', { time: duration(task.estimateSeconds) })}</span>}
                {task.endAt && <span>{t('deadlineLabel', { date: localInput(task.endAt).slice(0, 10) })}</span>}
              </>
            )}
            {pastDeadline && taskView !== 'today' && <span className={css.overdue}>{t('overdue')}</span>}
            {running && !task && <span data-running>{t('timerRunning')}</span>}
            {!!notify && (active || quick) && <span className={css.reminderMark} role="img" aria-label={t('reminderOn')} title={t('reminderOn')}>
              <IconAlarmClockOutlineRegular size={14} />
              {todo && t('reminderOn')}
            </span>}
            {'status' in row && !quick && (
              <Tag tone={growthStatusTone(row.status)}>{t(row.status === 'todo' ? 'todoStatus' : row.status)}</Tag>
            )}
            {'planDate' in row && (
              <span>
                {row.planDate} · {row.planStartTime}
                {row.planEndTime !== row.planStartTime ? `–${row.planEndTime}` : ''}
              </span>
            )}
            {!task && !todo && 'importance' in row && row.importance !== null && (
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
                {t(row.schedule.rule.repeatMode)} · {week ? week.start + ' – ' + week.end + ' · ' + Math.min(week.count, week.target) + '/' + week.target : row.schedule.currentDate}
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
              {t(week ? 'currentWeeks' : 'currentStreak')} {week?.currentStreak ?? row.currentStreak} · {t(week ? 'longestWeeks' : 'longestStreak')} {row.longestStreak} ·{' '}
              {t('completedCount')} {row.completedCount}{week && <> · {t('thisWeek')} {week.count}</>}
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
          {active ? (
            <Button size="sm" variant="soft" disabled={busy || preparing || !!request || running} onClick={() => { void executeTask(task) }}>
              {t(running ? 'timerRunning' : task.status === 'doing' || work?.seconds.get(task.id) ? 'resumeTask' : 'beginTask')}
            </Button>
          ) : !task && renderTimer(row)}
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
  const creation = { goals: 'goal', tasks: 'task', todos: 'todo', habits: 'habit', times: null, repeats: 'repeat' } as const
  const creationKind = creation[collection]
  const addLabel = t('addItem', { item: t(collection) })
  return (
    <AccentSurface className={css.page} accent="pine" aria-label={t('title')}>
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
            {!isSettings && (creationKind ? (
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
                      props.prepareCreation(creationKind)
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
            {(['goals', 'tasks', 'todos', 'habits', 'times', 'settings'] as const).map(kind => (
              <button
                key={kind}
                type="button"
                className={css.viewTab}
                aria-pressed={activeTab === kind}
                onClick={() => {
                  navigate(kind)
                }}
              >
                {t(kind)}
              </button>
            ))}
          </nav>
        )}
      />
      <div className={css.pageScroll}>
        <div className={css.pageContent}>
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
                        {(['byGoal', 'today', 'calendar', 'all'] as const).map(mode => (
                          <Pill
                            key={mode}
                            active={taskView === mode}
                            aria-pressed={taskView === mode}
                            onClick={() => {
                              setTaskView(mode)
                            }}
                          >
                            {t(mode === 'byGoal' ? 'byGoal' : mode === 'today' ? 'taskToday' : mode === 'calendar' ? 'taskCalendar' : 'taskAll')}
                          </Pill>
                        ))}
                      </nav>
                    )}
                    {activeTab === 'todos' && (
                      <nav className={css.viewGroup} aria-label={t('todoViews')}>
                        {(['today', 'calendar', 'all', 'manageRepeats'] as const).map((mode) => {
                          const active = (section === 'repeats' ? 'manageRepeats' : todoView) === mode
                          return (
                            <Pill
                              key={mode}
                              active={active}
                              aria-pressed={active}
                              onClick={() => {
                                if (mode === 'today') {
                                  setDate(today)
                                  setMonth(today.slice(0, 7))
                                }
                                if (active) return
                                if (mode === 'manageRepeats') navigate('repeats')
                                else {
                                  if (section === 'repeats') navigate('todos')
                                  if (backlog) actions.openTarget('todos')
                                  setTodoView(mode)
                                }
                              }}
                            >
                              {t(mode === 'today' ? 'scheduleView' : mode)}
                            </Pill>
                          )
                        })}
                      </nav>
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
              <div className={css.layout} data-wide={wideView || undefined}>
                <div className={css.content}>
                  {!data && resource.status !== 'failed' ? (
                    <ListSkeleton label={t('loading')} />
                  ) : work ? (
                    work.sections.length ? work.sections.map(group => (
                      <section key={group.goal?.id ?? 'missing'} className={css.goalWork}>
                        <header className={css.workHeading}>
                          <h2>{group.goal?.name ?? t('goal')}</h2>
                          <span className={css.taskProgress}>{t('taskProgress', { done: group.done, total: group.total })}</span>
                          <span>{t('focusSpent', { time: duration(group.seconds) })}</span>
                        </header>
                        {group.tasks.map(renderRow)}
                      </section>
                    )) : <EmptyState title={t('empty')} />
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
                        data={data}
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
                        weekly={date === today && (!status || status === 'todo') && !backlog ? data.habits.flatMap((habit) => {
                          const week = weeklyProgress(habit, data.todos, businessDay, businessZone)
                          if (!week?.pending || (needle && !habit.name.toLocaleLowerCase().includes(needle))) return []
                          return [<article key={habit.id} className={css.row}>
                            <div>{habit.name}<p className={css.help}>{week.start} – {week.end} · {week.count}/{week.target}</p></div>
                            <Button size="sm" variant="outline" onClick={() => { open(habit, 'complete') }}>{t('checkIn')}</Button>
                          </article>]
                        }) : []}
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
                </div>
                {data && selectedRecord && (
                  <div className={css.inspector}>
                    <Button size="sm" variant="outline" onClick={() =>{  actions.openTarget(collection) }}>{t('close')}</Button>
                    <GrowthDetailPanel
                      data={data}
                      collection={collection}
                      view={view}
                      selectedRecord={selectedRecord}
                      selectedTask={selectedTask}
                      timeZone={timeZone}
                      workflowData={workflowData}
                      workflow={props.workflow}
                      taskHeading={taskHeading}
                      actions={actions}
                      open={open}
                      addChild={addChild}
                      renderDecomposition={renderDecomposition}
                      renderTransitions={renderTransitions}
                      renderTimer={renderTimer}
                      renderDelete={renderDelete}
                      t={t}
                    />
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      <GrowthModals
        editor={editor}
        isDelete={isDelete}
        data={data}
        workflowData={workflowData}
        workflowFailure={workflows.failure !== undefined}
        workflowLabel={props.workflow.label}
        reviewAssociation={props.reviewAssociation}
        review={review}
        setReview={setReview}
        preparing={preparing}
        busy={busy}
        request={request}
        error={error}
        batch={batch}
        setBatch={setBatch}
        selectedCount={selected.length}
        actions={actions}
        decide={decide}
        prepare={prepare}
        submit={submit}
        batchRun={batchRun}
        t={t}
      />
    </AccentSurface>
  )
}
