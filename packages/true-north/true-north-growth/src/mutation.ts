/** Atomic Growth hierarchy, occurrence and focus rules over one SQLite transaction. */
import { weeklyProgress } from './weekly.ts'
import { growthCalendar } from './reminders.ts'
import { randomUUID } from 'node:crypto'
import type { EntityManager } from 'typeorm'
import dayjs from 'dayjs'
import { brandString } from '@deepseek-ai/dsh-brand'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { growthEventSchema, growthRecordSchema, type GrowthUndoEntry } from './database.ts'
import { GrowthDecision, rejectGrowth } from './decision.ts'
import {
  advanceGrowthSchedule,
  assertWithinGrowthBounds,
  buildGrowthSchedule,
  createGrowthDomainEvent,
  growthEventIdentity,
  growthReceiptFor,
  normalizeGrowthBounds,
} from './mutation-helpers.ts'
import { reverseGrowthMutation } from './mutation-reverse.ts'
import { decodeGrowthRecord, validGrowthRecord } from './schema.ts'
import type * as T from './types.ts'

export { growthEventIdentity }

type Transition = Extract<T.GrowthCommand, { kind: 'transition' }>

/** Caller-owned transaction; every refusal throws before a receipt can commit. */
export class GrowthMutation {
  private readonly now = new Date().toISOString()
  private readonly changes = new Map<T.GrowthId, GrowthUndoEntry>()

  /**
   * @param manager - Writer shared by records, event facts and the eventual command receipt.
   * @param commandId - Stable identity of this reviewed operation.
   * @param catchUpBatchSize - Maximum overdue occurrences settled by one command.
   * @param timeZone - Calendar zone for completion dates.
   * @param unavailableCycle - Collect an unverified cycle for reporting after the transaction.
   */
  constructor(
    private readonly manager: EntityManager,
    private readonly commandId: T.GrowthCommandId,
    private readonly catchUpBatchSize: number,
    private readonly unavailableCycle: (repeatId: T.GrowthId) => void,
    private readonly timeZone: string,
  ) {}

