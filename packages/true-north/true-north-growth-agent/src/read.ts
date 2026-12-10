/** Bounded Growth facts preserve hierarchy references and explicitly identify omitted oversized records. */
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type * as G from '@deepseek-ai/dsh-true-north-growth/types'

function contextRecord(row: G.GrowthGoal | G.GrowthTask | G.GrowthTodo | G.GrowthHabit): Record<string, JsonValue> {
  if ('goalIds' in row)
    return { ...row, schedule: { ...row.schedule }, reminder: row.reminder ? { ...row.reminder } : null }
  if ('planDate' in row)
    return { ...row, source: { ...row.source }, reminder: row.reminder ? { ...row.reminder } : null }
  if ('reminder' in row) return { ...row, reminder: row.reminder ? { ...row.reminder } : null }
  return { ...row }
}

/**
 * Select searchable goal or task summaries in persisted order.
 * @param snapshot - One consistent Growth read.
 * @param kind - Selected hierarchy.
 * @param query - Case-insensitive name, description or id search.
 * @returns JSON records including current versions and parent references.
 */
export function growthSearch(
  snapshot: G.GrowthSnapshot,
  kind: 'goal' | 'task',
  query: string,
): { id: string; value: JsonValue }[] {
  const needle = query.trim().toLocaleLowerCase()
  const rows = kind === 'goal' ? snapshot.goals : snapshot.tasks
  return rows
    .filter(row => `${row.id} ${row.name} ${row.description}`.toLocaleLowerCase().includes(needle))
    .map(row => ({
      id: row.id,
      value: {
        kind,
        id: row.id,
        name: row.name,
        status: row.status,
        revision: row.revision,
        importance: row.importance,
        difficulty: row.difficulty,
        startAt: row.startAt,
        endAt: row.endAt,
        parentId: row.parentId,
        ...('goalId' in row ? { goalId: row.goalId } : { type: row.type }),
      },
    }))
}

/**
 * Include the selected parent and its related records without recursively expanding other hierarchies.
 * @param snapshot - Consistent domain records.
 * @param kind - Goal or task being decomposed.
 * @param id - Exact selected record identity.
 * @returns parent-first records; the caller applies the complete result byte budget and pagination.
 */
export function growthContext(
  snapshot: G.GrowthSnapshot,
  kind: 'goal' | 'task',
  id: string,
): { id: string; value: JsonValue }[] {
  const parent = (kind === 'goal' ? snapshot.goals : snapshot.tasks).find(row => row.id === id)
  if (!parent) return []
  const records: { id: string; value: JsonValue }[] = [
    {
      id: parent.id,
      value: {
        role: 'parent',
        kind,
        ...contextRecord(parent),
        bounds: {
          importanceMax: parent.importance,
          difficultyMax: parent.difficulty,
          startAt: parent.startAt,
          endAt: parent.endAt,
        },
      },
    },
  ]
  const push = (kind: string, rows: (G.GrowthGoal | G.GrowthTask | G.GrowthTodo | G.GrowthHabit)[]) => {
    for (const row of rows) records.push({ id: row.id, value: { role: 'related', kind, ...contextRecord(row) } })
  }
  if (kind === 'goal') {
    push(
      'goal',
      snapshot.goals.filter(row => row.parentId === id || row.id === parent.parentId),
    )
    push(
      'task',
      snapshot.tasks.filter(row => row.goalId === id),
    )
    push(
      'habit',
      snapshot.habits.filter(row => row.goalIds.some(goalId => goalId === id)),
    )
  } else {
    push(
      'task',
      snapshot.tasks.filter(row => row.parentId === id || row.id === parent.parentId),
    )
    if ('goalId' in parent)
      push(
        'goal',
        snapshot.goals.filter(row => row.id === parent.goalId),
      )
  }
  push(
    'todo',
    snapshot.todos.filter(row => row.source.kind === kind && row.source.id === id),
  )
  return records
}
