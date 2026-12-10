/** Atomic Growth hierarchy, occurrence and focus rules over one SQLite transaction. */
import { createHash, randomUUID } from 'node:crypto'
import type { EntityManager } from 'typeorm'
import dayjs from 'dayjs'
import { brandString } from '@deepseek-ai/dsh-brand'
import { assertNever, type JsonValue } from '@deepseek-ai/dsh-util-values'
import { growthEventSchema, growthRecordSchema, type GrowthUndoEntry } from './database.ts'
import { GrowthDecision, rejectGrowth } from './decision.ts'
import { decodeGrowthRecord, validGrowthRecord } from './schema.ts'
import { parseRepeatRule } from './recurrence/parser.ts'
import { calculateNextDate } from './recurrence/next.ts'
import { isValidDate } from './recurrence/valid.ts'
import type * as T from './types.ts'

type Transition = Extract<T.GrowthCommand, { kind: 'transition' }>

/**
 * Build a stable fact identity from committed command and entity versions.
 * @param commandId - Immutable command retry identity.
 * @param collection - Owning record collection.
 * @param id - Changed record identity.
 * @param revision - Committed record version.
 * @returns an identity unchanged by delivery retries.
 */
export function growthEventIdentity(
  commandId: T.GrowthCommandId,
  collection: T.GrowthCollection,
  id: T.GrowthId,
  revision: number,
): T.GrowthEventId {
  return brandString<T.GrowthEventId>(
    createHash('sha256')
      .update(JSON.stringify([commandId, collection, id, revision]))
      .digest('hex'),
  )
}

/** Caller-owned transaction; every refusal throws before a receipt can commit. */
export class GrowthMutation {
  private readonly now = new Date().toISOString()
  private readonly changes = new Map<T.GrowthId, GrowthUndoEntry>()

  /**
   * @param manager - Writer shared by records, event facts and the eventual command receipt.
   * @param commandId - Stable identity of this reviewed operation.
   * @param catchUpBatchSize - Maximum overdue occurrences settled by one command.
   * @param unavailableCycle - Collect an unverified cycle for reporting after the transaction.
   */
  constructor(
    private readonly manager: EntityManager,
    private readonly commandId: T.GrowthCommandId,
    private readonly catchUpBatchSize: number,
    private readonly unavailableCycle: (repeatId: T.GrowthId) => void,
  ) {}

  /**
   * Apply one reviewed command inside the existing transaction.
   * @param command - Explicit domain mutation with optimistic revisions.
   * @returns its committed resource and any newly created child identities.
   */
  async apply(
    command: Exclude<T.GrowthCommand, { kind: 'reverse' | 'updateReminders' | 'syncDue' }>,
  ): Promise<T.GrowthReceipt> {
    switch (command.kind) {
      case 'createGoal':
        return this.receipt('goals', await this.createGoal(command.input))
      case 'updateGoal':
        return this.receipt('goals', await this.updateGoal(command.id, command.expectedRevision, command.input))
      case 'createTask':
        return this.receipt('tasks', await this.createTask(command.input))
      case 'updateTask':
        return this.receipt('tasks', await this.updateTask(command.id, command.expectedRevision, command.input))
      case 'createTodo':
        return this.receipt('todos', await this.createTodo(command.input, false))
      case 'updateTodo':
        return this.receipt('todos', await this.updateTodo(command.id, command.expectedRevision, command.input))
      case 'createHabit':
        return this.receipt('habits', await this.createHabit(command.input))
      case 'updateHabit':
        return this.receipt('habits', await this.updateHabit(command.id, command.expectedRevision, command.input))
      case 'createRepeat':
        return this.receipt('repeats', await this.createRepeat(command.input))
      case 'updateRepeat':
        return this.receipt('repeats', await this.updateRepeat(command.id, command.expectedRevision, command.input))
      case 'recordTime':
        return this.receipt('times', await this.createTime(command.input))
      case 'updateTime':
        return this.receipt('times', await this.updateTime(command.id, command.expectedRevision, command.input))
      case 'delete':
        return this.remove(command.collection, command.id, command.expectedRevision)
      case 'transition':
        return this.transition(command)
      case 'decompose':
        return this.decompose(command)
      case 'settleOverdue':
        return this.settleOverdue(command.today)
      default:
        return assertNever(command)
    }
  }

  /**
   * Capture the complete record effects owned by this transaction.
   * @returns original before images and final versions for later reviewed reversal.
   */
  undoEntries(): GrowthUndoEntry[] {
    return [...this.changes.values()]
  }

