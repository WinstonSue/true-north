/** Mobile Home dashboard: frequent quick actions, live overview stats, prioritized feed, and customizable pinned modules. */
import { useMemo, useState, type ReactNode } from 'react'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { GrowthCommandId, GrowthTodo } from '@deepseek-ai/dsh-true-north-growth/types'
import {
  useMobileApp,
  useMobileResource,
  useMobileRuntime,
  useObservable,
} from '../../runtime/app-controller.tsx'
import { useMobileNavigation } from '../../router/navigation.tsx'
import { Badge, BottomSheet, Button, TopBar } from '../../ui/Components.tsx'
import { BrandMark } from '../../ui/BrandMark.tsx'
import {
  IconAccounts,
  IconChat,
  IconCheck,
  IconCheckCircle,
  IconChevronRight,
  IconClock,
  IconExpense,
  IconGrowth,
  IconInbox,
  IconInventory,
  IconLibrary,
  IconPlus,
  IconStar,
  IconTravel,
  IconWarning,
  IconWorkflow,
} from '../../ui/Icons.tsx'
import { MOBILE_MODULES, usePinnedModules, type MobileModuleId } from '../hub/modules.ts'

function localIsoDate(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${String(y)}-${m}-${d}`
}

function addDaysIso(baseIso: string, days: number): string {
  const dt = new Date(`${baseIso}T00:00:00`)
  dt.setDate(dt.getDate() + days)
  const y = dt.getFullYear()
  const m = String(dt.getMonth() + 1).padStart(2, '0')
  const d = String(dt.getDate()).padStart(2, '0')
  return `${String(y)}-${m}-${d}`
}

function formatCompactMoney(amount: number, currency: string | null): string {
  const symbol = currency === 'USD' ? '$' : currency === 'EUR' ? '€' : '¥'
  const prefix = currency && currency !== 'CNY' && currency !== 'USD' && currency !== 'EUR' && currency !== 'JPY'
    ? `${currency} `
    : symbol
  return `${prefix}${amount.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
}

function formatHeaderDate(locale: 'zh' | 'en'): string {
  return new Date().toLocaleDateString(locale === 'zh' ? 'zh-CN' : 'en-US', {
    month: 'short',
    day: 'numeric',
    weekday: 'short',
  })
}

function newGrowthCommandId(): GrowthCommandId {
  return brandString<GrowthCommandId>(`mob-home-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`)
}

export function renderModuleIcon(id: MobileModuleId, size = 20): ReactNode {
  switch (id) {
    case 'growth': return <IconGrowth size={size} weight="medium" />
    case 'expense': return <IconExpense size={size} weight="medium" />
    case 'inventory': return <IconInventory size={size} weight="medium" />
    case 'library': return <IconLibrary size={size} weight="medium" />
    case 'travel': return <IconTravel size={size} weight="medium" />
    case 'accounts': return <IconAccounts size={size} weight="medium" />
    case 'automation': return <IconWorkflow size={size} weight="medium" />
  }
}

interface PriorityItem {
  readonly id: string
  readonly accent: 'pine' | 'gold' | 'violet' | 'blue' | 'teal' | 'slate' | 'indigo'
  readonly badgeTone: 'danger' | 'warning' | 'accent' | 'info'
  readonly badgeLabel: string
  readonly title: string
  readonly subtitle: string
  readonly icon: ReactNode
  readonly onOpen: () => void
  readonly quickCompleteTodo?: GrowthTodo
}

export function HomeTab() {
  const { t, locale, activeHost, pushToast } = useMobileApp()
  const runtime = useMobileRuntime()
  const { push, selectTab, openEntityUri } = useMobileNavigation()
  const { pinnedIds, isPinned, togglePin, resetDefault } = usePinnedModules()

  const [creatingSession, setCreatingSession] = useState(false)
  const [completingTodoId, setCompletingTodoId] = useState<string | null>(null)
  const [showManagePinned, setShowManagePinned] = useState(false)

  const today = useMemo(() => localIsoDate(), [])
  const upcomingCutoff = useMemo(() => addDaysIso(today, 14), [today])
  const dateLabel = useMemo(() => formatHeaderDate(locale), [locale])

  // Subscribe to shared live resources across domains (zero new backend endpoints required).
  const growthSnap = useMobileResource('true-north-growth', 'dsh-resource://true-north-growth/snapshot')
  const expenseSnap = useMobileResource('true-north-expense', 'dsh-resource://true-north-expense/ledger?period=monthly')
  const inboxSnap = useMobileResource('true-north-notifications', 'dsh-resource://true-north-notifications/inbox?offset=0')
  const inventorySnap = useMobileResource('true-north-inventory', 'dsh-resource://true-north-inventory/snapshot')
  const travelSnap = useMobileResource('true-north-travel', 'dsh-resource://true-north-travel/snapshot')
  const workflowSnap = useMobileResource('true-north-workflow', 'dsh-resource://true-north-workflow/snapshot')

  const workspaceSnap = useObservable(runtime?.ctx.workspaces.list, {
    items: [],
    archivedSessionIds: [],
    pinnedSessionIds: [],
    state: 'idle' as const,
    phase: 'pending' as const,
    error: null,
  })

  const openModule = (id: MobileModuleId): void => {
    switch (id) {
      case 'growth': push({ kind: 'growth' }); break
      case 'expense': push({ kind: 'expense' }); break
      case 'inventory': push({ kind: 'inventory' }); break
      case 'library': push({ kind: 'library' }); break
      case 'travel': push({ kind: 'travel' }); break
      case 'accounts': push({ kind: 'accounts' }); break
      case 'automation': push({ kind: 'automation' }); break
    }
  }

  const handleQuickNewSession = async (): Promise<void> => {
    if (!runtime || creatingSession) return
    setCreatingSession(true)
    try {
      const wsId = workspaceSnap.items[0]?.workspaceId
      const createdId = await runtime.ctx.sessions.create(wsId ? { workspaceId: wsId } : undefined)
      push({ kind: 'chat-detail', sessionId: createdId })
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
    } finally {
      setCreatingSession(false)
    }
  }

  const handleQuickCompleteTodo = async (todo: GrowthTodo): Promise<void> => {
    if (!runtime || completingTodoId) return
    if (todo.planDate < today) {
      // Overdue todos require confirming actual completion date inside Growth.
      push({ kind: 'growth', subTab: 'todos' })
      return
    }
    setCompletingTodoId(todo.id)
    try {
      const res = await runtime.ctx.remote.trueNorthGrowth.execute(
        {
          kind: 'transition',
          collection: 'todos',
          id: todo.id,
          expectedRevision: todo.revision,
          action: 'complete',
        },
        newGrowthCommandId(),
      )
      if (!res.ok) throw new Error(res.error.message)
      if (res.value.status === 'rejected') throw new Error(res.value.message)
      pushToast(t('settingsSavedToast'), 'success')
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
    } finally {
      setCompletingTodoId(null)
    }
  }

  // Derive live KPI stats
  const growthStats = useMemo(() => {
    const data = growthSnap.value
    if (!data) return { todayTotal: 0, todayDone: 0, overdueCount: 0, pendingHabits: 0,
      overdueTodos: [] as GrowthTodo[], todayTodos: [] as GrowthTodo[] }
    const overdueTodos = data.todos
      .filter(item => item.status === 'todo' && item.planDate < today)
      .sort((a, b) => a.planDate.localeCompare(b.planDate))
    const todayAll = data.todos.filter(item => item.planDate === today && item.status !== 'abandoned')
    const todayDone = todayAll.filter(item => item.status === 'done').length
    const todayTodos = todayAll.filter(item => item.status === 'todo')
    const pendingHabits = data.habits.filter((habit) => {
      if (!habit.cycleTodoId) return false
      const todo = data.todos.find(item => item.id === habit.cycleTodoId)
      return todo?.status === 'todo'
    }).length
    return {
      todayTotal: todayAll.length,
      todayDone,
      overdueCount: overdueTodos.length,
      pendingHabits,
      overdueTodos,
      todayTodos,
    }
  }, [growthSnap.value, today])

  const expenseStats = useMemo(() => {
    const data = expenseSnap.value
    if (!data) return { primaryTotal: null as { currency: string | null; expense: number } | null, overBudgets: [] as NonNullable<typeof data>['budgets'], nearBudgets: [] as NonNullable<typeof data>['budgets'] }
    const primaryTotal = data.totals.find(item => item.currency === 'CNY')
      ?? data.totals.find(item => item.expense > 0)
      ?? data.totals[0]
      ?? null
    const overBudgets = data.budgets.filter(b => b.amount > 0 && b.spent > b.amount)
    const nearBudgets = data.budgets.filter(b => b.amount > 0 && b.spent <= b.amount && b.spent / b.amount >= 0.8)
    return { primaryTotal, overBudgets, nearBudgets }
  }, [expenseSnap.value])

  const notifStats = useMemo(() => {
    const data = inboxSnap.value
    const unread = data?.unreadCount ?? 0
    const unreadItems = (data?.items ?? []).filter(item => item.readAt === null)
    const urgentItems = unreadItems.filter(item => runtime?.notificationPresentation.describe(item).attention)
    return { unread, urgentCount: urgentItems.length, topUnread: urgentItems[0] ?? unreadItems[0] ?? null }
  }, [inboxSnap.value, runtime])

  const alertStats = useMemo(() => {
    const pendingWorkspaces = (workflowSnap.value?.workspaces ?? []).filter(ws => ws.status === 'pending' || ws.status === 'open')
    const openTickets = (workflowSnap.value?.tickets ?? []).filter(ticket => ticket.status === 'open')
    const lowStockItems = (inventorySnap.value?.items ?? []).filter(item => !item.archived && item.lowStock)
    const upcomingTrips = (travelSnap.value?.trips ?? []).filter((trip) => {
      if (trip.status === 'completed' || trip.status === 'cancelled') return false
      const startDate = trip.startAt.slice(0, 10)
      const endDate = trip.endAt.slice(0, 10)
      return endDate >= today && startDate <= upcomingCutoff
    })
    return {
      pendingWorkspaces,
      openTickets,
      reviewCount: pendingWorkspaces.length + openTickets.length,
      lowStockItems,
      upcomingTrips,
    }
  }, [inventorySnap.value, today, travelSnap.value, upcomingCutoff, workflowSnap.value])

  // Compose prioritized high-attention feed (capped to keep Home scannable)
  const priorityItems = useMemo<readonly PriorityItem[]>(() => {
    const list: PriorityItem[] = []

    // 1. Workflow conflict tickets & pending confirmations
    for (const ticket of alertStats.openTickets.slice(0, 2)) {
      list.push({
        id: `ticket:${ticket.id}`,
        accent: 'indigo',
        badgeTone: 'danger',
        badgeLabel: t('homePriorityWorkflowConflict'),
        title: ticket.nodeKey,
        subtitle: ticket.commandId,
        icon: <IconWarning size={16} weight="medium" />,
        onOpen: () => { push({ kind: 'automation', subTab: 'workflows', focusId: ticket.id }) },
      })
    }
    for (const ws of alertStats.pendingWorkspaces.slice(0, 2)) {
      list.push({
        id: `ws:${ws.id}`,
        accent: 'indigo',
        badgeTone: 'warning',
        badgeLabel: t('homePriorityWorkflowReview'),
        title: ws.nodeKey,
        subtitle: ws.commandId,
        icon: <IconWorkflow size={16} weight="medium" />,
        onOpen: () => { push({ kind: 'automation', subTab: 'workflows', focusId: ws.id }) },
      })
    }

    // 2. Overdue todos & today's top todos (with inline complete for today)
    for (const todo of growthStats.overdueTodos.slice(0, 2)) {
      list.push({
        id: `todo:${todo.id}`,
        accent: 'pine',
        badgeTone: 'danger',
        badgeLabel: t('homePriorityOverdue'),
        title: todo.name,
        subtitle: todo.planDate,
        icon: <IconGrowth size={16} weight="medium" />,
        onOpen: () => { push({ kind: 'growth', subTab: 'todos' }) },
      })
    }
    for (const todo of growthStats.todayTodos.slice(0, 2)) {
      list.push({
        id: `todo:${todo.id}`,
        accent: 'pine',
        badgeTone: 'accent',
        badgeLabel: t('homePriorityToday'),
        title: todo.name,
        subtitle: todo.planStartTime ? `${todo.planDate} · ${todo.planStartTime}` : todo.planDate,
        icon: <IconGrowth size={16} weight="medium" />,
        onOpen: () => { push({ kind: 'growth', subTab: 'todos' }) },
        quickCompleteTodo: todo,
      })
    }

    // 3. Budget overruns & near-limit alerts
    for (const budget of expenseStats.overBudgets.slice(0, 1)) {
      const pct = Math.round((budget.spent / budget.amount) * 100)
      list.push({
        id: `budget-over:${budget.id}`,
        accent: 'gold',
        badgeTone: 'danger',
        badgeLabel: `${t('homePriorityBudgetOver')} ${String(pct)}%`,
        title: budget.category,
        subtitle: `${formatCompactMoney(budget.spent, budget.currency)} / ${formatCompactMoney(budget.amount, budget.currency)}`,
        icon: <IconExpense size={16} weight="medium" />,
        onOpen: () => { push({ kind: 'expense', subTab: 'budgets' }) },
      })
    }
    for (const budget of expenseStats.nearBudgets.slice(0, 1)) {
      const pct = Math.round((budget.spent / budget.amount) * 100)
      list.push({
        id: `budget-near:${budget.id}`,
        accent: 'gold',
        badgeTone: 'warning',
        badgeLabel: `${t('homePriorityBudgetNear')} ${String(pct)}%`,
        title: budget.category,
        subtitle: `${formatCompactMoney(budget.spent, budget.currency)} / ${formatCompactMoney(budget.amount, budget.currency)}`,
        icon: <IconExpense size={16} weight="medium" />,
        onOpen: () => { push({ kind: 'expense', subTab: 'budgets' }) },
      })
    }

    // 4. Low stock items
    for (const item of alertStats.lowStockItems.slice(0, 2)) {
      list.push({
        id: `inv:${item.id}`,
        accent: 'violet',
        badgeTone: 'warning',
        badgeLabel: t('homePriorityLowStock'),
        title: item.name,
        subtitle: `${String(item.totalQuantity)} ${item.unit}`,
        icon: <IconInventory size={16} weight="medium" />,
        onOpen: () => { push({ kind: 'inventory', focusId: item.id }) },
      })
    }

    // 5. Upcoming trips
    for (const trip of alertStats.upcomingTrips.slice(0, 1)) {
      const remainingActions = trip.actions.filter(a => a.status !== 'done').length
      list.push({
        id: `trip:${trip.id}`,
        accent: 'teal',
        badgeTone: 'info',
        badgeLabel: t('homePriorityUpcomingTrip'),
        title: trip.title,
        subtitle: remainingActions > 0
          ? `${trip.startAt.slice(0, 10)} · ${String(remainingActions)} ${t('homePriorityTripChecklist')}`
          : `${trip.origin} → ${trip.destination} · ${trip.startAt.slice(0, 10)}`,
        icon: <IconTravel size={16} weight="medium" />,
        onOpen: () => { push({ kind: 'travel', focusId: trip.id }) },
      })
    }

    // 6. Top unread notification
    if (notifStats.topUnread) {
      const row = notifStats.topUnread
      const presented = runtime?.notificationPresentation.describe(row) ?? {
        title: row.title,
        body: row.body,
        source: row.source,
        attention: false,
      }
      list.push({
        id: `notif:${row.id}`,
        accent: 'blue',
        badgeTone: presented.attention ? 'warning' : 'info',
        badgeLabel: t('homePriorityNotification'),
        title: presented.title,
        subtitle: presented.body || presented.source,
        icon: <IconInbox size={16} weight="medium" />,
        onOpen: () => {
          if (row.target?.kind === 'entity' && openEntityUri(row.target.uri)) return
          selectTab('inbox')
        },
      })
    }

    return list.slice(0, 6)
  }, [
    alertStats.lowStockItems,
    alertStats.openTickets,
    alertStats.pendingWorkspaces,
    alertStats.upcomingTrips,
    expenseStats.nearBudgets,
    expenseStats.overBudgets,
    growthStats.overdueTodos,
    growthStats.todayTodos,
    notifStats.topUnread,
    openEntityUri,
    push,
    runtime,
    selectTab,
    t,
  ])

  const pinnedModules = useMemo(
    () => pinnedIds.map(id => MOBILE_MODULES.find(m => m.id === id)).filter((m): m is (typeof MOBILE_MODULES)[number] => Boolean(m)),
    [pinnedIds],
  )

  const totalAlerts = alertStats.reviewCount + alertStats.lowStockItems.length

  return (
    <div className="tnm-page">
      <TopBar
        title={t('appName')}
        subtitle={activeHost ? `${dateLabel} · ${activeHost.name}` : dateLabel}
        left={
          <div className="tnm-home-brand">
            <BrandMark size={26} />
          </div>
        }
      />

      <div className="tnm-scroll tnm-scroll-tab">
        <div className="tnm-stack-lg">
          {/* 1. Frequent Quick Actions (unified card aligned with sections below) */}
          <section aria-label={t('homeQuickActions')}>
            <div className="tnm-quick-panel">
              <button
                type="button"
                className="tnm-quick-btn"
                data-dsw-accent="blue"
                disabled={creatingSession || !runtime}
                onClick={() => { void handleQuickNewSession() }}
              >
                <span className="tnm-quick-icon"><IconChat size={18} weight="medium" /></span>
                <span className="tnm-quick-label">{t('homeQuickNewSession')}</span>
              </button>
              <button
                type="button"
                className="tnm-quick-btn"
                data-dsw-accent="gold"
                onClick={() => { push({ kind: 'expense', autoCreate: true }) }}
              >
                <span className="tnm-quick-icon"><IconExpense size={18} weight="medium" /></span>
                <span className="tnm-quick-label">{t('homeQuickExpense')}</span>
              </button>
              <button
                type="button"
                className="tnm-quick-btn"
                data-dsw-accent="pine"
                onClick={() => { push({ kind: 'growth', subTab: 'todos', autoCreate: 'todo' }) }}
              >
                <span className="tnm-quick-icon"><IconPlus size={18} weight="medium" /></span>
                <span className="tnm-quick-label">{t('homeQuickTodo')}</span>
              </button>
              <button
                type="button"
                className="tnm-quick-btn"
                data-dsw-accent="teal"
                onClick={() => { push({ kind: 'growth', subTab: 'todos', autoFocus: true }) }}
              >
                <span className="tnm-quick-icon"><IconClock size={18} weight="medium" /></span>
                <span className="tnm-quick-label">{t('homeQuickFocus')}</span>
              </button>
            </div>
          </section>

          {/* 2. Core Live Stats Overview (unified 2x2 panel) */}
          <section className="tnm-stack" aria-label={t('homeSectionStats')}>
            <div className="tnm-section-header">
              <h2 className="tnm-section-title">{t('homeSectionStats')}</h2>
            </div>
            <div className="tnm-stat-panel">
              {/* Today's Growth */}
              <button
                type="button"
                className="tnm-stat-card"
                data-dsw-accent="pine"
                onClick={() => { push({ kind: 'growth', subTab: 'todos' }) }}
              >
                <span className="tnm-stat-label">{t('homeStatGrowthTitle')}</span>
                <div className="tnm-stat-value tnm-tabular">
                  {String(growthStats.todayDone)}
                  <span className="tnm-stat-denom">/{String(growthStats.todayTotal)}</span>
                </div>
                <div className="tnm-stat-foot tnm-tabular">
                  {growthStats.overdueCount > 0 ? (
                    <span className="tnm-stat-warn">{String(growthStats.overdueCount)} {t('homeStatGrowthOverdue')}</span>
                  ) : (
                    <span>{String(growthStats.pendingHabits)} {t('homeStatGrowthHabits')}</span>
                  )}
                </div>
              </button>

              {/* Monthly Spend */}
              <button
                type="button"
                className="tnm-stat-card"
                data-dsw-accent="gold"
                onClick={() => { push({ kind: 'expense' }) }}
              >
                <span className="tnm-stat-label">{t('homeStatExpenseTitle')}</span>
                <div className="tnm-stat-value tnm-tabular">
                  {expenseStats.primaryTotal
                    ? formatCompactMoney(expenseStats.primaryTotal.expense, expenseStats.primaryTotal.currency)
                    : '¥0'}
                </div>
                <div className="tnm-stat-foot tnm-tabular">
                  {expenseStats.overBudgets.length > 0 ? (
                    <span className="tnm-stat-warn">
                      {String(expenseStats.overBudgets.length)} {t('homeStatExpenseOverBudget')}
                    </span>
                  ) : (
                    <span>{expenseStats.primaryTotal ? `${expenseSnap.value?.statementMonth ?? ''}` : t('homeStatExpenseNoSpend')}</span>
                  )}
                </div>
              </button>

              {/* Unread Notifications */}
              <button
                type="button"
                className="tnm-stat-card"
                data-dsw-accent="blue"
                onClick={() => { selectTab('inbox') }}
              >
                <span className="tnm-stat-label">{t('homeStatNotifTitle')}</span>
                <div className="tnm-stat-value tnm-tabular">{String(notifStats.unread)}</div>
                <div className="tnm-stat-foot tnm-tabular">
                  {notifStats.urgentCount > 0 ? (
                    <span className="tnm-stat-warn">{String(notifStats.urgentCount)} {t('homeStatNotifAttention')}</span>
                  ) : (
                    <span>{t('tabInbox')}</span>
                  )}
                </div>
              </button>

              {/* Alerts: Pending workflow reviews + Low stock */}
              <button
                type="button"
                className="tnm-stat-card"
                data-dsw-accent={alertStats.reviewCount > 0 ? 'indigo' : 'violet'}
                onClick={() => {
                  if (alertStats.reviewCount > 0) push({ kind: 'automation', subTab: 'workflows' })
                  else push({ kind: 'inventory' })
                }}
              >
                <span className="tnm-stat-label">{t('homeStatAlertsTitle')}</span>
                <div className="tnm-stat-value tnm-tabular">{String(totalAlerts)}</div>
                <div className="tnm-stat-foot tnm-tabular">
                  {alertStats.reviewCount > 0 ? (
                    <span className="tnm-stat-warn">{String(alertStats.reviewCount)} {t('homeStatAlertsReviews')}</span>
                  ) : alertStats.lowStockItems.length > 0 ? (
                    <span className="tnm-stat-warn">{String(alertStats.lowStockItems.length)} {t('homeStatAlertsLowStock')}</span>
                  ) : (
                    <span>{t('homeStatAlertsAllClear')}</span>
                  )}
                </div>
              </button>
            </div>
          </section>

          {/* 3. High-Priority Feed (unified inset-grouped list) */}
          <section className="tnm-stack" aria-label={t('homeSectionPriority')}>
            <div className="tnm-section-header">
              <h2 className="tnm-section-title">{t('homeSectionPriority')}</h2>
              {priorityItems.length > 0 ? (
                <Badge tone="accent">{String(priorityItems.length)}</Badge>
              ) : null}
            </div>
            {priorityItems.length === 0 ? (
              <div className="tnm-card tnm-priority-clear">
                <span className="tnm-priority-clear-icon" data-dsw-accent="pine">
                  <IconCheckCircle size={20} />
                </span>
                <div className="tnm-stack" style={{ gap: 2 }}>
                  <span className="tnm-title-md">{t('homePriorityAllClear')}</span>
                  <span className="tnm-meta">{t('homePriorityAllClearHint')}</span>
                </div>
              </div>
            ) : (
              <div className="tnm-list-group">
                {priorityItems.map(item => (
                  <div key={item.id} className="tnm-priority-row" data-dsw-accent={item.accent}>
                    <button
                      type="button"
                      className="tnm-priority-main"
                      onClick={item.onOpen}
                    >
                      <span className="tnm-priority-icon">{item.icon}</span>
                      <div className="tnm-priority-body">
                        <div className="tnm-row" style={{ gap: 6 }}>
                          <span className="tnm-title-md tnm-truncate">{item.title}</span>
                        </div>
                        <div className="tnm-row-wrap" style={{ gap: 6, marginTop: 3 }}>
                          <Badge tone={item.badgeTone}>{item.badgeLabel}</Badge>
                          <span className="tnm-meta tnm-tabular tnm-truncate">{item.subtitle}</span>
                        </div>
                      </div>
                    </button>
                    {item.quickCompleteTodo ? (
                      <Button
                        size="sm"
                        variant="soft"
                        disabled={completingTodoId === item.quickCompleteTodo.id}
                        aria-label={t('done')}
                        onClick={() => { if (item.quickCompleteTodo) void handleQuickCompleteTodo(item.quickCompleteTodo) }}
                      >
                        <IconCheck size={15} />
                      </Button>
                    ) : (
                      <button
                        type="button"
                        className="tnm-icon-btn"
                        aria-label={t('inboxOpenTarget')}
                        onClick={item.onOpen}
                      >
                        <IconChevronRight size={16} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 4. Customizable Pinned Modules */}
          <section className="tnm-stack" aria-label={t('homeSectionPinned')}>
            <div className="tnm-section-header">
              <h2 className="tnm-section-title">{t('homeSectionPinned')}</h2>
              <div className="tnm-row" style={{ gap: 4 }}>
                <Button size="sm" variant="ghost" onClick={() => { setShowManagePinned(true) }}>
                  {t('homeManagePinned')}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => { selectTab('hub') }}>
                  {t('homeViewAllModules')}
                </Button>
              </div>
            </div>
            {pinnedModules.length === 0 ? (
              <div className="tnm-card tnm-stack">
                <p className="tnm-subtitle">{t('homePinnedEmpty')}</p>
                <Button size="sm" variant="secondary" onClick={() => { setShowManagePinned(true) }}>
                  {t('homeManagePinned')}
                </Button>
              </div>
            ) : (
              <div className="tnm-hub-grid">
                {pinnedModules.map(mod => (
                  <button
                    key={mod.id}
                    type="button"
                    className="tnm-hub-card"
                    data-dsw-accent={mod.accent}
                    onClick={() => { openModule(mod.id) }}
                  >
                    <div className="tnm-hub-icon">{renderModuleIcon(mod.id)}</div>
                    <div className="tnm-stack" style={{ gap: 3 }}>
                      <span className="tnm-title-md">{t(mod.titleKey)}</span>
                      <span className="tnm-meta">{t(mod.descKey)}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Customize Pinned Modules BottomSheet */}
      <BottomSheet
        open={showManagePinned}
        title={t('homeSectionPinned')}
        onClose={() => { setShowManagePinned(false) }}
        footer={
          <>
            <Button variant="ghost" onClick={resetDefault}>
              {t('homeResetPinned')}
            </Button>
            <Button block variant="primary" onClick={() => { setShowManagePinned(false) }}>
              {t('done')}
            </Button>
          </>
        }
      >
        <div className="tnm-stack">
          {MOBILE_MODULES.map((mod) => {
            const pinned = isPinned(mod.id)
            return (
              <button
                key={mod.id}
                type="button"
                className="tnm-card tnm-card-interactive tnm-row-between"
                data-dsw-accent={mod.accent}
                aria-pressed={pinned}
                onClick={() => { togglePin(mod.id) }}
              >
                <div className="tnm-row" style={{ minWidth: 0 }}>
                  <span className="tnm-hub-icon" style={{ width: 34, height: 34 }}>
                    {renderModuleIcon(mod.id, 17)}
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div className="tnm-title-md">{t(mod.titleKey)}</div>
                    <div className="tnm-meta tnm-truncate">{t(mod.descKey)}</div>
                  </div>
                </div>
                <span className="tnm-star-indicator" data-pinned={pinned ? 'true' : undefined}>
                  <IconStar size={17} filled={pinned} />
                </span>
              </button>
            )
          })}
        </div>
      </BottomSheet>
    </div>
  )
}
