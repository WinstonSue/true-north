/** Todo calendar membership keeps planned dates separate from actual completion instants. */
import type { GrowthTodo } from '@deepseek-ai/dsh-true-north-growth/types'
import { taskLocalDay } from './task-agenda.ts'

/** One selected day's todo section. */
export interface TodoAgendaGroup {
  kind: 'overdue' | 'scheduled' | 'done' | 'abandoned'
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
    .sort((a, b) => a.planStartTime.localeCompare(b.planStartTime))
  return [
    ...(selected === today
      ? [{ kind: 'overdue' as const, todos: active.filter(todo => todo.planDate < today) }]
      : []),
    { kind: 'scheduled', todos: active.filter(todo => todo.planDate === selected) },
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