  /**
   * Reverse only effects whose complete set of versions still matches its original receipt.
   * @param uri - Primary resource the user reviewed.
   * @param revision - Primary resource version the user reviewed.
   * @param entries - Complete immutable before images from the original command receipt.
   * @returns a new receipt; all restored and removed record versions increase monotonically.
   */
  async reverse(uri: string, revision: number, entries: readonly GrowthUndoEntry[]): Promise<T.GrowthReceipt> {
    const primary = entries.find(entry => `tn://growth/${entry.collection}/${entry.id}` === uri)
    if (!primary) rejectGrowth('invalidState', 'This resource version has no reversible domain receipt.')
    const repository = this.manager.getRepository(growthRecordSchema)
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
      if (entry.before === null) await this.validateReverseDeletion(entry.collection, entry.id, deleting)
    for (const entry of [...entries].reverse()) {
      const current = await repository.findOneByOrFail({ id: entry.id, collection: entry.collection })
      const payload: unknown = JSON.parse(entry.before?.payload ?? current.payload)
      const value = {
        ...decodeGrowthRecord(entry.collection, payload),
        revision: current.revision + 1,
        updatedAt: this.now,
      }
      await this.put(entry.collection, value, entry.before?.deleted ?? true)
    }
    for (const entry of entries)
      if (entry.before && !entry.before.deleted) {
        if (entry.collection === 'goals') await this.validateGoal(await this.get('goals', entry.id))
        if (entry.collection === 'tasks') await this.validateTask(await this.get('tasks', entry.id))
        if (entry.collection === 'todos') await this.validateTodo(await this.get('todos', entry.id))
        if (entry.collection === 'habits') {
          const habit = await this.get('habits', entry.id)
          if (habit.status === 'active') await this.activeGoals(habit.goalIds)
        }
      }
    for (const entry of entries) {
      if (entry.collection === 'repeats' && entry.before && !entry.before.deleted) {
        const repeat = await this.get('repeats', entry.id)
        if (repeat.status === 'active' && repeat.cycleTodoId) {
          const cycle = await this.repeatCycle(repeat.id, repeat.cycleTodoId)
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
    return this.receipt(primary.collection, decodeGrowthRecord(primary.collection, JSON.parse(row.payload)))
  }

  private async validateReverseDeletion(
    collection: T.GrowthCollection,
    id: T.GrowthId,
    deleting: ReadonlySet<T.GrowthId>,
  ): Promise<void> {
    if (collection === 'goals') {
      if (
        (await this.all('goals')).some(row => row.parentId === id && !deleting.has(row.id)) ||
        (await this.all('tasks')).some(row => row.goalId === id && !deleting.has(row.id)) ||
        (await this.all('habits')).some(row => row.goalIds.includes(id) && !deleting.has(row.id)) ||
        (await this.all('todos')).some(
          row => row.source.kind === 'goal' && row.source.id === id && !deleting.has(row.id),
        )
      )
        rejectGrowth('hasDependents', 'This goal acquired related records after its original command.')
    }
    if (
      collection === 'tasks' &&
      ((await this.all('tasks')).some(row => row.parentId === id && !deleting.has(row.id)) ||
        (await this.all('todos')).some(
          row => row.source.kind === 'task' && row.source.id === id && !deleting.has(row.id),
        ))
    )
      rejectGrowth('hasDependents', 'This task acquired related records after its original command.')
  }

  private metadata(): T.GrowthRecord {
    return { id: brandString<T.GrowthId>(randomUUID()), revision: 1, createdAt: this.now, updatedAt: this.now }
  }
  private changed<R extends T.GrowthRecord>(row: R): R {
    return { ...row, revision: row.revision + 1, updatedAt: this.now }
  }
  private receipt<K extends T.GrowthCollection>(collection: K, row: T.GrowthRecords[K]): T.GrowthReceipt {
    return {
      status: 'applied',
      resource: { uri: `tn://growth/${collection}/${row.id}`, revision: row.revision },
      output: { id: row.id, ...('name' in row ? { name: row.name } : {}) },
    }
  }
  private async all<K extends T.GrowthCollection>(collection: K): Promise<T.GrowthRecords[K][]> {
    const rows = await this.manager.getRepository(growthRecordSchema).findBy({ collection, deleted: false })
    return rows.map(row => decodeGrowthRecord(collection, JSON.parse(row.payload)))
  }
  private async get<K extends T.GrowthCollection>(
    collection: K,
    id: T.GrowthId,
    expectedRevision?: number,
  ): Promise<T.GrowthRecords[K]> {
    const row = await this.manager.getRepository(growthRecordSchema).findOneBy({ id, collection, deleted: false })
    if (!row) throw new GrowthDecision({ status: 'notFound', collection, id })
    const value = decodeGrowthRecord(collection, JSON.parse(row.payload))
    if (value.id !== row.id || value.revision !== row.revision)
      throw new Error('Growth stored metadata differs from its record')
    if (expectedRevision !== undefined && row.revision !== expectedRevision)
      throw new GrowthDecision({ status: 'conflict', expectedRevision, actualRevision: row.revision })
    return value
  }
  private async repeatCycle(
    ownerId: T.GrowthId,
    id: T.GrowthId,
  ): Promise<{ todo: T.GrowthTodo; deleted: boolean } | null> {
    const row = await this.manager.getRepository(growthRecordSchema).findOneBy({ id, collection: 'todos' })
    if (!row) return null
    const todo = decodeGrowthRecord('todos', JSON.parse(row.payload))
    if (todo.id !== row.id || todo.revision !== row.revision)
      throw new Error('Growth stored metadata differs from its record')
    return todo.source.kind === 'repeat' && todo.source.id === ownerId ? { todo, deleted: row.deleted } : null
  }
  private async put<K extends T.GrowthCollection>(
    collection: K,
    value: T.GrowthRecords[K],
    deleted = false,
    occurredAt = this.now,
  ): Promise<T.GrowthRecords[K]> {
    if (!validGrowthRecord(collection, value))
      rejectGrowth('invalidInput', `Invalid ${collection} fields, date, priority or recurrence.`)
    const repository = this.manager.getRepository(growthRecordSchema)
    const previous = await repository.findOneBy({ id: value.id, collection })
    const earlier = this.changes.get(value.id)
    this.changes.set(value.id, {
      id: value.id,
      collection,
      before: earlier
        ? earlier.before
        : previous
          ? { payload: previous.payload, deleted: previous.deleted, revision: previous.revision }
          : null,
      afterRevision: value.revision,
      afterDeleted: deleted,
    })
    await repository.save({
      id: value.id,
      collection,
      revision: value.revision,
      payload: JSON.stringify(value),
      deleted,
    })
    const kinds = {
      todos: 'todoUpdated',
      goals: 'goalChanged',
      tasks: 'taskChanged',
      habits: 'habitChanged',
      repeats: 'repeatChanged',
      times: 'timeChanged',
    } as const
    let kind: T.GrowthDomainEvent['kind']
    if (collection === 'todos') {
      const todo = value as T.GrowthTodo
      const previousStatus = previous ? decodeGrowthRecord('todos', JSON.parse(previous.payload)).status : undefined
      kind = deleted
        ? 'todoDeleted'
        : value.revision === 1
          ? 'todoCreated'
          : todo.status === 'done' && previousStatus !== 'done'
            ? 'todoCompleted'
            : 'todoUpdated'
    } else kind = kinds[collection]
    const record: T.GrowthRecords[T.GrowthCollection] = value
    const event: T.GrowthDomainEvent = {
      id: growthEventIdentity(this.commandId, collection, value.id, value.revision),
      commandId: this.commandId,
      collection,
      recordId: value.id,
      revision: value.revision,
      kind,
      title: 'name' in record ? record.name : record.notes,
      resource: { uri: `tn://growth/${collection}/${value.id}`, revision: String(value.revision) },
      occurredAt,
      values: JSON.parse(JSON.stringify(value)) as Record<string, JsonValue>,
    }
    await this.manager.getRepository(growthEventSchema).insert({ id: event.id, payload: JSON.stringify(event) })
    return value
  }
  private bounds(input: Partial<T.GrowthBounds>, parent?: T.GrowthBounds): T.GrowthBounds {
    const normalized = (value: string | null | undefined): string | null => {
      if (value == null) return null
      const date = new Date(value)
      if (!Number.isFinite(date.getTime())) rejectGrowth('invalidInput', 'Use a valid date for the planned range.')
      return date.toISOString()
    }
    return {
      name: input.name?.trim() ?? '',
      description: input.description ?? '',
      importance: input.importance ?? parent?.importance ?? 3,
      difficulty: input.difficulty ?? parent?.difficulty ?? 2,
      startAt: normalized(input.startAt === undefined ? parent?.startAt : input.startAt),
      endAt: normalized(input.endAt === undefined ? parent?.endAt : input.endAt),
    }
  }
  private within(child: T.GrowthBounds, parent?: T.GrowthBounds): void {
    if (child.startAt && child.endAt && child.startAt > child.endAt)
      rejectGrowth('parentBounds', 'Planned end must not precede its start.')
    if (!parent) return
    if (child.importance > parent.importance || child.difficulty > parent.difficulty)
      rejectGrowth('parentBounds', 'Child importance and difficulty must not exceed their parent.')
    if (
      (parent.startAt && child.startAt && child.startAt < parent.startAt) ||
      (parent.endAt && child.endAt && child.endAt > parent.endAt)
    )
      rejectGrowth('parentBounds', 'Child planned dates must stay within their parent range.')
  }
  private async parentCycle(collection: 'goals' | 'tasks', id: T.GrowthId, parentId: T.GrowthId | null): Promise<void> {
    const visited = new Set<T.GrowthId>([id])
    while (parentId) {
      if (visited.has(parentId)) rejectGrowth('parentCycle', 'A record cannot become its own ancestor.')
      visited.add(parentId)
      parentId = (await this.get(collection, parentId)).parentId
    }
  }
  private async validateGoal(value: T.GrowthGoal): Promise<void> {
    await this.parentCycle('goals', value.id, value.parentId)
    const parent = value.parentId ? await this.get('goals', value.parentId) : undefined
    if (!parent && value.type !== 'vision') rejectGrowth('goalType', 'A top-level goal must be a vision.')
    if (parent?.type === 'result' && value.type !== 'result')
      rejectGrowth('goalType', 'A result goal can only contain result goals.')
    this.within(value, parent)
    for (const child of await this.all('goals'))
      if (child.parentId === value.id) {
        if (value.type === 'result' && child.type !== 'result')
          rejectGrowth('goalType', 'Change existing child visions before converting this goal to a result.')
        this.within(child, value)
      }
    for (const task of await this.all('tasks')) if (task.goalId === value.id) this.within(task, value)
  }
  private async createGoal(input: T.GrowthGoalInput): Promise<T.GrowthGoal> {
    const parent = input.parentId ? await this.get('goals', input.parentId) : undefined
    const value: T.GrowthGoal = {
      ...this.metadata(),
      ...this.bounds(input, parent),
      type: input.type,
      parentId: input.parentId ?? null,
      status: 'todo',
      doneAt: null,
      abandonedAt: null,
    }
    await this.validateGoal(value)
    return this.put('goals', value)
  }
  private async updateGoal(id: T.GrowthId, revision: number, input: Partial<T.GrowthGoalInput>): Promise<T.GrowthGoal> {
    const current = await this.get('goals', id, revision)
    const value = { ...this.changed(current), ...input, ...this.bounds({ ...current, ...input }) }
    await this.validateGoal(value)
    return this.put('goals', value)
  }
  private async validateTask(value: T.GrowthTask): Promise<void> {
    const parentId = value.parentId ?? value.goalId
    if (!parentId || Boolean(value.parentId) === Boolean(value.goalId))
      rejectGrowth('parentRequired', 'A task requires exactly one direct parent: a goal or another task.')
    await this.parentCycle('tasks', value.id, value.parentId)
    const parent = value.parentId ? await this.get('tasks', parentId) : await this.get('goals', parentId)
    this.within(value, parent)
    for (const child of await this.all('tasks')) if (child.parentId === value.id) this.within(child, value)
  }
  private async createTask(input: T.GrowthTaskInput): Promise<T.GrowthTask> {
    const parent = input.parentId
      ? await this.get('tasks', input.parentId)
      : input.goalId
        ? await this.get('goals', input.goalId)
        : undefined
    const value: T.GrowthTask = {
      ...this.metadata(),
      ...this.bounds(input, parent),
      parentId: input.parentId ?? null,
      goalId: input.goalId ?? null,
      status: 'todo',
      tags: input.tags ?? [],
      estimateSeconds: input.estimateSeconds ?? null,
      urgency: input.urgency ?? null,
      doneAt: null,
      abandonedAt: null,
      reminder: input.reminder ?? null,
    }
    await this.validateTask(value)
    return this.put('tasks', value)
  }
  private async updateTask(id: T.GrowthId, revision: number, input: Partial<T.GrowthTaskInput>): Promise<T.GrowthTask> {
    const current = await this.get('tasks', id, revision)
    const value = { ...this.changed(current), ...input, ...this.bounds({ ...current, ...input }) }
    await this.validateTask(value)
    return this.put('tasks', value)
  }
  private async validateTodo(value: T.GrowthTodo): Promise<void> {
    if (value.planStartTime > value.planEndTime)
      rejectGrowth('invalidTime', 'Todo planned end time must not precede its start time.')
    if (value.source.kind === 'goal' || value.source.kind === 'task') {
      const parent = await this.get(value.source.kind === 'goal' ? 'goals' : 'tasks', value.source.id)
      if (
        (parent.startAt && value.planDate < parent.startAt.slice(0, 10)) ||
        (parent.endAt && value.planDate > parent.endAt.slice(0, 10)) ||
        (value.importance !== null && value.importance > parent.importance)
      )
        rejectGrowth('parentBounds', 'Todo date and importance must stay within its source parent bounds.')
    }
  }
  private async createTodo(input: T.GrowthTodoInput, system: boolean): Promise<T.GrowthTodo> {
    const source = input.source ?? { kind: 'none' }
    if (!system && (source.kind === 'habit' || source.kind === 'repeat'))
      rejectGrowth('immutableSource', 'Habit and repeat occurrences are created through their owning operation.')
    const value: T.GrowthTodo = {
      ...this.metadata(),
      name: input.name.trim(),
      description: input.description ?? '',
      status: 'todo',
      planDate: input.planDate,
      planStartTime: input.planStartTime ?? '09:00',
      planEndTime: input.planEndTime ?? input.planStartTime ?? '09:00',
      importance: input.importance ?? null,
      urgency: input.urgency ?? null,
      source,
      doneAt: null,
      abandonedAt: null,
      reminder: input.reminder ?? null,
    }
    await this.validateTodo(value)
    return this.put('todos', value)
  }
  private async updateTodo(id: T.GrowthId, revision: number, input: Partial<T.GrowthTodoInput>): Promise<T.GrowthTodo> {
    const current = await this.get('todos', id, revision)
    if (
      input.source !== undefined &&
      JSON.stringify(input.source) !== JSON.stringify(current.source) &&
      (current.source.kind !== 'none' || (input.source.kind !== 'none' && input.source.kind !== 'goal'))
    )
      rejectGrowth('immutableSource', 'Only an independent todo can acquire a manually selected goal source.')
    const value = { ...this.changed(current), ...input, name: input.name?.trim() ?? current.name }
    await this.validateTodo(value)
    return this.put('todos', value)
  }
  private schedule(rule: T.GrowthRepeatRule, currentDate?: string, occurrenceCount = 0): T.GrowthSchedule {
    const parsed = parseRepeatRule(rule)
    if (!parsed.ok) rejectGrowth('invalidRepeat', parsed.issues.map(issue => issue.message).join(' '))
    let selected = currentDate && currentDate >= rule.repeatStartDate ? currentDate : rule.repeatStartDate
    if (rule.repeatMode !== 'none') {
      const valid = isValidDate(dayjs(selected), parsed.value)
      if (!valid.ok) rejectGrowth('invalidRepeat', valid.issues.map(issue => issue.message).join(' '))
      if (!valid.value) {
        const next = calculateNextDate(dayjs(selected).subtract(1, 'day'), parsed.value)
        if (!next.ok || !next.value) rejectGrowth('invalidRepeat', 'The recurrence has no valid first occurrence.')
        selected = next.value.format('YYYY-MM-DD')
      }
    }
    if (rule.repeatEndMode === 'toDate' && selected > rule.repeatEndDate)
      rejectGrowth('invalidRepeat', 'The occurrence is later than the recurrence end date.')
    return { rule: parsed.value, currentDate: selected, occurrenceCount }
  }
  private async activeGoals(ids: T.GrowthId[]): Promise<void> {
    if (!ids.length) rejectGrowth('goalRequired', 'A habit must attach to at least one active goal.')
    for (const id of ids) {
      const goal = await this.get('goals', id)
      if (goal.status !== 'todo' && goal.status !== 'doing')
        rejectGrowth('goalRequired', `Goal ${goal.name} is not active.`)
    }
  }
  private async cycle(owner: T.GrowthHabit | T.GrowthRepeat, kind: 'habit' | 'repeat'): Promise<void> {
    if (owner.cycleTodoId || owner.status !== 'active') return
    if (
      owner.schedule.rule.repeatEndMode === 'forTimes' &&
      owner.schedule.occurrenceCount >= owner.schedule.rule.repeatTimes
    ) {
      owner.status = kind === 'habit' ? 'completed' : 'ended'
      if ('doneAt' in owner) owner.doneAt = this.now
      return
    }
    const todo = await this.createTodo(
      {
        name: owner.name,
        description: owner.description,
        importance: owner.importance,
        planDate: owner.schedule.currentDate,
        source: { kind, id: owner.id },
        ...('planStartTime' in owner
          ? {
            planStartTime: owner.planStartTime,
            planEndTime: owner.planEndTime,
            urgency: owner.urgency,
            reminder: owner.reminder,
          }
          : {}),
      },
      true,
    )
    owner.cycleTodoId = todo.id
    owner.schedule = { ...owner.schedule, occurrenceCount: owner.schedule.occurrenceCount + 1 }
  }
  private async createHabit(input: T.GrowthHabitInput): Promise<T.GrowthHabit> {
    await this.activeGoals(input.goalIds)
    const value: T.GrowthHabit = {
      ...this.metadata(),
      name: input.name.trim(),
      description: input.description ?? '',
      importance: input.importance ?? 3,
      difficulty: input.difficulty ?? 2,
      tags: input.tags ?? [],
      goalIds: [...new Set(input.goalIds)],
      status: 'active',
      schedule: this.schedule(input.rule),
      cycleTodoId: null,
      currentStreak: 0,
      longestStreak: 0,
      completedCount: 0,
      doneAt: null,
      abandonedAt: null,
      reminder: input.reminder ?? null,
    }
    await this.cycle(value, 'habit')
    return this.put('habits', value)
  }
  private async updateHabit(
    id: T.GrowthId,
    revision: number,
    input: Partial<T.GrowthHabitInput>,
  ): Promise<T.GrowthHabit> {
    const current = await this.get('habits', id, revision)
    if (input.goalIds !== undefined) await this.activeGoals(input.goalIds)
    const { rule, ...fields } = input
    const value = {
      ...this.changed(current),
      ...fields,
      name: fields.name?.trim() ?? current.name,
      schedule: rule
        ? this.schedule(rule, current.schedule.currentDate, current.schedule.occurrenceCount)
        : current.schedule,
    }
    await this.cycle(value, 'habit')
    return this.put('habits', value)
  }
  private async createRepeat(input: T.GrowthRepeatInput): Promise<T.GrowthRepeat> {
    const value: T.GrowthRepeat = {
      ...this.metadata(),
      name: input.name.trim(),
      description: input.description ?? '',
      importance: input.importance ?? null,
      urgency: input.urgency ?? null,
      planStartTime: input.planStartTime ?? '09:00',
      planEndTime: input.planEndTime ?? input.planStartTime ?? '09:00',
      status: 'active',
      schedule: this.schedule(input.rule),
      cycleTodoId: null,
      abandonedAt: null,
      reminder: input.reminder ?? null,
    }
    await this.cycle(value, 'repeat')
    return this.put('repeats', value)
  }
  private async updateRepeat(
    id: T.GrowthId,
    revision: number,
    input: Partial<T.GrowthRepeatInput>,
  ): Promise<T.GrowthRepeat> {
    const current = await this.get('repeats', id, revision),
      { rule, ...fields } = input
    const value = {
      ...this.changed(current),
      ...fields,
      name: fields.name?.trim() ?? current.name,
      schedule: rule
        ? this.schedule(rule, current.schedule.currentDate, current.schedule.occurrenceCount)
        : current.schedule,
    }
    if (value.cycleTodoId) {
      const todo = await this.get('todos', value.cycleTodoId)
      if (todo.status === 'todo')
        await this.put('todos', {
          ...this.changed(todo),
          name: value.name,
          description: value.description,
          planDate: value.schedule.currentDate,
          planStartTime: value.planStartTime,
          planEndTime: value.planEndTime,
          importance: value.importance,
          urgency: value.urgency,
          reminder: value.reminder,
        })
    }
    await this.cycle(value, 'repeat')
    return this.put('repeats', value)
  }
  private async validateTime(value: T.GrowthTime, existingSource = false): Promise<void> {
    if (value.endAt < value.startAt || !Number.isInteger(value.durationSeconds) || value.durationSeconds <= 0)
      rejectGrowth(
        'invalidTime',
        'Focus duration must be positive integer seconds and its end cannot precede its start.',
      )
    if (existingSource) return
    if (value.source.kind === 'task') await this.get('tasks', value.source.id)
    if (value.source.kind === 'todo') {
      const todo = await this.get('todos', value.source.id)
      if (todo.status !== 'todo' || todo.planStartTime === todo.planEndTime)
        rejectGrowth('invalidTime', 'Focus can attach only to an unfinished todo with a planned time range.')
    }
  }
  private async createTime(input: T.GrowthTimeInput): Promise<T.GrowthTime> {
    const value = { ...this.metadata(), ...input }
    await this.validateTime(value)
    return this.put('times', value)
  }
  private async updateTime(id: T.GrowthId, revision: number, input: Partial<T.GrowthTimeInput>): Promise<T.GrowthTime> {
    const current = await this.get('times', id, revision)
    const value = { ...this.changed(current), ...input }
    await this.validateTime(value, JSON.stringify(value.source) === JSON.stringify(current.source))
    return this.put('times', value)
  }
  private async remove(collection: T.GrowthCollection, id: T.GrowthId, revision: number): Promise<T.GrowthReceipt> {
    const value = await this.get(collection, id, revision)
    if (collection === 'goals') {
      if (
        (await this.all('goals')).some(row => row.parentId === id) ||
        (await this.all('tasks')).some(row => row.goalId === id) ||
        (await this.all('habits')).some(row => row.goalIds.includes(id)) ||
        (await this.all('todos')).some(row => row.source.kind === 'goal' && row.source.id === id)
      )
        rejectGrowth('hasDependents', 'Remove child goals, attached tasks, habits and todos before deleting this goal.')
    }
    if (collection === 'tasks') {
      if (
        (await this.all('tasks')).some(row => row.parentId === id) ||
        (await this.all('todos')).some(row => row.source.kind === 'task' && row.source.id === id)
      )
        rejectGrowth('hasDependents', 'Remove child tasks and attached todos before deleting this task.')
    }
    let repeat: T.GrowthRepeat | undefined
    if (collection === 'todos') {
      const todo = value as T.GrowthTodo
      if (todo.source.kind === 'habit')
        rejectGrowth('cycleOwned', 'End the habit rather than deleting its individual occurrence.')
      if (todo.status === 'todo' && todo.source.kind === 'repeat') {
        repeat = await this.get('repeats', todo.source.id)
        if (repeat.status !== 'active' || repeat.cycleTodoId !== todo.id)
          rejectGrowth('cycleOwned', 'Only the active template occurrence can be deleted.')
      }
    }
    if (collection === 'habits') {
      const owner = value as T.GrowthHabit
      if (owner.cycleTodoId) {
        const todo = await this.get('todos', owner.cycleTodoId)
        if (todo.status === 'todo')
          await this.put('todos', { ...this.changed(todo), status: 'abandoned', abandonedAt: this.now })
      }
    }
    if (collection === 'repeats') {
      const owner = value as T.GrowthRepeat
      if (owner.cycleTodoId) {
        const cycle = await this.repeatCycle(owner.id, owner.cycleTodoId)
        if (!cycle) rejectGrowth('cycleOwned', 'The current todo does not belong to this repeating template.')
        if (!cycle.deleted && cycle.todo.status === 'todo')
          await this.put('todos', { ...this.changed(cycle.todo), source: { kind: 'none' } })
      }
    }
    const deleted = this.changed(value)
    await this.put(collection, deleted, true)
    if (repeat) await this.advanceRepeat(repeat)
    return this.receipt(collection, deleted)
  }
  private async transition(command: Transition): Promise<T.GrowthReceipt> {
    if (command.doneAt !== undefined && (command.collection !== 'todos' || command.action !== 'complete'))
      rejectGrowth('invalidInput', 'An explicit completion instant is only available when completing a todo.')
    const { collection, id, expectedRevision, action } = command
    switch (collection) {
      case 'todos': {
        const todo = await this.get('todos', id, expectedRevision)
        return this.receipt('todos', await this.settleTodo(todo, action, command.doneAt))
      }
      case 'goals':
      case 'tasks': {
        const current = await this.get(collection, id, expectedRevision),
          value = this.changed(current)
        if (action === 'complete' || action === 'abandon') {
          if (value.status !== 'todo' && value.status !== 'doing')
            rejectGrowth('invalidState', 'Only active goals or tasks can be completed or abandoned.')
          value.status = action === 'complete' ? 'done' : 'abandoned'
          value.doneAt = action === 'complete' ? this.now : null
          value.abandonedAt = action === 'abandon' ? this.now : null
        } else if (action === 'restore') {
          if (value.status !== 'done' && value.status !== 'abandoned')
            rejectGrowth('invalidState', 'Only finished goals or tasks can be restored.')
          value.status = 'todo'
          value.doneAt = null
          value.abandonedAt = null
        } else if (collection === 'tasks' && action === 'start' && value.status === 'todo') value.status = 'doing'
        else if (collection === 'tasks' && action === 'pause' && value.status === 'doing') value.status = 'todo'
        else rejectGrowth('invalidState', 'This lifecycle action is unavailable for the current goal or task state.')
        await this.put(collection, value)
        return this.receipt(collection, value)
      }
      case 'habits': {
        const current = await this.get('habits', id, expectedRevision),
          value = this.changed(current)
        if (action === 'pause' && value.status === 'active') value.status = 'paused'
        else if (
          (action === 'activate' || action === 'restore') &&
          (value.status === 'paused' || value.status === 'abandoned')
        ) {
          await this.activeGoals(value.goalIds)
          value.status = 'active'
          value.abandonedAt = null
          await this.cycle(value, 'habit')
        } else if (action === 'abandon' && (value.status === 'active' || value.status === 'paused')) {
          value.status = 'abandoned'
          value.abandonedAt = this.now
          await this.abandonCycle(value)
        } else rejectGrowth('invalidState', 'This lifecycle action is unavailable for the current habit state.')
        await this.put('habits', value)
        return this.receipt('habits', value)
      }
      case 'repeats': {
        const current = await this.get('repeats', id, expectedRevision),
          value = this.changed(current)
        if ((action === 'abandon' || action === 'complete') && value.status === 'active') {
          value.status = action === 'abandon' ? 'abandoned' : 'ended'
          value.abandonedAt = action === 'abandon' ? this.now : null
          await this.abandonCycle(value)
        } else if ((action === 'restore' || action === 'activate') && value.status !== 'active') {
          value.status = 'active'
          value.abandonedAt = null
          await this.cycle(value, 'repeat')
        } else rejectGrowth('invalidState', 'This lifecycle action is unavailable for the current repeat state.')
        await this.put('repeats', value)
        return this.receipt('repeats', value)
      }
      default:
        return assertNever(collection)
    }
  }
  private async abandonCycle(owner: T.GrowthHabit | T.GrowthRepeat): Promise<void> {
    if (!owner.cycleTodoId) return
    const todo = await this.get('todos', owner.cycleTodoId)
    if (todo.status === 'todo')
      await this.put('todos', { ...this.changed(todo), status: 'abandoned', abandonedAt: this.now })
    owner.cycleTodoId = null
  }
  private async settleTodo(todo: T.GrowthTodo, action: Transition['action'], doneAt = this.now): Promise<T.GrowthTodo> {
    const source = todo.source
    if (action === 'restore') {
      if (source.kind === 'habit' || source.kind === 'repeat')
        rejectGrowth('cycleOwned', 'Recurring occurrence history cannot be reopened. Continue its owner cycle.')
      if (todo.status === 'todo') rejectGrowth('invalidState', 'The todo is already open.')
      return this.put('todos', { ...this.changed(todo), status: 'todo', doneAt: null, abandonedAt: null })
    }
    if (todo.status !== 'todo' || !['complete', 'abandon', 'miss'].includes(action))
      rejectGrowth('invalidState', 'Only an open todo can be completed or missed.')
    if (source.kind === 'habit' || source.kind === 'repeat') {
      const owner = await this.get(source.kind === 'habit' ? 'habits' : 'repeats', source.id)
      if (owner.status !== 'active' || owner.cycleTodoId !== todo.id)
        rejectGrowth('cycleOwned', 'Only the active owner occurrence can be settled.')
    }
    const value = await this.put(
      'todos',
      {
        ...this.changed(todo),
        status: action === 'complete' ? 'done' : 'abandoned',
        doneAt: action === 'complete' ? doneAt : null,
        abandonedAt: action === 'complete' ? null : this.now,
      },
      false,
      action === 'complete' ? doneAt : this.now,
    )
    if (source.kind === 'habit' || source.kind === 'repeat')
      await this.advance(source.kind, source.id, action === 'complete')
    return value
  }
  private async advance(kind: 'habit' | 'repeat', id: T.GrowthId, completed: boolean): Promise<void> {
    if (kind === 'habit') {
      const value = this.changed(await this.get('habits', id))
      value.cycleTodoId = null
      value.currentStreak = completed ? value.currentStreak + 1 : 0
      value.longestStreak = Math.max(value.longestStreak, value.currentStreak)
      value.completedCount += completed ? 1 : 0
      if (this.advanceSchedule(value.schedule)) await this.cycle(value, 'habit')
      else {
        value.status = 'completed'
        value.doneAt = this.now
      }
      await this.put('habits', value)
    } else await this.advanceRepeat(await this.get('repeats', id))
  }
  private async advanceRepeat(repeat: T.GrowthRepeat): Promise<void> {
    const value = this.changed(repeat)
    value.cycleTodoId = null
    if (this.advanceSchedule(value.schedule)) await this.cycle(value, 'repeat')
    else value.status = 'ended'
    await this.put('repeats', value)
  }
  private advanceSchedule(schedule: T.GrowthSchedule): boolean {
    const rule = schedule.rule
    if (rule.repeatEndMode === 'forTimes' && schedule.occurrenceCount >= rule.repeatTimes) return false
    if (rule.repeatEndMode === 'toDate' && schedule.currentDate >= rule.repeatEndDate) return false
    const next = calculateNextDate(dayjs(schedule.currentDate), rule)
    if (!next.ok) rejectGrowth('invalidRepeat', next.issues.map(issue => issue.message).join(' '))
    if (!next.value) return false
    const selected = next.value.format('YYYY-MM-DD')
    if (selected <= schedule.currentDate) rejectGrowth('invalidRepeat', 'A recurrence must advance its date cursor.')
    if (rule.repeatEndMode === 'toDate' && selected > rule.repeatEndDate) return false
    schedule.currentDate = selected
    return true
  }
  private async decompose(command: Extract<T.GrowthCommand, { kind: 'decompose' }>): Promise<T.GrowthReceipt> {
    const [firstChild, ...remaining] = command.children
    if (!firstChild) rejectGrowth('invalidInput', 'Select at least one decomposition item to confirm.')
    const { parent } = command,
      collection = parent.kind === 'goal' ? 'goals' : 'tasks'
    const original = await this.get(collection, parent.id, parent.expectedRevision)
    type Created = { collection: T.GrowthCollection; value: T.GrowthRecords[T.GrowthCollection] }
    const create = async (child: T.GrowthDecomposeChild): Promise<Created> => {
      switch (child.kind) {
        case 'goal': {
          if (parent.kind !== 'goal') rejectGrowth('parentRequired', 'A task decomposition cannot create a goal.')
          return { collection: 'goals', value: await this.createGoal({ ...child.input, parentId: parent.id }) }
        }
        case 'task': {
          return {
            collection: 'tasks',
            value: await this.createTask({
              ...child.input,
              ...(parent.kind === 'goal' ? { goalId: parent.id } : { parentId: parent.id }),
            }),
          }
        }
        case 'todo': {
          return {
            collection: 'todos',
            value: await this.createTodo(
              {
                ...child.input,
                importance: child.input.importance ?? original.importance,
                source: { kind: parent.kind, id: parent.id },
              },
              true,
            ),
          }
        }
        case 'habit': {
          if (parent.kind !== 'goal') rejectGrowth('goalRequired', 'A task decomposition cannot create a habit.')
          const importance = child.input.importance ?? original.importance,
            difficulty = child.input.difficulty ?? original.difficulty
          if (
            importance > original.importance ||
            difficulty > original.difficulty ||
            (original.startAt && child.input.rule.repeatStartDate < original.startAt.slice(0, 10)) ||
            (original.endAt && child.input.rule.repeatStartDate > original.endAt.slice(0, 10))
          )
            rejectGrowth(
              'parentBounds',
              'Habit decomposition must stay within the reviewed goal priority and planned date range.',
            )
          return {
            collection: 'habits',
            value: await this.createHabit({ ...child.input, importance, difficulty, goalIds: [parent.id] }),
          }
        }
        default:
          assertNever(child)
      }
    }
    const created: [Created, ...Created[]] = [await create(firstChild)]
    for (const child of remaining) created.push(await create(child))
    const [first] = created
    const receipt = this.receipt(first.collection, first.value)
    receipt.output.createdIds = created.map(item => item.value.id)
    return receipt
  }
  private async settleOverdue(today: string): Promise<T.GrowthReceipt> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(today) || dayjs(today).format('YYYY-MM-DD') !== today)
      rejectGrowth('invalidInput', 'Use a valid YYYY-MM-DD settlement date.')
    let affected = 0
    while (affected < this.catchUpBatchSize) {
      const todos = await this.all('todos'),
        habits = await this.all('habits'),
        repeats = await this.all('repeats')
      const pending = todos
        .filter(todo => todo.status === 'todo' && todo.planDate < today)
        .find((todo) => {
          const source = todo.source
          return (
            (source.kind === 'habit' &&
              habits.some(
                owner => owner.id === source.id && owner.status === 'active' && owner.cycleTodoId === todo.id,
              )) ||
            (source.kind === 'repeat' &&
              repeats.some(
                owner => owner.id === source.id && owner.status === 'active' && owner.cycleTodoId === todo.id,
              ))
          )
        })
      if (pending) await this.settleTodo(pending, 'miss')
      else if (!(await this.recoverDeletedRepeat(todos, repeats))) break
      affected++
    }
    return {
      status: 'applied',
      resource: { uri: `tn://growth/settlement/${today}`, revision: 1 },
      output: { id: brandString<T.GrowthId>(`settlement-${today}`), affected },
    }
  }
  private async recoverDeletedRepeat(
    todos: readonly T.GrowthTodo[],
    repeats: readonly T.GrowthRepeat[],
  ): Promise<boolean> {
    const live = new Map(todos.map(todo => [todo.id, todo]))
    for (const repeat of repeats) {
      if (repeat.status !== 'active') continue
      if (repeat.cycleTodoId) {
        const current = live.get(repeat.cycleTodoId)
        if (current?.status === 'todo' && current.source.kind === 'repeat' && current.source.id === repeat.id) continue
        const cycle = await this.repeatCycle(repeat.id, repeat.cycleTodoId)
        if (cycle?.deleted && cycle.todo.status === 'todo') {
          await this.advanceRepeat(repeat)
          return true
        }
      }
      this.unavailableCycle(repeat.id)
    }
    return false
  }
}
