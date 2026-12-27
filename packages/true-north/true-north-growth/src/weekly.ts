/** Weekly habit projections use local civil dates, including across daylight saving changes. */
import type { GrowthHabit, GrowthTodo } from './types.ts'

const day = 86400000
function monday(date: string) {
  return Date.parse(date) - (new Date(date).getUTCDay() + 6) % 7 * day
}
function iso(time: number) {
  return new Date(time).toISOString().slice(0, 10)
}

/**
 * Count distinct training days and consecutive qualifying Monday weeks.
 * @param habit - Owner of the training records.
 * @param todos - Committed history, including check-ins entered later.
 * @param today - Business calendar date.
 * @param timeZone - Business time zone for completion instants.
 * @returns Progress and reminder eligibility, or null for a scheduled habit.
 */
export function weeklyProgress(habit: GrowthHabit, todos: readonly GrowthTodo[], today: string, timeZone: string): {
  start: string
  end: string
  target: number
  count: number
  dates: ReadonlySet<string>
  pending: boolean
  due: boolean
  currentStreak: number
  longestStreak: number
} | null {
  const rule = habit.schedule.rule
  if (rule.repeatMode !== 'weeklyGoal') return null
  const target = rule.repeatConfig.days
  const format = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
  const dates = new Set<string>()
  for (const todo of todos) {
    if (todo.source.kind !== 'habit' || todo.source.id !== habit.id || todo.status !== 'done' || !todo.doneAt) continue
    const date = format.format(new Date(todo.doneAt))
    if (date >= rule.repeatStartDate && date <= today) dates.add(date)
  }
  const weeks = new Map<number, number>()
  for (const date of dates) {
    const start = monday(date)
    weeks.set(start, (weeks.get(start) ?? 0) + 1)
  }
  const start = monday(today)
  const count = weeks.get(start) ?? 0
  let last = -Infinity, streak = 0, longestStreak = 0
  for (const [week, n] of [...weeks].sort(([a], [b]) => a - b)) {
    if (n < target) continue
    streak = week === last + 7 * day ? streak + 1 : 1
    longestStreak = Math.max(longestStreak, streak)
    last = week
  }
  const active = habit.status === 'active' && today >= rule.repeatStartDate
  const pending = active && count < target
  return {
    start: iso(start), end: iso(start + 6 * day), target, count, dates, pending,
    due: pending && !dates.has(today) && 7 - (Date.parse(today) - start) / day <= target - count,
    currentStreak: last >= start - 7 * day ? streak : 0, longestStreak,
  }
}

/**
 * Select at most one alert per eligible day.
 * @param times - Configured local habit reminder times.
 * @returns Earliest enabled time, resolving plan start as for other habits.
 */
export function weeklyTimes(times: readonly string[]): string[] {
  return times.map(t => t === 'planStart' ? '08:00' : t).sort().slice(0, 1)
}
