/** Pure status-tone, transition-list, and cross-collection relation helpers for Growth views. */
import type { TagTone } from '@deepseek-ai/dsh-client-ui-primitives'
import type * as G from '@deepseek-ai/dsh-true-north-growth/types'

/** Any committed Growth domain record across all six collections. */
export type GrowthRecord = G.GrowthRecords[G.GrowthCollection]

/** Supported lifecycle state transition actions on a Growth record. */
export type GrowthTransition = Extract<G.GrowthCommand, { kind: 'transition' }>['action']

/**
 * Map a Growth record status string to its semantic UI tag tone.
 * @param status - Committed record lifecycle status.
 * @returns Design-system tag tone.
 */
export function growthStatusTone(status: string): TagTone {
  switch (status) {
    case 'done':
    case 'completed':
      return 'success'
    case 'doing':
    case 'active':
      return 'info'
    case 'paused':
      return 'warning'
    case 'abandoned':
      return 'danger'
    default:
      return 'neutral'
  }
}

/**
 * Determine legal next lifecycle transition actions for a Growth record.
 * @param collection - Owning Growth collection.
 * @param row - Committed record from that collection.
 * @returns Ordered list of allowed transition actions.
 */
export function transitions(collection: G.GrowthCollection, row: GrowthRecord): GrowthTransition[] {
  if (!('status' in row)) return []
  if (collection === 'todos') return row.status === 'todo' ? ['complete', 'miss'] : ['restore']
  if (collection === 'goals' || collection === 'tasks')
    return row.status === 'todo' || row.status === 'doing'
      ? [
        ...(collection === 'tasks' ? [row.status === 'todo' ? ('start' as const) : ('pause' as const)] : []),
        'complete',
        'abandon',
      ]
      : ['restore']
  if (collection === 'habits')
    return row.status === 'active'
      ? ['pause', 'complete', 'miss', 'abandon']
      : row.status === 'paused'
        ? ['activate', 'abandon']
        : row.status === 'abandoned'
          ? ['restore']
          : []
  return row.status === 'active' ? ['complete', 'abandon'] : ['activate']
}

/**
 * Collect parent, source, and child records linked to one selected Growth record.
 * @param data - Current Growth snapshot.
 * @param collection - Collection containing `row`.
 * @param row - Selected Growth record.
 * @returns Linked `{ collection, record }` pairs for cross-navigation.
 */
export function related(
  data: G.GrowthSnapshot,
  collection: G.GrowthCollection,
  row: GrowthRecord,
): { collection: G.GrowthCollection; record: GrowthRecord }[] {
  const result: { collection: G.GrowthCollection; record: GrowthRecord }[] = []
  const add = (col: G.GrowthCollection, record: GrowthRecord | undefined): void => {
    if (record) result.push({ collection: col, record })
  }
  if ('parentId' in row && row.parentId)
    add(
      collection,
      data[collection].find(item => item.id === row.parentId),
    )
  if ('goalId' in row && row.goalId)
    add(
      'goals',
      data.goals.find(item => item.id === row.goalId),
    )
  if ('goalIds' in row)
    for (const id of row.goalIds)
      add(
        'goals',
        data.goals.find(item => item.id === id),
      )
  if ('source' in row && row.source.kind !== 'none') {
    const source = row.source
    const sourceCollection =
      source.kind === 'goal'
        ? 'goals'
        : source.kind === 'task'
          ? 'tasks'
          : source.kind === 'habit'
            ? 'habits'
            : source.kind === 'repeat'
              ? 'repeats'
              : 'todos'
    add(
      sourceCollection,
      data[sourceCollection].find(item => item.id === source.id),
    )
  }
  for (const item of data.goals) if (collection === 'goals' && item.parentId === row.id) add('goals', item)
  for (const item of data.tasks)
    if ((collection === 'goals' && item.goalId === row.id) || (collection === 'tasks' && item.parentId === row.id))
      add('tasks', item)
  for (const item of data.habits) if (collection === 'goals' && item.goalIds.includes(row.id)) add('habits', item)
  for (const item of data.todos) if (item.source.kind !== 'none' && item.source.id === row.id) add('todos', item)
  for (const item of data.times) if (item.source.kind !== 'none' && item.source.id === row.id) add('times', item)
  return result
}
