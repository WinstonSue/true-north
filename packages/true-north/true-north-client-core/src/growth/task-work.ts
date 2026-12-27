/** Goal groups and logged focus derived from the complete Growth snapshot. */
import type * as G from '@deepseek-ai/dsh-true-north-growth/types'

interface GoalWork {
  goal: G.GrowthGoal | undefined
  tasks: G.GrowthTask[]
  total: number
  done: number
  seconds: number
}

/**
 * Resolve each task to its owning goal, even when a filter hides its parent.
 * @param data - Complete records used for lifetime totals.
 * @param visible - Tasks requested in the current list.
 * @returns Per-task direct time and goal totals independent of the list filters.
 */
export function taskWork(
  data: G.GrowthSnapshot,
  visible: readonly G.GrowthTask[],
): { sections: GoalWork[]; seconds: Map<G.GrowthId, number> } {
  const tasks = new Map(data.tasks.map(task => [task.id, task]))
  const goals = new Map(data.goals.map(goal => [goal.id, goal]))
  const seconds = new Map<G.GrowthId, number>()
  for (const time of data.times) {
    if (time.source.kind !== 'task') continue
    const id = time.source.id
    seconds.set(id, (seconds.get(id) ?? 0) + time.durationSeconds)
  }
  const groups = new Map<G.GrowthId | null, GoalWork>()
  const requested = new Set(visible.map(task => task.id))
  for (const task of tasks.values()) {
    let owner = task
    const seen = new Set<G.GrowthId>()
    while (owner.parentId && !seen.has(owner.id)) {
      seen.add(owner.id)
      const parent = tasks.get(owner.parentId)
      if (!parent) break
      owner = parent
    }
    const id = owner.goalId
    const group: GoalWork = groups.get(id) ?? {
      goal: id ? goals.get(id) : undefined, tasks: [], total: 0, done: 0, seconds: 0,
    }
    group.seconds += seconds.get(task.id) ?? 0
    if (task.status !== 'abandoned') group.total++
    if (task.status === 'done') group.done++
    if (requested.has(task.id)) group.tasks.push(task)
    groups.set(id, group)
  }
  const sections = [...groups.values()].filter(group => group.tasks.length)
  for (const group of sections)
    group.tasks.sort((a, b) => Number(b.status === 'doing') - Number(a.status === 'doing'))
  return { sections, seconds }
}
