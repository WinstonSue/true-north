/** Original goal-tree and all-todo restrictions derive views without separate record caches. */
import type { GrowthGoal, GrowthTodo } from '@deepseek-ai/dsh-true-north-growth/types'
import { taskLocalDay } from './task-agenda.ts'

/** Local goal-tree restrictions; matching descendants retain their ancestor path. */
export interface GoalFilters {
  statuses: GrowthGoal['status'][]
  type: string
  importance: string
  difficulty: string
  from: string
  through: string
}
/** Local all-todo restrictions supplement the existing status and keyword controls. */
export interface TodoFilters {
  from: string
  through: string
  importance: string
  urgency: string
}
/**
 * Prepare an unrestricted goal-tree view.
 * @returns unrestricted goal-tree view values.
 */
export function emptyGoalFilters(): GoalFilters {
  return { statuses: [], type: '', importance: '', difficulty: '', from: '', through: '' }
}
/**
 * Prepare an unrestricted all-todo view.
 * @returns unrestricted all-todo view values.
 */
export function emptyTodoFilters(): TodoFilters {
  return { from: '', through: '', importance: '', urgency: '' }
}
/**
 * Keep matching goals and every available ancestor, using the original planned-range overlap rule.
 * @param goals - Current authoritative goal records.
 * @param filters - Explicit local restrictions.
 * @param keyword - User-authored name/description search.
 * @param timeZone - Browser presentation timezone for planned instants.
 * @returns matching records and required ancestor paths in current snapshot order.
 */
export function filterGoals(
  goals: readonly GrowthGoal[],
  filters: GoalFilters,
  keyword: string,
  timeZone: string,
): GrowthGoal[] {
  const needle = keyword.trim().toLocaleLowerCase(),
    included = new Set<string>(),
    byId = new Map(goals.map(goal => [goal.id, goal]))
  for (const goal of goals) {
    const start = taskLocalDay(goal.startAt, timeZone),
      end = taskLocalDay(goal.endAt, timeZone)
    if (
      (!needle || `${goal.name} ${goal.description}`.toLocaleLowerCase().includes(needle)) &&
      (!filters.statuses.length || filters.statuses.includes(goal.status)) &&
      (!filters.type || goal.type === filters.type) &&
      (!filters.importance || goal.importance === Number(filters.importance)) &&
      (!filters.difficulty || goal.difficulty === Number(filters.difficulty)) &&
      (!filters.from || (end !== null && end >= filters.from)) &&
      (!filters.through || (start !== null && start <= filters.through))
    ) {
      let current: GrowthGoal | undefined = goal
      while (current && !included.has(current.id)) {
        included.add(current.id)
        current = current.parentId ? byId.get(current.parentId) : undefined
      }
    }
  }
  return goals.filter(goal => included.has(goal.id))
}
/**
 * Apply all-todo planned-date and priority restrictions without treating null priorities as zero.
 * @param todo - Current occurrence.
 * @param filters - Explicit current form values.
 * @returns whether the occurrence matches every selected restriction.
 */
export function matchesTodoFilters(todo: GrowthTodo, filters: TodoFilters): boolean {
  return (
    (!filters.from || todo.planDate >= filters.from) &&
    (!filters.through || todo.planDate <= filters.through) &&
    (!filters.importance || todo.importance === Number(filters.importance)) &&
    (!filters.urgency || todo.urgency === Number(filters.urgency))
  )
}
