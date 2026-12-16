/** Todo calendar membership keeps planned dates separate from actual completion instants. */
import type { GrowthTodo } from '@deepseek-ai/dsh-true-north-growth/types'
import { taskLocalDay } from './task-agenda.ts'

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
 * @returns original ordered day sections without changing or generating occurrences.
 */
export function todoAgendaGroups(
  todos: readonly GrowthTodo[],
  selected: string,
  today: string,
  timeZone: string,
): TodoAgendaGroup[] {
  const active = todos
    .filter(todo => todo.status === 'todo')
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
