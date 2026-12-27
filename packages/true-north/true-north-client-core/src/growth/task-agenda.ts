/** Task organizer views derive local-day membership directly from committed records. */
import type { GrowthTask } from '@deepseek-ai/dsh-true-north-growth/types'

/** Authored organizer filters do not modify domain records. Empty values remove that restriction. */
export interface TaskFilters {
  startFrom: string
  startTo: string
  goalId: string
  importance: string
  urgency: string
}
/** One selected day's original task section. */
export interface TaskAgendaGroup {
  kind: 'overdue' | 'scheduled' | 'done' | 'abandoned'
  tasks: GrowthTask[]
}

/**
 * Prepare an unrestricted all-task view.
 * @returns an unrestricted advanced task filter.
 */
export function emptyTaskFilters(): TaskFilters {
  return { startFrom: '', startTo: '', goalId: '', importance: '', urgency: '' }
}

/**
 * Resolve an actual instant to the user's calendar day without using UTC string truncation.
 * @param instant - Domain-validated ISO instant, or an unset bound.
 * @param timeZone - Browser presentation timezone.
 * @returns YYYY-MM-DD in that timezone, or null for an unset field.
 */
export function taskLocalDay(instant: string | null, timeZone: string): string | null {
  if (instant === null) return null
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(new Date(instant))
      .map(part => [part.type, part.value]),
  )
  return [parts.year, parts.month, parts.day].join('-')
}

/**
 * Select tasks whose planned local dates include a day at both ends.
 * @param task - Current committed task.
 * @param day - Selected calendar day.
 * @param timeZone - Browser presentation timezone.
 * @returns whether both planned bounds cover that day.
 */
export function taskOnDay(task: GrowthTask, day: string, timeZone: string): boolean {
  const start = taskLocalDay(task.startAt, timeZone),
    end = taskLocalDay(task.endAt, timeZone)
  return start !== null && end !== null && start <= day && day <= end
}

/**
 * Apply the original all-task planned-start, direct-goal and priority restrictions.
 * @param task - Current committed task.
 * @param filters - Explicit current form values.
 * @param timeZone - Browser presentation timezone.
 * @returns whether this record matches every selected restriction.
 */
export function matchesTaskFilters(task: GrowthTask, filters: TaskFilters, timeZone: string): boolean {
  const start = taskLocalDay(task.startAt, timeZone)
  return (
    (!filters.startFrom || (start !== null && start >= filters.startFrom)) &&
    (!filters.startTo || (start !== null && start <= filters.startTo)) &&
    (!filters.goalId || task.goalId === filters.goalId) &&
    (!filters.importance || task.importance === Number(filters.importance)) &&
    (!filters.urgency || task.urgency === Number(filters.urgency))
  )
}

/**
 * Build the selected day's active, finished and abandoned groups; overdue appears only for today.
 * @param tasks - Current streamed records after visible keyword/status filtering.
 * @param selected - Selected local day.
 * @param today - Current local day captured by the view.
 * @param timeZone - Browser presentation timezone.
 * @returns the original ordered sections, with active tasks sorted by planned bounds.
 */
export function taskAgendaGroups(
  tasks: readonly GrowthTask[],
  selected: string,
  today: string,
  timeZone: string,
): TaskAgendaGroup[] {
  const active = tasks
    .filter(task => task.status === 'todo' || task.status === 'doing')
    .sort((a, b) => (a.startAt ?? '').localeCompare(b.startAt ?? '') || (a.endAt ?? '').localeCompare(b.endAt ?? ''))
  return [
    ...(selected === today
      ? [
        {
          kind: 'overdue' as const,
          tasks: active.filter((task) => {
            const end = taskLocalDay(task.endAt, timeZone)
            return end !== null && end < today
          }),
        },
      ]
      : []),
    { kind: 'scheduled', tasks: active.filter(task => taskOnDay(task, selected, timeZone)) },
    {
      kind: 'done',
      tasks: tasks.filter(task => task.status === 'done' && taskLocalDay(task.doneAt, timeZone) === selected),
    },
    {
      kind: 'abandoned',
      tasks: tasks.filter(
        task => task.status === 'abandoned' && taskLocalDay(task.abandonedAt, timeZone) === selected,
      ),
    },
  ]
}

/**
 * Produce complete Sunday-to-Saturday weeks for one month using calendar-day arithmetic independent of DST.
 * @param month - Current YYYY-MM calendar month.
 * @returns ordered local-day labels, including adjacent-month padding.
 */
export function taskMonthDays(month: string): string[] {
  const first = new Date(`${month}-01T00:00:00Z`),
    last = new Date(first)
  last.setUTCMonth(last.getUTCMonth() + 1, 0)
  const start = new Date(first)
  start.setUTCDate(start.getUTCDate() - start.getUTCDay())
  const end = new Date(last)
  end.setUTCDate(end.getUTCDate() + 6 - end.getUTCDay())
  const result: string[] = []
  for (let day = start.getTime(); day <= end.getTime(); day += 86_400_000)
    result.push(new Date(day).toISOString().slice(0, 10))
  return result
}

/**
 * Move the visible calendar without overflowing a long month's selected date.
 * @param month - Current YYYY-MM month.
 * @param offset - Signed number of calendar months.
 * @returns the selected neighboring YYYY-MM month.
 */
export function shiftTaskMonth(month: string, offset: number): string {
  const date = new Date(`${month}-01T00:00:00Z`)
  date.setUTCMonth(date.getUTCMonth() + offset)
  return date.toISOString().slice(0, 7)
}

/**
 * Resolve a calendar day to the first or last instant in the organizer's zone, including short and long days.
 * @param day - Selected ISO calendar day.
 * @param zone - Growth calendar timezone.
 * @param end - Select the last millisecond of the day.
 * @returns ISO instant or null for an unset or skipped calendar day.
 */
export function growthDayBound(day: string, zone: string, end: boolean): string | null {
  if (!day) return null
  const anchor = Date.parse(day)
  if (!Number.isFinite(anchor)) return null
  const format = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
  let low = anchor - 86400000, high = anchor + 2 * 86400000
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    const local = format.format(mid)
    if (local < day || (end && local === day)) low = mid + 1
    else high = mid
  }
  const result = low - (end ? 1 : 0)
  return format.format(result) === day ? new Date(result).toISOString() : null
}
