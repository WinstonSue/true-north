/** Habit check-in addresses the actual current todo without creating or guessing an occurrence. */
import type * as G from '@deepseek-ai/dsh-true-north-growth/types'

/** An unavailable cycle differs from its actual settled todo state. */
export type HabitOccurrence = { status: 'missing' } | { status: G.GrowthTodo['status']; todo: G.GrowthTodo }

/**
 * Resolve the exact current occurrence and its original lifecycle state.
 * @param data - One committed Growth snapshot.
 * @param id - Habit selected by the user.
 * @returns the current owned todo, or an explicit missing state; no occurrence is synthesized.
 */
export function habitOccurrence(data: G.GrowthSnapshot, id: G.GrowthId): HabitOccurrence {
  const habit = data.habits.find(habit => habit.id === id)
  const todo = habit?.cycleTodoId
    ? data.todos.find(todo => todo.id === habit.cycleTodoId && todo.source.kind === 'habit' && todo.source.id === id)
    : undefined
  return todo ? { status: todo.status, todo } : { status: 'missing' }
}