  /**
   * Apply one reviewed command inside the existing transaction.
   * @param command - Explicit domain mutation with optimistic revisions.
   * @returns its committed resource and any newly created child identities.
   */
  async apply(
    command: Exclude<T.GrowthCommand, { kind: 'reverse' | 'updateReminders' | 'updateAgenda' | 'syncDue' }>,
  ): Promise<T.GrowthReceipt> {
    switch (command.kind) {
      case 'createGoal':
        return growthReceiptFor('goals', await this.createGoal(command.input))
      case 'updateGoal':
        return growthReceiptFor('goals', await this.updateGoal(command.id, command.expectedRevision, command.input))
      case 'createTask':
        return growthReceiptFor('tasks', await this.createTask(command.input))
      case 'updateTask':
        return growthReceiptFor('tasks', await this.updateTask(command.id, command.expectedRevision, command.input))
      case 'createTodo':
        return growthReceiptFor('todos', await this.createTodo(command.input, false))
      case 'updateTodo':
        return growthReceiptFor('todos', await this.updateTodo(command.id, command.expectedRevision, command.input))
      case 'createHabit':
        return growthReceiptFor('habits', await this.createHabit(command.input))
      case 'updateHabit':
        return growthReceiptFor('habits', await this.updateHabit(command.id, command.expectedRevision, command.input))
      case 'createRepeat':
        return growthReceiptFor('repeats', await this.createRepeat(command.input))
      case 'updateRepeat':
        return growthReceiptFor('repeats', await this.updateRepeat(command.id, command.expectedRevision, command.input))
      case 'recordTime':
        return growthReceiptFor('times', await this.createTime(command.input))
      case 'updateTime':
        return growthReceiptFor('times', await this.updateTime(command.id, command.expectedRevision, command.input))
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
    return reverseGrowthMutation(
      {
        manager: this.manager,
        now: this.now,
        all: collection => this.all(collection),
        get: (collection, id) => this.get(collection, id),
        put: (collection, value, deleted) => this.put(collection, value, deleted),
        repeatCycle: (ownerId, id) => this.repeatCycle(ownerId, id),
        validateGoal: value => this.validateGoal(value),
        validateTask: value => this.validateTask(value),
        validateTodo: value => this.validateTodo(value),
        activeGoals: ids => this.activeGoals(ids),
      },
      uri,
      revision,
      entries,
    )
  }

  private metadata(): T.GrowthRecord {
    return { id: brandString<T.GrowthId>(randomUUID()), revision: 1, createdAt: this.now, updatedAt: this.now }
  }
  private changed<R extends T.GrowthRecord>(row: R): R {
    return { ...row, revision: row.revision + 1, updatedAt: this.now }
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
    const event = createGrowthDomainEvent(this.commandId, collection, value, previous?.payload, deleted, occurredAt)
    await this.manager.getRepository(growthEventSchema).insert({ id: event.id, payload: JSON.stringify(event) })
    return value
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
    assertWithinGrowthBounds(value, parent)
    for (const child of await this.all('goals'))
      if (child.parentId === value.id) {
        if (value.type === 'result' && child.type !== 'result')
          rejectGrowth('goalType', 'Change existing child visions before converting this goal to a result.')
        assertWithinGrowthBounds(child, value)
      }
    for (const task of await this.all('tasks')) if (task.goalId === value.id) assertWithinGrowthBounds(task, value)
  }
  private async createGoal(input: T.GrowthGoalInput): Promise<T.GrowthGoal> {
    const parent = input.parentId ? await this.get('goals', input.parentId) : undefined
    const value: T.GrowthGoal = {
      ...this.metadata(),
      ...normalizeGrowthBounds(input, parent),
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
    const value = { ...this.changed(current), ...input, ...normalizeGrowthBounds({ ...current, ...input }) }
    await this.validateGoal(value)
    return this.put('goals', value)
  }
  private async validateTask(value: T.GrowthTask): Promise<void> {
    const parentId = value.parentId ?? value.goalId
    if (!parentId || Boolean(value.parentId) === Boolean(value.goalId))
      rejectGrowth('parentRequired', 'A task requires exactly one direct parent: a goal or another task.')
    await this.parentCycle('tasks', value.id, value.parentId)
    const parent = value.parentId ? await this.get('tasks', parentId) : await this.get('goals', parentId)
    assertWithinGrowthBounds(value, parent)
    for (const child of await this.all('tasks')) if (child.parentId === value.id) assertWithinGrowthBounds(child, value)
  }
  private async createTask(input: T.GrowthTaskInput): Promise<T.GrowthTask> {
    const parent = input.parentId
      ? await this.get('tasks', input.parentId)
      : input.goalId
        ? await this.get('goals', input.goalId)
        : undefined
    const value: T.GrowthTask = {
      ...this.metadata(),
      ...normalizeGrowthBounds(input, parent),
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
    const value = { ...this.changed(current), ...input, ...normalizeGrowthBounds({ ...current, ...input }) }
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
    const value = this.todoRecord(input, system)
    await this.validateTodo(value)
    return this.put('todos', value)
  }
  private todoRecord(input: T.GrowthTodoInput, system: boolean): T.GrowthTodo {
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
    return value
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
  private async activeGoals(ids: T.GrowthId[]): Promise<void> {
    for (const id of ids) {
      const goal = await this.get('goals', id)
      if (goal.status !== 'todo' && goal.status !== 'doing')
        rejectGrowth('goalRequired', `Goal ${goal.name} is not active.`)
    }
  }
  private async cycle(owner: T.GrowthHabit | T.GrowthRepeat, kind: 'habit' | 'repeat'): Promise<void> {
    if (owner.schedule.rule.repeatMode === 'weeklyGoal') {
      if (kind !== 'habit') rejectGrowth('invalidRepeat', 'Weekly targets apply only to habits.')
      return
    }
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
      schedule: buildGrowthSchedule(input.rule),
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
        ? buildGrowthSchedule(rule, current.schedule.currentDate, current.schedule.occurrenceCount)
        : current.schedule,
    }
    if (value.schedule.rule.repeatMode === 'weeklyGoal') {
      if (current.schedule.rule.repeatMode !== 'weeklyGoal') {
        for (const todo of await this.all('todos')) {
          if (todo.source.kind === 'habit' && todo.source.id === id && todo.status === 'todo')
            await this.put('todos', this.changed(todo), true)
        }
        value.cycleTodoId = null
      }
      await this.recount(value)
    }
    await this.cycle(value, 'habit')
    return this.put('habits', value)
  }
  private async createRepeat(input: T.GrowthRepeatInput): Promise<T.GrowthRepeat> {
    if (input.rule.repeatMode === 'weeklyGoal') rejectGrowth('invalidRepeat', 'Choose a fixed schedule.')
    const value: T.GrowthRepeat = {
      ...this.metadata(),
      name: input.name.trim(),
      description: input.description ?? '',
      importance: input.importance ?? null,
      urgency: input.urgency ?? null,
      planStartTime: input.planStartTime ?? '09:00',
      planEndTime: input.planEndTime ?? input.planStartTime ?? '09:00',
      status: 'active',
      schedule: buildGrowthSchedule(input.rule),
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
    if (input.rule?.repeatMode === 'weeklyGoal') rejectGrowth('invalidRepeat', 'Choose a fixed schedule.')
    const current = await this.get('repeats', id, revision),
      { rule, ...fields } = input
    const value = {
      ...this.changed(current),
      ...fields,
      name: fields.name?.trim() ?? current.name,
      schedule: rule
        ? buildGrowthSchedule(rule, current.schedule.currentDate, current.schedule.occurrenceCount)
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
    return growthReceiptFor(collection, deleted)
  }
  private async transition(command: Transition): Promise<T.GrowthReceipt> {
    if (command.doneAt !== undefined && ((command.collection !== 'todos' && command.collection !== 'habits') || command.action !== 'complete'))
      rejectGrowth('invalidInput', 'Only todo and weekly habit check-ins accept a completion time.')
    const { collection, id, expectedRevision, action } = command
    switch (collection) {
      case 'todos': {
        const todo = await this.get('todos', id, expectedRevision)
        return growthReceiptFor('todos', await this.settleTodo(todo, action, command.doneAt))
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
        return growthReceiptFor(collection, value)
      }
      case 'habits': {
        const current = await this.get('habits', id, expectedRevision),
          value = this.changed(current)
        if (action === 'complete' && value.status === 'active' && value.schedule.rule.repeatMode === 'weeklyGoal') {
          const doneAt = command.doneAt ?? this.now
          if (!Number.isFinite(Date.parse(doneAt))) rejectGrowth('invalidInput', 'Choose a valid completion date.')
          const planDate = growthCalendar(doneAt, this.timeZone).date
          const todo = this.todoRecord({ name: value.name, description: value.description,
            importance: value.importance, planDate, source: { kind: 'habit', id } }, true)
          return growthReceiptFor('todos', await this.settleTodo(todo, 'complete', doneAt))
        }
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
        return growthReceiptFor('habits', value)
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
        return growthReceiptFor('repeats', value)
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
    const restore = action === 'restore'
    const complete = action === 'complete'
    const abandon = action === 'abandon' || action === 'miss'
    if (!(restore && todo.status !== 'todo' || complete || abandon && todo.status === 'todo'))
      rejectGrowth('invalidState', 'Choose a valid todo transition.')
    const habit = source.kind === 'habit' ? (await this.all('habits')).find(row => row.id === source.id) : undefined
    const owner = source.kind === 'repeat' ? (await this.all('repeats')).find(row => row.id === source.id) : habit
    if (habit?.schedule.rule.repeatMode === 'weeklyGoal') {
      if (restore) {
        const removed = await this.put('todos', this.changed(todo), true)
        const updated = this.changed(habit)
        await this.recount(updated)
        await this.put('habits', updated)
        return removed
      }
      if (!complete || habit.status !== 'active') rejectGrowth('invalidState', 'Check in to an active weekly habit.')
      if (!Number.isFinite(Date.parse(doneAt))) rejectGrowth('invalidInput', 'Choose a valid completion date.')
      const date = growthCalendar(doneAt, this.timeZone).date
      const today = growthCalendar(this.now, this.timeZone).date
      const other = (await this.all('todos')).filter(row => row.id !== todo.id)
      if (date < habit.schedule.rule.repeatStartDate || date > today ||
          weeklyProgress(habit, other, today, this.timeZone)?.dates.has(date))
        rejectGrowth('invalidInput', 'Choose an eligible day without a check-in.')
      todo = { ...todo, planDate: date }
    }
    const current = owner?.cycleTodoId === todo.id
    if (current && owner.status !== 'active')
      rejectGrowth('cycleOwned', 'Resume the owner before settling its current occurrence.')
    const value = await this.put('todos', {
      ...(habit?.schedule.rule.repeatMode === 'weeklyGoal' && todo.status === 'todo' ? todo : this.changed(todo)),
      status: restore ? 'todo' : complete ? 'done' : 'abandoned',
      doneAt: complete ? doneAt : null,
      abandonedAt: restore || complete ? null : this.now,
    }, false, complete ? doneAt : this.now)
    if (habit) {
      const updated = this.changed(habit)
      await this.recount(updated)
      if (current && !restore) await this.advanceHabit(updated)
      else await this.put('habits', updated)
    } else if (current && !restore && source.kind === 'repeat') {
      await this.advanceRepeat(await this.get('repeats', source.id))
    }
    return value
  }
  private async recount(habit: T.GrowthHabit, today = growthCalendar(this.now, this.timeZone).date): Promise<void> {
    const rows = (await this.all('todos')).filter(t => t.source.kind === 'habit' && t.source.id === habit.id)
    const weekly = weeklyProgress(habit, rows, today, this.timeZone)
    if (weekly) {
      habit.completedCount = weekly.dates.size
      habit.currentStreak = weekly.currentStreak
      habit.longestStreak = weekly.longestStreak
      return
    }
    const days = new Set<string>()
    habit.completedCount = 0
    for (const row of rows) {
      if (row.status !== 'done' || !row.doneAt) continue
      habit.completedCount++
      days.add(growthCalendar(row.doneAt, this.timeZone).date)
    }
    const rule = habit.schedule.rule
    const daily = rule.repeatMode === 'daily'
    const calendar = new Set([...days, ...rows.map(row => row.planDate)])
    let last: string | undefined
    let streak = 0
    habit.longestStreak = 0
    for (const date of [...calendar].sort()) {
      if (!days.has(date)) {
        if (date < today && !daily) streak = 0
        continue
      }
      if (daily && last && dayjs(date).diff(dayjs(last), 'day') !== 1) streak = 0
      streak++
      habit.longestStreak = Math.max(habit.longestStreak, streak)
      last = date
    }
    const latest = last
    habit.currentStreak = daily && latest && rows.some(row => row.planDate > latest && row.planDate < today)
      ? 0 : streak
  }
  private async advanceHabit(value: T.GrowthHabit): Promise<void> {
    value.cycleTodoId = null
    if (advanceGrowthSchedule(value.schedule)) await this.cycle(value, 'habit')
    else {
      value.status = 'completed'
      value.doneAt = this.now
    }
    await this.put('habits', value)
  }
  private async advanceRepeat(repeat: T.GrowthRepeat): Promise<void> {
    const value = this.changed(repeat)
    value.cycleTodoId = null
    if (advanceGrowthSchedule(value.schedule)) await this.cycle(value, 'repeat')
    else value.status = 'ended'
    await this.put('repeats', value)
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
    const receipt = growthReceiptFor(first.collection, first.value)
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
      if (pending?.source.kind === 'habit') {
        const habit = this.changed(await this.get('habits', pending.source.id))
        await this.recount(habit, today)
        await this.advanceHabit(habit)
      } else if (pending?.source.kind === 'repeat') await this.advanceRepeat(await this.get('repeats', pending.source.id))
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
