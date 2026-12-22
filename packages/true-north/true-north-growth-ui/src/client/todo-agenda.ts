/** Todo calendar membership keeps planned dates separate from actual completion instants. */
import type { GrowthTodo, GrowthSnapshot, GrowthRepeatRule } from '@deepseek-ai/dsh-true-north-growth/types'
import { taskLocalDay } from './task-agenda.ts'

type Cycle = { cycleTodoId: string | null; schedule: { rule: GrowthRepeatRule } }
type AgendaSource = Pick<GrowthSnapshot, 'agendaSettings'> & { repeats: Cycle[]; habits: Cycle[] }

function periodDays(rule: GrowthRepeatRule, weekday: number) {
  const unit = rule.repeatMode === 'custom' ? rule.repeatConfig.intervalUnit : rule.repeatMode
  switch (unit) {
    case 'weekly':
    case 'week': return 6 - weekday
    case 'monthly':
    case 'month': return 7
    case 'yearly':
    case 'year': return 30
    default: return 0
  }
}

function agendaFilter(today: string, data: AgendaSource) {
  const day = Date.parse(today)
  const weekday = new Date(day).getUTCDay()
  const { settings } = data.agendaSettings
  const windows = new Map<string, number>()
  for (const kind of ['habit', 'repeat'] as const) {
    for (const owner of kind === 'habit' ? data.habits : data.repeats) {
      if (owner.cycleTodoId)
        windows.set(owner.cycleTodoId, settings[kind] ?? periodDays(owner.schedule.rule, weekday))
    }
  }
  return (todo: GrowthTodo) => {
    if (todo.planDate <= today) return true
    const lead = todo.source.kind === 'repeat' || todo.source.kind === 'habit'
      ? windows.get(todo.id) ?? 0 : settings.todo
    return (Date.parse(todo.planDate) - day) / 86400000 <= lead
  }
}

/** One selected day's todo section. */
export interface TodoAgendaGroup {
  kind: 'overdue' | 'tomorrow' | 'later' | 'scheduled' | 'done' | 'abandoned'
  todos: GrowthTodo[]
}

/**
 * Group open planned work and actual lifecycle dates, with overdue work only on today.
 * @param todos - Current committed records after visible keyword/status restrictions.
 * @param selected - Selected local calendar day.
 * @param today - Current local calendar day.
 * @param timeZone - Browser presentation timezone for actual lifecycle instants.
 * @param data - Recurrence owners and independent visibility settings.
 * @returns original ordered day sections without changing or generating occurrences.
 */
export function todoAgendaGroups(
  todos: readonly GrowthTodo[],
  selected: string,
  today: string,
  timeZone: string,
  data: AgendaSource,
): TodoAgendaGroup[] {
  const visible = selected === today ? agendaFilter(today, data) : undefined
  const active = todos
    .filter(todo => todo.status === 'todo' && (!visible || visible(todo)))
    .sort((a, b) => a.planDate.localeCompare(b.planDate) || a.planStartTime.localeCompare(b.planStartTime))
  const tomorrow = new Date(Date.parse(today + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10)
  const upcoming: TodoAgendaGroup[] = [
    { kind: 'tomorrow', todos: active.filter(todo => todo.planDate === tomorrow) },
    { kind: 'later', todos: active.filter(todo => todo.planDate > tomorrow) },
  ]
  return [
    ...(selected === today
      ? [{ kind: 'overdue' as const, todos: active.filter(todo => todo.planDate < today) }]
      : []),
    { kind: 'scheduled', todos: active.filter(todo => todo.planDate === selected) },
    ...(selected === today ? upcoming.filter(group => group.todos.length) : []),
    {
      kind: 'done',
      todos: todos.filter(todo => todo.status === 'done' && taskLocalDay(todo.doneAt, timeZone) === selected),
    },
    {
      kind: 'abandoned',
      todos: todos.filter(
        todo => todo.status === 'abandoned' && taskLocalDay(todo.abandonedAt, timeZone) === selected,
      ),
    },
  ]
}
