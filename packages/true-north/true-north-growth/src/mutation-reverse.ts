/** Receipt-owned transactional reversal and post-restore invariant checks for Growth records. */
import type { EntityManager } from 'typeorm'
import { growthRecordSchema, type GrowthUndoEntry } from './database.ts'
import { GrowthDecision, rejectGrowth } from './decision.ts'
import { growthReceiptFor } from './mutation-helpers.ts'
import { decodeGrowthRecord } from './schema.ts'
import type * as T from './types.ts'

/** Transactional callbacks required to validate and apply a receipt reversal. */
export interface GrowthReversePorts {
  manager: EntityManager
  now: string
  all: <K extends T.GrowthCollection>(collection: K) => Promise<T.GrowthRecords[K][]>
  get: <K extends T.GrowthCollection>(collection: K, id: T.GrowthId) => Promise<T.GrowthRecords[K]>
  put: <K extends T.GrowthCollection>(
    collection: K,
    value: T.GrowthRecords[K],
    deleted?: boolean,
  ) => Promise<T.GrowthRecords[K]>
  repeatCycle: (ownerId: T.GrowthId, id: T.GrowthId) => Promise<{ todo: T.GrowthTodo; deleted: boolean } | null>
  validateGoal: (value: T.GrowthGoal) => Promise<void>
  validateTask: (value: T.GrowthTask) => Promise<void>
  validateTodo: (value: T.GrowthTodo) => Promise<void>
  activeGoals: (ids: T.GrowthId[]) => Promise<void>
}

async function validateReverseDeletion(
  ports: GrowthReversePorts,
  collection: T.GrowthCollection,
  id: T.GrowthId,
  deleting: ReadonlySet<T.GrowthId>,
): Promise<void> {
  if (collection === 'goals') {
    if (
      (await ports.all('goals')).some(row => row.parentId === id && !deleting.has(row.id)) ||
      (await ports.all('tasks')).some(row => row.goalId === id && !deleting.has(row.id)) ||
      (await ports.all('habits')).some(row => row.goalIds.includes(id) && !deleting.has(row.id)) ||
      (await ports.all('todos')).some(
        row => row.source.kind === 'goal' && row.source.id === id && !deleting.has(row.id),
      )
    )
      rejectGrowth('hasDependents', 'This goal acquired related records after its original command.')
  }
  if (
    collection === 'tasks' &&
    ((await ports.all('tasks')).some(row => row.parentId === id && !deleting.has(row.id)) ||
      (await ports.all('todos')).some(
        row => row.source.kind === 'task' && row.source.id === id && !deleting.has(row.id),
      ))
  )
    rejectGrowth('hasDependents', 'This task acquired related records after its original command.')
}

/**
 * Reverse only effects whose complete set of versions still matches its original receipt.
 * @param ports - Active transaction readers, writers, and domain validators.
 * @param uri - Primary resource the user reviewed.
 * @param revision - Primary resource version the user reviewed.
 * @param entries - Complete immutable before images from the original command receipt.
 * @returns a new receipt; all restored and removed record versions increase monotonically.
 */
export async function reverseGrowthMutation(
  ports: GrowthReversePorts,
  uri: string,
  revision: number,
  entries: readonly GrowthUndoEntry[],
): Promise<T.GrowthReceipt> {
  const primary = entries.find(entry => `tn://growth/${entry.collection}/${entry.id}` === uri)
  if (!primary) rejectGrowth('invalidState', 'This resource version has no reversible domain receipt.')
  const repository = ports.manager.getRepository(growthRecordSchema)
  for (const entry of entries) {
    const current = await repository.findOneBy({ id: entry.id, collection: entry.collection })
    if (!current) throw new GrowthDecision({ status: 'notFound', collection: entry.collection, id: entry.id })
    const expected = entry.id === primary.id ? revision : entry.afterRevision
    if (current.revision !== expected || current.deleted !== entry.afterDeleted) {
      if (entry.id !== primary.id)
        rejectGrowth(
          'invalidState',
          'Related cycle or hierarchy records changed after the original command; their newer effects cannot be reversed by reviewing only the primary resource.',
        )
      throw new GrowthDecision({
        status: 'conflict',
        expectedRevision: expected,
        actualRevision: current.revision,
        resource: { uri: `tn://growth/${entry.collection}/${entry.id}`, revision: current.revision },
      })
    }
  }
  const deleting = new Set(entries.filter(entry => entry.before === null).map(entry => entry.id))
  for (const entry of entries)
    if (entry.before === null) await validateReverseDeletion(ports, entry.collection, entry.id, deleting)
  for (const entry of [...entries].reverse()) {
    const current = await repository.findOneByOrFail({ id: entry.id, collection: entry.collection })
    const payload: unknown = JSON.parse(entry.before?.payload ?? current.payload)
    const value = {
      ...decodeGrowthRecord(entry.collection, payload),
      revision: current.revision + 1,
      updatedAt: ports.now,
    }
    await ports.put(entry.collection, value, entry.before?.deleted ?? true)
  }
  for (const entry of entries)
    if (entry.before && !entry.before.deleted) {
      if (entry.collection === 'goals') await ports.validateGoal(await ports.get('goals', entry.id))
      if (entry.collection === 'tasks') await ports.validateTask(await ports.get('tasks', entry.id))
      if (entry.collection === 'todos') await ports.validateTodo(await ports.get('todos', entry.id))
      if (entry.collection === 'habits') {
        const habit = await ports.get('habits', entry.id)
        if (habit.status === 'active') await ports.activeGoals(habit.goalIds)
      }
    }
  for (const entry of entries) {
    if (entry.collection === 'repeats' && entry.before && !entry.before.deleted) {
      const repeat = await ports.get('repeats', entry.id)
      if (repeat.status === 'active' && repeat.cycleTodoId) {
        const cycle = await ports.repeatCycle(repeat.id, repeat.cycleTodoId)
        if (!cycle || cycle.deleted || cycle.todo.status !== 'todo')
          rejectGrowth('cycleOwned', 'Undo requires the repeating template and its current todo to agree.')
      }
    }
    if (entry.collection === 'todos') {
      const row = await repository.findOneByOrFail({ id: entry.id, collection: 'todos' })
      const todo = decodeGrowthRecord('todos', JSON.parse(row.payload))
      if (todo.status !== 'todo' || todo.source.kind !== 'repeat') continue
      const owner = await repository.findOneBy({ id: todo.source.id, collection: 'repeats', deleted: false })
      const repeat = owner && decodeGrowthRecord('repeats', JSON.parse(owner.payload))
      const owned = repeat?.status === 'active' && repeat.cycleTodoId === todo.id
      if (owned === row.deleted)
        rejectGrowth('cycleOwned', 'Undo would separate the repeating template from its current todo.')
    }
  }
  const row = await repository.findOneByOrFail({ id: primary.id })
  return growthReceiptFor(primary.collection, decodeGrowthRecord(primary.collection, JSON.parse(row.payload)))
}
