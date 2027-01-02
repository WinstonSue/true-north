/** Mobile Growth tab: Todos (with overdue completion date), Tasks, Goals, Habits, Agenda, and Focus Timer. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { weeklyProgress } from '@deepseek-ai/dsh-true-north-growth/recurrence'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {
  GrowthCommand,
  GrowthCommandId,
  GrowthHabit,
  GrowthTodo,
  GrowthTask,
  GrowthGoal,
  GrowthId,
  GrowthSnapshot,
} from '@deepseek-ai/dsh-true-north-growth/types'
import {
  en as growthEn,
  zh as growthZh,
  todoAgendaGroups,
  taskAgendaGroups,
  taskLocalDay,
  taskOnDay,
  taskWork,
  habitOccurrence,
  growthDayBound,
} from '@deepseek-ai/dsh-true-north-client-core/growth'
import {
  useDomainTranslator,
  useMobileApp,
  useMobileResource,
  useMobileRuntime,
} from '../../runtime/app-controller.tsx'
import { useMobileNavigation, type GrowthSubTab } from '../../router/navigation.tsx'
import {
  Badge,
  BottomSheet,
  Button,
  EmptyState,
  ErrorBanner,
  SegmentedControl,
  SkeletonList,
  TopBar,
} from '../../ui/Components.tsx'
import { IconCheck, IconClock, IconPlus } from '../../ui/Icons.tsx'

import { Calendar } from './Calendar.tsx'

function newGrowthCommandId(): GrowthCommandId {
  return brandString<GrowthCommandId>(`mob-growth-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`)
}

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60)
  const secs = seconds % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export function GrowthTab({
  initialSubTab,
  focusId,
  autoCreate,
  autoFocus,
}: {
  readonly focusId?: string | undefined
  readonly initialSubTab?: GrowthSubTab | undefined
  readonly autoCreate?: 'todo' | undefined
  readonly autoFocus?: boolean | undefined
} = {}) {
  const { t, pushToast } = useMobileApp()
  const tg = useDomainTranslator(growthEn, growthZh)
  const runtime = useMobileRuntime()
  const { growthTab, setGrowthTab, pop } = useMobileNavigation()

  useEffect(() => {
    setGrowthTab(initialSubTab === 'agenda' ? 'todos' : (initialSubTab ?? 'todos'), focusId)
  }, [initialSubTab, setGrowthTab, focusId])

  const snap = useMobileResource('true-north-growth', 'dsh-resource://true-north-growth/snapshot')
  const timeZone = snap.value?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const [today, setToday] = useState(() => new Date().toLocaleDateString('sv-SE', { timeZone }))
  const [agendaDate, setAgendaDate] = useState(today)
  useEffect(() => {
    const refresh = () => {
      const current = new Date().toLocaleDateString('sv-SE', { timeZone })
      setAgendaDate(prev => (prev === today ? current : prev))
      setToday(current)
    }
    refresh()
    const timer = setInterval(refresh, 30000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [timeZone, today])

  const [showCompleted, setShowCompleted] = useState(false)
  const [board, setBoard] = useState(false)
  const [goalView, setGoalView] = useState<'list' | 'board' | 'mindMap' | 'overview'>('list')
  const [collapsed, setCollapsed] = useState<Set<GrowthId>>(new Set())
  const [repeatMode, setRepeatMode] = useState<'daily' | 'weekdays' | 'weekend' | 'weekly' | 'weeklyGoal'>('daily')
  const [weeklyDays, setWeeklyDays] = useState(2)
  const [weeklyEdit, setWeeklyEdit] = useState<GrowthHabit | null>(null)
  const [checkHabit, setCheckHabit] = useState<GrowthHabit | null>(null)
  const [checkDate, setCheckDate] = useState(today)
  function openCheckIn(habit: GrowthHabit) {
    setCheckDate(today)
    setCheckHabit(habit)
  }
  const [selection, setSelection] = useState<GrowthTodo[]>([])
  const [batch, setBatch] = useState(false)
  const [repeatTarget, setRepeatTarget] = useState<GrowthSnapshot['repeats'][number] | null>(null)
  const [startClock, setStartClock] = useState('09:00')
  const [endClock, setEndClock] = useState('09:00')
  const [todoView, setTodoView] = useState<'scheduleView' | 'calendar' | 'all' | 'manageRepeats'>('scheduleView')
  const [taskView, setTaskView] = useState<'byGoal' | 'taskToday' | 'taskCalendar' | 'taskAll'>('byGoal')
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<GrowthTodo | GrowthTask | GrowthGoal | null>(null)
  const [parent, setParent] = useState<GrowthId | null>(null)
  const [linkedGoal, setLinkedGoal] = useState<GrowthId | null>(null)
  const [timerTask, setTimerTask] = useState<GrowthId | null>(null)
  const [settings, setSettings] = useState<GrowthSnapshot['agendaSettings'] | null>(null)
  const pending = useRef(new Map<string, GrowthCommandId>())
  const [busy, setBusy] = useState(false)

  // Overdue todo completion sheet
  const [overdueTodo, setOverdueTodo] = useState<GrowthTodo | null>(null)
  const [overdueDate, setOverdueDate] = useState(today)

  // Create BottomSheet
  const [createKind, setCreateKind] = useState<'todo' | 'task' | 'goal' | 'habit' | 'repeat' | null>(autoCreate ?? null)
  const [formName, setFormName] = useState('')
  const [formDesc, setFormDesc] = useState('')
  const [formDate, setFormDate] = useState(today)
  const [formEndDate, setFormEndDate] = useState('')
  const [formGoalType, setFormGoalType] = useState<'result' | 'vision'>('vision')

  // Focus timer state
  const [focusRunning, setFocusRunning] = useState(Boolean(autoFocus))
  const [focusStartedAt, setFocusStartedAt] = useState<string | null>(() =>
    autoFocus ? new Date().toISOString() : null,
  )
  const [focusElapsed, setFocusElapsed] = useState(0)

  useEffect(() => {
    if (!focusRunning) return
    const base = Date.now() - focusElapsed * 1000
    const timer = setInterval(() => {
      setFocusElapsed(Math.floor((Date.now() - base) / 1000))
    }, 1000)
    return () => {
      clearInterval(timer)
    }
  }, [focusRunning])

  const runGrowthCommand = async (command: GrowthCommand): Promise<boolean> => {
    if (!runtime) return false
    setBusy(true)
    try {
      const key = JSON.stringify(command)
      const previous = pending.current.get(key)
      if (previous) {
        const receipt = await runtime.ctx.remote.trueNorthGrowth.receipt(previous)
        if (!receipt.ok) throw new Error(tg('saveFailed'))
        if (receipt.value) {
          pending.current.delete(key)
          return true
        }
      }
      const id = previous ?? newGrowthCommandId()
      pending.current.set(key, id)
      const res = await runtime.ctx.remote.trueNorthGrowth.execute(command, id)
      if (!res.ok) throw new Error(res.error.message)
      pending.current.delete(key)
      if (res.value.status === 'notFound') throw new Error(t('noData'))
      if (res.value.status === 'rejected') throw new Error(res.value.message)
      if (res.value.status === 'conflict') throw new Error(tg('conflict'))
      return true
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
      return false
    } finally {
      setBusy(false)
    }
  }

  const handleCompleteTodo = async (todo: GrowthTodo): Promise<void> => {
    if (todo.status === 'done') {
      await runGrowthCommand({
        kind: 'transition',
        collection: 'todos',
        id: todo.id,
        expectedRevision: todo.revision,
        action: 'restore',
      })
      return
    }
    if (todo.planDate < today) {
      setOverdueTodo(todo)
      setOverdueDate(today)
      return
    }
    const ok = await runGrowthCommand({
      kind: 'transition',
      collection: 'todos',
      id: todo.id,
      expectedRevision: todo.revision,
      action: 'complete',
    })
    if (ok) pushToast(t('settingsSavedToast'), 'success')
  }

  const handleConfirmOverdue = async (): Promise<void> => {
    if (!overdueTodo) return
    const doneAt = growthDayBound(overdueDate, timeZone, false)
    if (!doneAt) return
    const ok = await runGrowthCommand({
      kind: 'transition',
      collection: 'todos',
      id: overdueTodo.id,
      expectedRevision: overdueTodo.revision,
      action: 'complete',
      doneAt,
    })
    if (ok) {
      setOverdueTodo(null)
      pushToast(t('settingsSavedToast'), 'success')
    }
  }

  const finishRequest = useRef<GrowthCommand | null>(null)
  const handleFinishFocus = async (): Promise<void> => {
    const startAt = focusStartedAt ?? new Date(Date.now() - Math.max(60, focusElapsed) * 1000).toISOString()
    const endAt = new Date().toISOString()
    const durationSeconds = Math.max(1, focusElapsed)
    setFocusRunning(false)
    finishRequest.current ??= {
      kind: 'recordTime',
      input: {
        startAt,
        endAt,
        durationSeconds,
        notes: '',
        source: timerTask ? { kind: 'task', id: timerTask } : { kind: 'none' },
      },
    }
    if (await runGrowthCommand(finishRequest.current)) {
      finishRequest.current = null
      setFocusStartedAt(null)
      setFocusElapsed(0)
      pushToast(t('settingsSavedToast'), 'success')
    }
  }

  const openCreateSheet = (): void => {
    setFormName('')
    setFormDesc('')
    setEditing(null)
    setStartClock('09:00')
    setEndClock('09:00')
    setRepeatMode('daily')
    setWeeklyDays(2)
    setFormGoalType('vision')
    setParent(null)
    setLinkedGoal(null)
    setFormDate(agendaDate)
    setFormEndDate(growthTab === 'tasks' ? agendaDate : '')
    if (growthTab === 'tasks') setCreateKind('task')
    else if (growthTab === 'goals') setCreateKind('goal')
    else if (growthTab === 'habits') setCreateKind('habit')
    else setCreateKind(todoView === 'manageRepeats' ? 'repeat' : 'todo')
  }

  function openRecord(record: GrowthTodo | GrowthTask | GrowthGoal) {
    setEditing(record)
    if ('planDate' in record) {
      setStartClock(record.planStartTime)
      setEndClock(record.planEndTime)
    }
    setFormName(record.name)
    setFormDesc(record.description)
    setCreateKind('planDate' in record ? 'todo' : 'type' in record ? 'goal' : 'task')
    setFormDate('planDate' in record ? record.planDate : (taskLocalDay(record.startAt, timeZone) ?? ''))
    setFormEndDate('planDate' in record ? '' : (taskLocalDay(record.endAt, timeZone) ?? ''))
    setParent('parentId' in record ? record.parentId : record.source.kind === 'task' ? record.source.id : null)
    setLinkedGoal('goalId' in record ? record.goalId : null)
    if ('type' in record) setFormGoalType(record.type)
  }
  const opened = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!focusId || opened.current === focusId || !snap.value) return
    if (focusId === 'digest-todo' || focusId.startsWith('overdue-')) {
      opened.current = focusId
      setGrowthTab('todos')
      setTodoView('scheduleView')
      setAgendaDate(today)
      return
    }
    if (focusId === 'digest-task') {
      opened.current = focusId
      setGrowthTab('tasks')
      setTaskView('taskToday')
      setAgendaDate(today)
      return
    }
    if (focusId === 'digest-habit') {
      opened.current = focusId
      setGrowthTab('habits')
      return
    }
    const habit = snap.value.habits.find(item => item.id === focusId)
    const repeat = snap.value.repeats.find(item => item.id === focusId)
    if (habit || repeat) {
      opened.current = focusId
      if (habit?.schedule.rule.repeatMode === 'weeklyGoal') {
        setGrowthTab('habits', habit.id)
        if (habit.status === 'active') openCheckIn(habit)
        return
      }
      if (repeat) setTodoView('manageRepeats')
      const current = snap.value.todos.find(item => item.id === (habit ?? repeat)?.cycleTodoId)
      if (current) openRecord(current)
      else pushToast(tg('habitCycleMissing'), 'danger')
      return
    }
    const record = [...snap.value.todos, ...snap.value.tasks, ...snap.value.goals].find(item => item.id === focusId)
    if (record) {
      opened.current = focusId
      openRecord(record)
    }
  }, [focusId, snap.value])

  const handleCreateSubmit = async (): Promise<void> => {
    const name = formName.trim()
    if (!name || !createKind) return
    if (createKind === 'task' && !parent && !linkedGoal) {
      pushToast(tg('parentRequired'), 'danger')
      return
    }
    let cmd: GrowthCommand
    const fields = { name, description: formDesc.trim() }
    const bounds = {
      startAt: growthDayBound(formDate, timeZone, false),
      endAt: growthDayBound(formEndDate, timeZone, true),
    }
    if (editing) {
      const target = { id: editing.id, expectedRevision: editing.revision }
      if ('planDate' in editing)
        cmd = {
          kind: 'updateTodo',
          ...target,
          input: { ...fields, planDate: formDate, planStartTime: startClock, planEndTime: endClock },
        }
      else {
        const input = {
          ...fields,
          parentId: parent,
          startAt: formDate === (taskLocalDay(editing.startAt, timeZone) ?? '') ? editing.startAt : bounds.startAt,
          endAt: formEndDate === (taskLocalDay(editing.endAt, timeZone) ?? '') ? editing.endAt : bounds.endAt,
        }
        cmd =
          'type' in editing
            ? { kind: 'updateGoal', ...target, input: { ...input, type: formGoalType } }
            : { kind: 'updateTask', ...target, input: { ...input, goalId: linkedGoal } }
      }
    } else if (createKind === 'todo') {
      cmd = {
        kind: 'createTodo',
        input: {
          name,
          description: formDesc.trim(),
          planDate: formDate || agendaDate,
          planStartTime: startClock,
          planEndTime: endClock,
          ...(parent ? { source: { kind: 'task', id: parent } } : {}),
        },
      }
    } else if (createKind === 'task') {
      cmd = {
        kind: 'createTask',
        input: { goalId: linkedGoal, name, description: formDesc.trim(), ...bounds, parentId: parent },
      }
    } else if (createKind === 'goal') {
      cmd = {
        kind: 'createGoal',
        input: {
          name,
          type: formGoalType,
          description: formDesc.trim(),
          ...bounds,
          parentId: parent,
        },
      }
    } else {
      const repeatStartDate = formDate || agendaDate
      const weekday = ([7, 1, 2, 3, 4, 5, 6] as const)[new Date(repeatStartDate).getUTCDay()]
      if (weekday === undefined) return
      const rule = {
        repeatEndMode: 'forever' as const,
        repeatStartDate,
        ...(repeatMode === 'weekly'
          ? { repeatMode, repeatConfig: { weekdays: [weekday] } }
          : repeatMode === 'weeklyGoal'
            ? { repeatMode, repeatConfig: { days: weeklyDays } }
            : { repeatMode }),
      }
      cmd =
        createKind === 'repeat'
          ? { kind: 'createRepeat', input: { ...fields, rule } }
          : { kind: 'createHabit', input: { ...fields, goalIds: [], rule } }
    }
    const ok = await runGrowthCommand(cmd)
    if (ok) {
      setCreateKind(null)
      pushToast(t('settingsSavedToast'), 'success')
    }
  }

  const data = snap.value
  const progress = useMemo(() => {
    const weeks = new Map<GrowthId, NonNullable<ReturnType<typeof weeklyProgress>>>()
    if (data)
      for (const habit of data.habits) {
        const week = weeklyProgress(habit, data.todos, today, timeZone)
        if (week) weeks.set(habit.id, week)
      }
    return weeks
  }, [data, today, timeZone])
  const agendaHabits =
    todoView === 'scheduleView' && agendaDate === today
      ? (data?.habits.filter(habit => progress.get(habit.id)?.pending) ?? [])
      : []
  const checked =
    checkHabit &&
    data?.todos.find(
      row =>
        row.source.kind === 'habit' &&
        row.source.id === checkHabit.id &&
        row.status === 'done' &&
        row.doneAt &&
        taskLocalDay(row.doneAt, timeZone) === checkDate,
    )
  const weeklyPicker = (
    <label className="tnm-field">
      {tg('weeklyDays')}
      <select
        aria-label={tg('weeklyDays')}
        className="tnm-input"
        value={weeklyDays}
        onChange={e => setWeeklyDays(Number(e.target.value))}
      >
        {[1, 2, 3, 4, 5, 6, 7].map(n => (
          <option value={n} key={n}>
            {n}
          </option>
        ))}
      </select>
    </label>
  )
  function checkButton(habit: GrowthHabit) {
    return (
      <Button
        size="sm"
        variant="primary"
        disabled={busy || habit.schedule.rule.repeatStartDate > today}
        onClick={() => openCheckIn(habit)}
      >
        {tg('checkIn')}
      </Button>
    )
  }
  const visibleTodos = useMemo(() => {
    if (!data) return []
    return data.todos
      .filter(item => showCompleted || item.status === 'todo')
      .sort((a, b) => a.planDate.localeCompare(b.planDate))
  }, [data, showCompleted])

  const agendaGroups = useMemo(() => {
    if (!data) return []
    return todoAgendaGroups(data.todos, agendaDate, today, timeZone, data)
  }, [agendaDate, data, timeZone, today])

  const taskGroups = useMemo(
    () => taskAgendaGroups(data?.tasks ?? [], agendaDate, today, timeZone),
    [data, agendaDate, today, timeZone],
  )
  const taskDates = growthTab === 'tasks' && (taskView === 'taskCalendar' || taskView === 'taskToday')
  const search = (
    <input
      className="tnm-input"
      type="search"
      placeholder={tg('search')}
      value={query}
      onChange={e => setQuery(e.target.value)}
    />
  )
  const matches = (item: GrowthTodo | GrowthTask) =>
    [item.name, item.description].some(value => value.toLowerCase().includes(query.trim().toLowerCase()))
  const todoMarkedDays = useMemo(
    () => new Set((data?.todos ?? []).filter(todo => todo.status === 'todo').map(todo => todo.planDate)),
    [data?.todos],
  )
  const taskDayMarked = useMemo(
    () => (day: string) =>
      (data?.tasks ?? []).some(
        task => (task.status === 'todo' || task.status === 'doing') && taskOnDay(task, day, timeZone),
      ),
    [data?.tasks, timeZone],
  )
  const calendar = (
    <Calendar
      date={agendaDate}
      today={today}
      select={setAgendaDate}
      collapsible={growthTab === 'todos' ? todoView === 'scheduleView' : taskView === 'taskToday'}
      marked={growthTab === 'todos' ? todoMarkedDays : taskDayMarked}
    />
  )
  const shown = visibleTodos.filter(matches)
  const selected = selection.filter(item => shown.some(row => row.id === item.id))
  const statuses = ['todo', 'doing', 'done', 'abandoned'] as const
  const work = useMemo(() => (data ? taskWork(data, data.tasks).sections : []), [data])
  const goals = data?.goals ?? []
  const goalRows = (parentId: GrowthId | null, seen: GrowthId[]): React.ReactNode =>
    goals
      .filter(goal => goal.parentId === parentId && !seen.includes(goal.id))
      .map(goal => (
        <div key={goal.id} className="tnm-branch">
          <div className="tnm-row">
            {goals.some(child => child.parentId === goal.id) && (
              <button
                className="tnm-icon-btn"
                aria-label={tg(collapsed.has(goal.id) ? 'expand' : 'collapse')}
                onClick={() => {
                  const next = new Set(collapsed)
                  if (next.has(goal.id)) next.delete(goal.id)
                  else next.add(goal.id)
                  setCollapsed(next)
                }}
              >
                {collapsed.has(goal.id) ? '+' : '−'}
              </button>
            )}
            <button className="tnm-record" onClick={() => openRecord(goal)}>
              {goal.name}
            </button>
          </div>
          {!collapsed.has(goal.id) && (
            <>
              {goalRows(goal.id, [...seen, goal.id])}
              {data?.tasks
                .filter(task => task.goalId === goal.id)
                .map(task => (
                  <button key={task.id} className="tnm-record tnm-branch" onClick={() => openRecord(task)}>
                    {task.name}
                  </button>
                ))}
            </>
          )}
        </div>
      ))
  const subTabs: { value: GrowthSubTab; label: string }[] = [
    { value: 'todos', label: t('growthTabTodos') },
    { value: 'tasks', label: t('growthTabTasks') },
    { value: 'goals', label: t('growthTabGoals') },
    { value: 'habits', label: t('growthTabHabits') },
    { value: 'times', label: tg('times') },
    { value: 'settings', label: tg('settings') },
  ]

  return (
    <div className="tnm-shell tnm-page" data-dsw-accent="pine">
      <TopBar
        title={t('growthTitle')}
        onBack={pop}
        right={
          <div className="tnm-row" style={{ gap: 4 }}>
            {!focusStartedAt ? (
              <Button
                size="sm"
                variant="soft"
                className="tnm-topbar-focus"
                aria-label={t('growthFocusStart')}
                onClick={() => {
                  setFocusStartedAt(new Date().toISOString())
                  setFocusElapsed(0)
                  setFocusRunning(true)
                }}
              >
                <IconClock size={14} />
                <span>{t('growthFocusShort')}</span>
              </Button>
            ) : null}
            {growthTab !== 'settings' && growthTab !== 'times' ? (
              <button type="button" className="tnm-icon-btn" aria-label={t('create')} onClick={openCreateSheet}>
                <IconPlus size={20} />
              </button>
            ) : null}
          </div>
        }
      />

      <div className="tnm-scroll tnm-growth">
        <div className="tnm-stack">
          {/* Compact active focus timer bar (hidden when idle so sub-tabs and agenda keep full height) */}
          {focusStartedAt ? (
            <div className="tnm-focus-bar tnm-row-between" role="status">
              <div className="tnm-row" style={{ gap: 8, minWidth: 0 }}>
                <span className="tnm-dot" data-tone={focusRunning ? 'accent' : 'warning'} />
                <span className="tnm-focus-readout tnm-tabular">
                  {t('growthFocusActive')} · {formatTimer(focusElapsed)}
                </span>
              </div>
              <div className="tnm-row" style={{ gap: 6, flex: 'none' }}>
                <Button
                  size="sm"
                  variant="secondary"
                  className="tnm-focus-action"
                  disabled={busy || !!finishRequest.current}
                  onClick={() => {
                    setFocusRunning(prev => !prev)
                  }}
                >
                  {focusRunning ? t('growthFocusPause') : t('growthFocusResume')}
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  className="tnm-focus-action"
                  disabled={busy}
                  onClick={() => {
                    void handleFinishFocus()
                  }}
                >
                  {t('growthFocusStop')}
                </Button>
              </div>
            </div>
          ) : null}

          <SegmentedControl
            value={growthTab}
            options={subTabs}
            onChange={(tab) => {
              setGrowthTab(tab)
              setQuery('')
            }}
          />

          {snap.status === 'failed' && snap.failure ? <ErrorBanner message={snap.failure.message} /> : null}

          {snap.status === 'loading' && !data ? (
            <SkeletonList count={4} />
          ) : data ? (
            <>
              {growthTab === 'todos' && (
                <>
                  <SegmentedControl
                    value={todoView}
                    options={(['scheduleView', 'calendar', 'all', 'manageRepeats'] as const).map(value => ({
                      value,
                      label: tg(value),
                    }))}
                    onChange={(value) => {
                      if (value === 'scheduleView' && value === todoView) setAgendaDate(today)
                      setTodoView(value)
                      setSelection([])
                    }}
                  />
                  {todoView === 'manageRepeats' ? (
                    data.repeats.length ? (
                      data.repeats.map(row => (
                        <div className="tnm-card" key={row.id}>
                          {row.name} · {row.schedule.currentDate}
                          <Button disabled={busy} onClick={() => setRepeatTarget(row)}>
                            {tg(row.status === 'active' ? 'abandon' : 'restore')}
                          </Button>
                        </div>
                      ))
                    ) : (
                      <EmptyState title={t('noData')} />
                    )
                  ) : (
                    <div className="tnm-day-layout">
                      {todoView !== 'all' && calendar}
                      <div className="tnm-stack">
                        {todoView === 'all' && (
                          <>
                            {search}
                            <div className="tnm-row-wrap">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setSelection(shown.filter(item => item.status === 'todo'))}
                              >
                                {tg('selectAll')}
                              </Button>
                              <Button
                                size="sm"
                                disabled={busy || !selected.length}
                                onClick={() => {
                                  setOverdueDate(today)
                                  setBatch(true)
                                }}
                              >
                                {tg('batchComplete')} · {selected.length}
                              </Button>
                            </div>
                            <Button size="sm" variant="ghost" onClick={() => setShowCompleted(!showCompleted)}>
                              {showCompleted ? t('growthHideCompleted') : t('growthShowCompleted')}
                            </Button>
                          </>
                        )}
                        {agendaHabits.map((habit) => {
                          const week = progress.get(habit.id)
                          return week?.pending ? (
                            <div className="tnm-card tnm-row-between" key={habit.id}>
                              <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                                {habit.name}
                                <div className="tnm-meta">
                                  {tg('thisWeek')} · {week.count}/{week.target}
                                </div>
                              </div>
                              {checkButton(habit)}
                            </div>
                          ) : null
                        })}
                        {(() => {
                          const groups =
                            todoView === 'all'
                              ? [{ kind: 'all' as const, todos: visibleTodos.filter(matches) }]
                              : agendaGroups.filter(group => group.todos.length > 0)
                          if (!groups.length && !agendaHabits.length) {
                            return <EmptyState title={tg('todoDayEmpty')} />
                          }
                          return groups.map(group => (
                            <section key={group.kind} className="tnm-stack">
                              <div className="tnm-row-between">
                                <strong>{group.kind === 'scheduled' ? agendaDate : tg(group.kind)}</strong>
                                <span className="tnm-meta">{group.todos.length}</span>
                              </div>
                              {group.todos.map(todo => (
                                <div key={todo.id} className="tnm-card tnm-row-between">
                                  {todoView === 'all' && todo.status === 'todo' && (
                                    <input
                                      type="checkbox"
                                      aria-label={todo.name}
                                      checked={selected.some(item => item.id === todo.id)}
                                      onChange={e =>
                                        setSelection(
                                          e.target.checked
                                            ? [...selection, todo]
                                            : selection.filter(item => item.id !== todo.id),
                                        )
                                      }
                                    />
                                  )}
                                  <button className="tnm-record" onClick={() => openRecord(todo)}>
                                    <span className="tnm-title-md">{todo.name}</span>
                                    <div className="tnm-meta">
                                      {todo.planDate} {todo.planStartTime} · {tg(todo.status)}
                                    </div>
                                  </button>
                                  {todo.status !== 'abandoned' && (
                                    <Button
                                      size="sm"
                                      aria-label={
                                        todo.status === 'done' ? tg('restore') : tg('quickDone', { name: todo.name })
                                      }
                                      disabled={busy}
                                      variant={todo.status === 'done' ? 'secondary' : 'primary'}
                                      onClick={() => {
                                        void handleCompleteTodo(todo)
                                      }}
                                    >
                                      {todo.status === 'done' ? tg('restore') : <IconCheck size={16} />}
                                    </Button>
                                  )}
                                </div>
                              ))}
                              {!group.todos.length && <EmptyState title={tg('todoDayEmpty')} />}
                            </section>
                          ))
                        })()}
                      </div>
                    </div>
                  )}
                </>
              )}
              {growthTab === 'tasks' && (
                <>
                  <SegmentedControl
                    value={taskView}
                    options={(['byGoal', 'taskToday', 'taskCalendar', 'taskAll'] as const).map(value => ({
                      value,
                      label: tg(value),
                    }))}
                    onChange={setTaskView}
                  />
                  <div className="tnm-day-layout">
                    {taskDates && calendar}
                    <div className="tnm-stack">
                      {taskView === 'taskAll' && search}
                      {!taskDates && (
                        <Button size="sm" variant="ghost" onClick={() => setBoard(!board)}>
                          {tg(board ? 'list' : 'board')}
                        </Button>
                      )}
                      <div className={!taskDates && board ? 'tnm-board' : 'tnm-stack'}>
                        {(taskDates
                          ? taskGroups.map(group => ({
                            name: group.kind === 'scheduled' ? agendaDate : tg(group.kind),
                            tasks: group.tasks,
                          }))
                          : board
                            ? statuses.map(status => ({
                              name: tg(status),
                              tasks: data.tasks.filter(
                                task => task.status === status && (taskView !== 'taskAll' || matches(task)),
                              ),
                            }))
                            : taskView === 'byGoal'
                              ? work.map(group => ({
                                name: (group.goal?.name ?? tg('unset')) + ' · ' + group.done + '/' + group.total,
                                tasks: group.tasks,
                              }))
                              : [{ name: tg('taskAll'), tasks: data.tasks.filter(matches) }]
                        ).map((group, index) =>
                          group.tasks.length ? (
                            <section className="tnm-stack" key={index}>
                              <strong>{group.name}</strong>
                              {group.tasks.map(task => (
                                <div key={task.id} className="tnm-card tnm-stack">
                                  <button className="tnm-record" onClick={() => openRecord(task)}>
                                    <strong>{task.name}</strong>
                                    <div className="tnm-meta">
                                      {tg(task.status)} · {taskLocalDay(task.endAt, timeZone)}
                                    </div>
                                  </button>
                                  <div className="tnm-row-wrap">
                                    <Button
                                      size="sm"
                                      onClick={() => {
                                        openCreateSheet()
                                        setParent(task.id)
                                        setLinkedGoal(null)
                                      }}
                                    >
                                      {tg('addChildTask')}
                                    </Button>
                                    <Button
                                      size="sm"
                                      onClick={() => {
                                        openCreateSheet()
                                        setCreateKind('todo')
                                        setParent(task.id)
                                      }}
                                    >
                                      {t('growthNewTodo')}
                                    </Button>
                                    {(task.status === 'todo' || task.status === 'doing') && (
                                      <Button
                                        size="sm"
                                        disabled={busy}
                                        onClick={() => {
                                          void runGrowthCommand({
                                            kind: 'transition',
                                            collection: 'tasks',
                                            id: task.id,
                                            expectedRevision: task.revision,
                                            action: task.status === 'todo' ? 'start' : 'complete',
                                          })
                                        }}
                                      >
                                        {task.status === 'todo' ? tg('start') : tg('complete')}
                                      </Button>
                                    )}
                                  </div>
                                  {data.todos
                                    .filter(item => item.source.kind === 'task' && item.source.id === task.id)
                                    .map(item => (
                                      <button className="tnm-record" key={item.id} onClick={() => openRecord(item)}>
                                        {item.name} · {item.planDate}
                                      </button>
                                    ))}
                                </div>
                              ))}
                            </section>
                          ) : null,
                        )}
                      </div>
                      {(!data.tasks.length || (taskDates && taskGroups.every(group => !group.tasks.length))) && (
                        <EmptyState title={tg('taskDayEmpty')} />
                      )}
                    </div>
                  </div>
                </>
              )}
              {growthTab === 'goals' && (
                <>
                  <SegmentedControl
                    value={goalView}
                    options={(['list', 'board', 'mindMap', 'overview'] as const).map(value => ({
                      value,
                      label: tg(value),
                    }))}
                    onChange={setGoalView}
                  />
                  {!goals.length ? (
                    <EmptyState title={t('noData')} />
                  ) : goalView === 'mindMap' ? (
                    <div className="tnm-card">{goalRows(null, [])}</div>
                  ) : (
                    <div className={goalView === 'board' ? 'tnm-board' : 'tnm-stack'}>
                      {(goalView === 'board'
                        ? statuses.map(status => ({
                          name: tg(status),
                          items: goals.filter(row => row.status === status),
                        }))
                        : [{ name: '', items: goals }]
                      ).map(group => (
                        <section key={group.name} className="tnm-stack">
                          {group.name && <strong>{group.name}</strong>}
                          {group.items.map((goal) => {
                            const related = work.find(section => section.goal?.id === goal.id)
                            return (
                              <div className="tnm-card tnm-stack" key={goal.id}>
                                <button className="tnm-record" onClick={() => openRecord(goal)}>
                                  <strong>{goal.name}</strong> · {tg(goal.status)}
                                  <div className="tnm-meta">{goal.description}</div>
                                </button>
                                {goalView === 'overview' && (
                                  <>
                                    <strong>
                                      {tg('relatedTasks')} · {related?.done ?? 0}/{related?.total ?? 0} ·{' '}
                                      {formatTimer(related?.seconds ?? 0)}
                                    </strong>
                                    {related?.tasks.map(task => (
                                      <button key={task.id} className="tnm-record" onClick={() => openRecord(task)}>
                                        {task.name} · {tg(task.status)}
                                      </button>
                                    ))}
                                  </>
                                )}
                                <div className="tnm-row-wrap">
                                  <Button
                                    size="sm"
                                    onClick={() => {
                                      openCreateSheet()
                                      setCreateKind('task')
                                      setLinkedGoal(goal.id)
                                      setFormEndDate(agendaDate)
                                    }}
                                  >
                                    {t('growthNewTask')}
                                  </Button>
                                  <Button
                                    size="sm"
                                    disabled={busy}
                                    onClick={() => {
                                      void runGrowthCommand({
                                        kind: 'transition',
                                        collection: 'goals',
                                        id: goal.id,
                                        expectedRevision: goal.revision,
                                        action:
                                          goal.status === 'todo' || goal.status === 'doing' ? 'complete' : 'restore',
                                      })
                                    }}
                                  >
                                    {tg(goal.status === 'todo' || goal.status === 'doing' ? 'complete' : 'restore')}
                                  </Button>
                                </div>
                              </div>
                            )
                          })}
                        </section>
                      ))}
                    </div>
                  )}
                </>
              )}
              {growthTab === 'habits' ? (
                <div className="tnm-stack">
                  {data.habits.length === 0 ? (
                    <EmptyState title={t('noData')} />
                  ) : (
                    data.habits.map((habit) => {
                      const week = progress.get(habit.id)
                      const occurrence = habitOccurrence(data, habit.id)
                      const cycleTodo =
                        occurrence.status === 'todo' && habit.status === 'active' ? occurrence.todo : null
                      return (
                        <div key={habit.id} className="tnm-card tnm-row-between">
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div className="tnm-title-md">{habit.name}</div>
                            <div className="tnm-row-wrap" style={{ marginTop: 4 }}>
                              <Badge tone="accent">
                                {week ? tg('currentWeeks') : t('growthStreak')}:{' '}
                                {String(week?.currentStreak ?? habit.currentStreak)}
                              </Badge>
                              <span className="tnm-meta">
                                {week ? (
                                  <>
                                    {tg('thisWeek')} · {Math.min(week.count, week.target)}/{week.target} ·{' '}
                                    {tg('longestWeeks')} {week.longestStreak}
                                  </>
                                ) : (
                                  <>
                                    {habit.schedule.currentDate} · {tg(habit.schedule.rule.repeatMode)} ·{' '}
                                    {habit.completedCount}/{habit.schedule.occurrenceCount}
                                  </>
                                )}
                              </span>
                              {(habit.status === 'active' || habit.status === 'paused') && (
                                <Button
                                  size="sm"
                                  disabled={busy}
                                  onClick={() => {
                                    setWeeklyDays(week?.target ?? 2)
                                    setWeeklyEdit(habit)
                                  }}
                                >
                                  {week ? tg('weeklyDays') : tg('weeklyGoal')}
                                </Button>
                              )}
                              {(habit.status === 'active' || habit.status === 'paused') && (
                                <Button
                                  size="sm"
                                  disabled={busy}
                                  onClick={() => {
                                    void runGrowthCommand({
                                      kind: 'transition',
                                      collection: 'habits',
                                      id: habit.id,
                                      expectedRevision: habit.revision,
                                      action: habit.status === 'active' ? 'pause' : 'activate',
                                    })
                                  }}
                                >
                                  {tg(habit.status === 'active' ? 'pause' : 'activate')}
                                </Button>
                              )}
                            </div>
                          </div>
                          {week ? (
                            habit.status === 'active' ? (
                              checkButton(habit)
                            ) : (
                              <Badge>{tg(habit.status)}</Badge>
                            )
                          ) : cycleTodo ? (
                            <Button
                              size="sm"
                              variant="primary"
                              disabled={busy}
                              onClick={() => {
                                void handleCompleteTodo(cycleTodo)
                              }}
                            >
                              {t('growthCheckIn')}
                            </Button>
                          ) : (
                            <Badge>
                              {occurrence.status === 'missing' ? tg('habitCycleMissing') : tg(occurrence.status)}
                            </Badge>
                          )}
                        </div>
                      )
                    })
                  )}
                </div>
              ) : null}

              {growthTab === 'times' && (
                <>
                  <select
                    className="tnm-input"
                    disabled={!!focusStartedAt}
                    value={timerTask ?? ''}
                    onChange={e => setTimerTask(data.tasks.find(task => task.id === e.target.value)?.id ?? null)}
                  >
                    <option value="">
                      {tg('task')} · {tg('unset')}
                    </option>
                    {data.tasks.map(task => (
                      <option key={task.id} value={task.id}>
                        {task.name}
                      </option>
                    ))}
                  </select>
                  <strong>
                    {tg('times')} · {formatTimer(data.times.reduce((sum, item) => sum + item.durationSeconds, 0))}
                  </strong>
                  {data.times.map(item => (
                    <div className="tnm-card" key={item.id}>
                      {new Date(item.startAt).toLocaleString()} · {formatTimer(item.durationSeconds)}
                      <div>{item.notes}</div>
                    </div>
                  ))}
                </>
              )}
              {growthTab === 'settings' && (
                <div className="tnm-card tnm-stack">
                  <strong>{tg('agendaTitle')}</strong>
                  {(['todo', 'habit', 'repeat'] as const).map(key => (
                    <label className="tnm-field" key={key}>
                      {tg(key)} · {tg('agendaDays')}
                      <input
                        type="number"
                        className="tnm-input"
                        min="0"
                        placeholder={tg('agendaCycle')}
                        value={(settings ?? data.agendaSettings).settings[key] ?? ''}
                        onChange={(e) => {
                          const base = settings ?? data.agendaSettings
                          setSettings({
                            ...base,
                            settings: {
                              ...base.settings,
                              [key]: e.target.value === '' && key !== 'todo' ? null : Number(e.target.value),
                            },
                          })
                        }}
                      />
                    </label>
                  ))}
                  <span className="tnm-meta">{tg('agendaHint')}</span>
                  <Button
                    disabled={!settings || busy}
                    onClick={() => {
                      if (settings)
                        void runGrowthCommand({
                          kind: 'updateAgenda',
                          expectedRevision: settings.revision,
                          input: settings.settings,
                        }).then((ok) => {
                          if (ok) {
                            setSettings(null)
                            pushToast(tg('agendaSaved'), 'success')
                          }
                        })
                    }}
                  >
                    {tg('save')}
                  </Button>
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>

      <BottomSheet open={!!repeatTarget} title={tg('confirmAction')} onClose={() => setRepeatTarget(null)}>
        {repeatTarget && (
          <div className="tnm-stack">
            <strong>{repeatTarget.name}</strong>
            <Button
              disabled={busy}
              onClick={() => {
                void runGrowthCommand({
                  kind: 'transition',
                  collection: 'repeats',
                  id: repeatTarget.id,
                  expectedRevision: repeatTarget.revision,
                  action: repeatTarget.status === 'active' ? 'abandon' : 'restore',
                }).then((ok) => {
                  if (ok) setRepeatTarget(null)
                })
              }}
            >
              {tg(repeatTarget.status === 'active' ? 'abandon' : 'restore')}
            </Button>
          </div>
        )}
      </BottomSheet>
      <BottomSheet open={batch} title={tg('batchComplete')} onClose={() => setBatch(false)}>
        <div className="tnm-stack">
          {selected.map(row => (
            <div key={row.id}>
              {row.name} · {row.planDate}
            </div>
          ))}
          {selected.some(row => row.planDate < today) && (
            <label>
              {tg('doneDate')}
              <input
                className="tnm-input"
                type="date"
                value={overdueDate}
                max={today}
                onChange={e => setOverdueDate(e.target.value)}
              />
            </label>
          )}
          <Button
            disabled={busy || !overdueDate || overdueDate > today}
            onClick={async () => {
              for (const row of selected) {
                const doneAt = row.planDate < today ? growthDayBound(overdueDate, timeZone, false) : null
                if (
                  !(await runGrowthCommand({
                    kind: 'transition',
                    collection: 'todos',
                    id: row.id,
                    expectedRevision: row.revision,
                    action: 'complete',
                    ...(doneAt ? { doneAt } : {}),
                  }))
                )
                  return
                setSelection(prev => prev.filter(item => item.id !== row.id))
              }
              setBatch(false)
            }}
          >
            {t('confirm')}
          </Button>
        </div>
      </BottomSheet>
      <BottomSheet open={weeklyEdit !== null} title={tg('weeklyGoal')} onClose={() => setWeeklyEdit(null)}>
        {weeklyEdit && (
          <div className="tnm-stack">
            <strong>{weeklyEdit.name}</strong>
            {weeklyEdit.schedule.rule.repeatMode !== 'weeklyGoal' && <p>{tg('convertWeekly')}</p>}
            {weeklyPicker}
            <Button
              disabled={busy}
              onClick={async () => {
                if (
                  await runGrowthCommand({
                    kind: 'updateHabit',
                    id: weeklyEdit.id,
                    expectedRevision: weeklyEdit.revision,
                    input: {
                      rule: {
                        repeatStartDate: weeklyEdit.schedule.rule.repeatStartDate,
                        repeatEndMode: 'forever',
                        repeatMode: 'weeklyGoal',
                        repeatConfig: { days: weeklyDays },
                      },
                    },
                  })
                )
                  setWeeklyEdit(null)
              }}
            >
              {tg('save')}
            </Button>
          </div>
        )}
      </BottomSheet>
      <BottomSheet open={checkHabit !== null} title={tg('checkIn')} onClose={() => setCheckHabit(null)}>
        {checkHabit && (
          <div className="tnm-stack">
            <strong>{checkHabit.name}</strong>
            <label className="tnm-field">
              {tg('doneDate')}
              <input
                type="date"
                className="tnm-input"
                min={checkHabit.schedule.rule.repeatStartDate}
                max={today}
                value={checkDate}
                onChange={e => setCheckDate(e.target.value)}
              />
            </label>
            <Button
              disabled={busy || !checkDate || checkDate > today || checkDate < checkHabit.schedule.rule.repeatStartDate}
              onClick={async () => {
                const doneAt = growthDayBound(checkDate, timeZone, false)
                if (!doneAt) return
                if (
                  await runGrowthCommand(
                    checked
                      ? {
                        kind: 'transition',
                        collection: 'todos',
                        id: checked.id,
                        expectedRevision: checked.revision,
                        action: 'restore',
                      }
                      : {
                        kind: 'transition',
                        collection: 'habits',
                        id: checkHabit.id,
                        expectedRevision: checkHabit.revision,
                        action: 'complete',
                        ...(checkDate === today ? {} : { doneAt }),
                      },
                  )
                )
                  setCheckHabit(null)
              }}
            >
              {checked ? tg('undoCheckIn') : tg('checkIn')}
            </Button>
          </div>
        )}
      </BottomSheet>
      {/* Overdue completion date modal */}
      <BottomSheet
        open={overdueTodo !== null}
        title={t('growthOverdueTitle')}
        onClose={() => {
          setOverdueTodo(null)
        }}
        footer={
          <>
            <Button
              block
              variant="secondary"
              onClick={() => {
                setOverdueTodo(null)
              }}
            >
              {t('cancel')}
            </Button>
            <Button
              block
              variant="primary"
              disabled={busy || !overdueDate || overdueDate > today}
              onClick={() => {
                void handleConfirmOverdue()
              }}
            >
              {t('confirm')}
            </Button>
          </>
        }
      >
        <div className="tnm-stack">
          <p className="tnm-subtitle">{t('growthOverdueHint')}</p>
          <input
            type="date"
            className="tnm-input"
            value={overdueDate}
            onChange={(event) => {
              setOverdueDate(event.target.value)
            }}
          />
        </div>
      </BottomSheet>

      {/* Create Growth Entity BottomSheet */}
      <BottomSheet
        open={createKind !== null}
        title={
          editing
            ? tg('edit')
            : createKind === 'repeat'
              ? tg('repeat')
              : createKind === 'task'
                ? t('growthNewTask')
                : createKind === 'goal'
                  ? t('growthNewGoal')
                  : createKind === 'habit'
                    ? t('growthNewHabit')
                    : t('growthNewTodo')
        }
        onClose={() => {
          setCreateKind(null)
        }}
        footer={
          <>
            <Button
              block
              variant="secondary"
              onClick={() => {
                setCreateKind(null)
              }}
            >
              {t('cancel')}
            </Button>
            <Button
              block
              variant="primary"
              disabled={busy || !formName.trim() || (createKind === 'todo' && !formDate)}
              onClick={() => {
                void handleCreateSubmit()
              }}
            >
              {editing ? tg('save') : t('create')}
            </Button>
          </>
        }
      >
        <div className="tnm-stack">
          <div className="tnm-field">
            <label className="tnm-label">{tg('name')}</label>
            <input
              type="text"
              className="tnm-input"
              value={formName}
              onChange={(event) => {
                setFormName(event.target.value)
              }}
            />
          </div>
          {(createKind === 'habit' || createKind === 'repeat') && (
            <label className="tnm-field">
              {tg('repeatMode')}
              <select
                aria-label={tg('repeatMode')}
                className="tnm-input"
                value={repeatMode}
                onChange={e => setRepeatMode(e.target.value as typeof repeatMode)}
              >
                {(['daily', 'weekdays', 'weekend', 'weekly', 'weeklyGoal'] as const).map(mode =>
                  mode !== 'weeklyGoal' || createKind === 'habit' ? (
                    <option key={mode} value={mode}>
                      {tg(mode)}
                    </option>
                  ) : null,
                )}
              </select>
            </label>
          )}
          {createKind === 'habit' && repeatMode === 'weeklyGoal' && weeklyPicker}
          {(createKind === 'goal' || createKind === 'task') && (
            <label>
              {tg('parent')}
              <select
                className="tnm-input"
                value={parent ?? ''}
                onChange={(e) => {
                  setParent(
                    (createKind === 'goal' ? data?.goals : data?.tasks)?.find(row => row.id === e.target.value)?.id ??
                      null,
                  )
                  if (e.target.value) setLinkedGoal(null)
                  if (createKind === 'goal') setFormGoalType(e.target.value ? 'result' : 'vision')
                }}
              >
                <option value="">{tg('unset')}</option>
                {(createKind === 'goal' ? data?.goals : data?.tasks)
                  ?.filter(item => item.id !== editing?.id)
                  .map(item => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {createKind === 'task' && (
            <label>
              {tg('goal')}
              <select
                className="tnm-input"
                value={linkedGoal ?? ''}
                onChange={(e) => {
                  setLinkedGoal(data?.goals.find(item => item.id === e.target.value)?.id ?? null)
                  if (e.target.value) setParent(null)
                }}
              >
                <option value="">{tg('unset')}</option>
                {data?.goals.map(goal => (
                  <option key={goal.id} value={goal.id}>
                    {goal.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {createKind === 'goal' && parent ? (
            <SegmentedControl
              value={formGoalType}
              options={[
                { value: 'result', label: tg('result') },
                { value: 'vision', label: tg('vision') },
              ]}
              onChange={setFormGoalType}
            />
          ) : null}
          <div className="tnm-field">
            <label className="tnm-label">{t('expenseDate')}</label>
            <input
              type="date"
              className="tnm-input"
              value={formDate}
              onChange={(event) => {
                setFormDate(event.target.value)
              }}
            />
          </div>
          {createKind === 'todo' && (
            <div className="tnm-row">
              <label className="tnm-field">
                {tg('startTime')}
                <input
                  className="tnm-input"
                  type="time"
                  value={startClock}
                  onChange={e => setStartClock(e.target.value)}
                />
              </label>
              <label className="tnm-field">
                {tg('endTime')}
                <input
                  className="tnm-input"
                  type="time"
                  value={endClock}
                  onChange={e => setEndClock(e.target.value)}
                />
              </label>
            </div>
          )}
          {createKind === 'task' || createKind === 'goal' ? (
            <div className="tnm-field">
              <label className="tnm-label">
                {t('growthScheduleRange')} ({t('optional')})
              </label>
              <input
                type="date"
                className="tnm-input"
                value={formEndDate}
                onChange={(event) => {
                  setFormEndDate(event.target.value)
                }}
              />
            </div>
          ) : null}
          <div className="tnm-field">
            <label className="tnm-label">
              {tg('descriptionField')} ({t('optional')})
            </label>
            <textarea
              className="tnm-textarea"
              value={formDesc}
              onChange={(event) => {
                setFormDesc(event.target.value)
              }}
            />
          </div>
        </div>
      </BottomSheet>
    </div>
  )
}
