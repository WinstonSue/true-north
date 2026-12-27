/** Real isolated SQLite transactions exercise hierarchy, recurrence and command recovery. */
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { describe, expect, it, vi, type TestContext } from 'vitest'
import TrueNorthGrowth from '../src/index.ts'
import { RepeatMode } from '../src/recurrence/repeat.ts'
import { RepeatEndMode } from '../src/recurrence/repeat-end.ts'
import type * as T from '../src/types.ts'

const key = () => brandString<T.GrowthCommandId>(randomUUID())
const daily = (count = 3) =>
  ({
    repeatMode: RepeatMode.DAILY,
    repeatEndMode: RepeatEndMode.FOR_TIMES,
    repeatTimes: count,
    repeatStartDate: '2026-11-01',
  }) as const

async function open(test: TestContext, path?: string, catchUpBatchSize = 200) {
  const root = await mkdtemp(join(tmpdir(), 'true-north-growth-'))
  const databasePath = path ?? join(root, 'growth.sqlite'),
    ctx = new Context()
  test.onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  const fiber = await ctx.plugin(TrueNorthGrowth, {
    databasePath,
    catchUpBatchSize,
    eventBatchSize: 100,
    maintenanceIntervalMs: 0,
    maintenanceRetryDelayMs: 1000,
    notificationRetryDelayMs: 1000,
    timeZone: 'Asia/Shanghai',
  })
  return { ctx, fiber, service: ctx.trueNorthGrowth, path: databasePath }
}
async function apply(service: TrueNorthGrowth, command: T.GrowthCommand, commandId = key()) {
  const result = await service.execute(command, commandId)
  if (result.status !== 'applied' && result.status !== 'noop') throw new Error(JSON.stringify(result))
  return result
}
async function goal(service: TrueNorthGrowth) {
  const created = await apply(service, {
    kind: 'createGoal',
    input: {
      name: 'Improve health',
      type: 'vision',
      importance: 3,
      difficulty: 3,
      startAt: '2026-11-01',
      endAt: '2026-12-31',
    },
  })
  return (await service.snapshot()).goals.find(row => row.id === created.output.id)!
}
function counts(path: string) {
  const database = new DatabaseSync(path, { readOnly: true })
  try {
    return {
      records: database.prepare('SELECT count(*) AS n FROM growth_record WHERE deleted = 0').get()?.n,
      receipts: database.prepare('SELECT count(*) AS n FROM growth_receipt').get()?.n,
      events: database.prepare('SELECT count(*) AS n FROM growth_event').get()?.n,
    }
  } finally {
    database.close()
  }
}

describe('native Growth', () => {
  it('reads only actual committed receipts and retains the original result after restart', async (test) => {
    const first = await open(test),
      commandId = key(),
      missing = key()
    expect(await first.service.receipt(missing)).toBeNull()
    const receipt = await apply(
      first.service,
      { kind: 'createTodo', input: { name: 'Saved before association', planDate: '2026-11-13' } },
      commandId,
    )
    const before = counts(first.path)
    expect(await first.service.receipt(commandId)).toEqual(receipt)
    expect(counts(first.path)).toEqual(before)
    await first.ctx.fiber.dispose()
    const second = await open(test, first.path)
    expect(await second.service.receipt(commandId)).toEqual(receipt)
    expect(await second.service.receipt(missing)).toBeNull()
    expect(counts(first.path)).toEqual(before)
  })

  it('retains hierarchy bounds and refuses cycles, extra parents and destructive parent edits', async (test) => {
    const { service } = await open(test),
      parent = await goal(service)
    expect(
      await service.execute({ kind: 'createGoal', input: { name: 'Invalid root result', type: 'result' } }, key()),
    ).toMatchObject({ status: 'rejected', code: 'goalType' })
    const child = await apply(service, {
      kind: 'createGoal',
      input: { name: 'Walk farther', type: 'result', parentId: parent.id },
    })
    const task = await apply(service, {
      kind: 'createTask',
      input: { name: 'Daily walking plan', goalId: child.output.id, importance: 2 },
    })
    const current = (await service.snapshot()).tasks[0]!
    expect(current).toMatchObject({ startAt: parent.startAt, endAt: parent.endAt, difficulty: 3, importance: 2 })
    expect(
      await service.execute(
        { kind: 'createTask', input: { name: 'Two parents', goalId: parent.id, parentId: task.output.id } },
        key(),
      ),
    ).toMatchObject({ status: 'rejected', code: 'parentRequired' })
    expect(
      await service.execute(
        { kind: 'updateGoal', id: parent.id, expectedRevision: parent.revision, input: { parentId: child.output.id } },
        key(),
      ),
    ).toMatchObject({ status: 'rejected', code: 'parentCycle' })
    expect(
      await service.execute(
        { kind: 'updateGoal', id: child.output.id, expectedRevision: 1, input: { importance: 1 } },
        key(),
      ),
    ).toMatchObject({ status: 'rejected', code: 'parentBounds' })
    expect(
      await service.execute(
        { kind: 'delete', collection: 'goals', id: parent.id, expectedRevision: parent.revision },
        key(),
      ),
    ).toMatchObject({ status: 'rejected', code: 'hasDependents' })
  })

  it('commits all selected decomposition items together and rolls back a later invalid item', async (test) => {
    const { service, path } = await open(test),
      parent = await goal(service)
    const before = await service.snapshot(),
      stored = counts(path),
      commandId = key()
    const invalid: T.GrowthCommand = {
      kind: 'decompose',
      parent: { kind: 'goal', id: parent.id, expectedRevision: parent.revision },
      children: [
        { kind: 'task', input: { name: 'First candidate' } },
        { kind: 'task', input: { name: 'Out of bounds', importance: 5 } },
      ],
    }
    expect(await service.execute(invalid, commandId)).toMatchObject({ status: 'rejected', code: 'parentBounds' })
    expect(await service.snapshot()).toEqual(before)
    expect(counts(path)).toEqual(stored)
    const selected: T.GrowthCommand = {
      ...invalid,
      children: [
        { kind: 'task', input: { name: 'A selected task' } },
        {
          kind: 'todo',
          input: { name: 'Walk today', planDate: '2026-11-13', planStartTime: '10:00', planEndTime: '10:30' },
        },
      ],
    }
    const receipt = await apply(service, selected, commandId)
    expect(receipt.output.createdIds).toHaveLength(2)
    expect((await service.snapshot()).goals[0]?.revision).toBe(1)
    expect(await service.execute(selected, commandId)).toEqual({ ...receipt, status: 'noop' })
    expect(counts(path)).toEqual({ records: 3, receipts: 2, events: 3 })
  })

  it('requires explicit lifecycle transitions and preserves the reviewed version on races', async (test) => {
    const { service } = await open(test),
      parent = await goal(service)
    const task = await apply(service, { kind: 'createTask', input: { name: 'Read a chapter', goalId: parent.id } })
    const input: T.GrowthCommand = {
      kind: 'transition',
      collection: 'tasks',
      id: task.output.id,
      expectedRevision: 1,
      action: 'start',
    }
    const results = await Promise.all([service.execute(input, key()), service.execute(input, key())])
    expect(results[0]).toMatchObject({ status: 'applied', resource: { revision: 2 } })
    expect(results[1]).toEqual({ status: 'conflict', expectedRevision: 1, actualRevision: 2 })
    await apply(service, { ...input, expectedRevision: 2, action: 'complete' })
    expect((await service.snapshot()).tasks[0]).toMatchObject({ status: 'done', abandonedAt: null })
    await apply(service, { ...input, expectedRevision: 3, action: 'restore' })
    expect((await service.snapshot()).tasks[0]).toMatchObject({ status: 'todo', doneAt: null, abandonedAt: null })
  })

  it('confirms sibling decomposition suggestions independently without changing their parent fields', async (test) => {
    const { service } = await open(test),
      parent = await goal(service)
    const command = (name: string): T.GrowthCommand => ({
      kind: 'decompose',
      parent: { kind: 'goal', id: parent.id, expectedRevision: parent.revision },
      children: [{ kind: 'task', input: { name } }],
    })
    const first = await apply(service, command('First selected task'))
    const second = await apply(service, command('Second selected task'))
    expect(first.resource.uri).toBe(`tn://growth/tasks/${first.output.id}`)
    expect(second.resource.uri).toBe(`tn://growth/tasks/${second.output.id}`)
    expect((await service.snapshot()).tasks).toHaveLength(2)
    expect((await service.snapshot()).goals[0]?.revision).toBe(parent.revision)
    await apply(service, {
      kind: 'updateGoal',
      id: parent.id,
      expectedRevision: parent.revision,
      input: { description: 'A real parent field change' },
    })
    expect(await service.execute(command('Now stale'), key())).toMatchObject({
      status: 'conflict',
      expectedRevision: 1,
      actualRevision: 2,
    })
  })

  it('retains overdue cycles and recounts actual days without spawning another cycle', async (test) => {
    const { service } = await open(test)
    const parent = await goal(service)
    await apply(service, { kind: 'createHabit', input: { name: 'Walk', goalIds: [parent.id], rule: daily(5) } })
    await apply(service, { kind: 'syncDue', now: '2026-11-03T04:00:00Z', timeZone: 'Asia/Shanghai' })
    const initial = await service.snapshot()
    expect(initial.todos).toHaveLength(3)
    expect(initial.todos.every(row => row.status === 'todo')).toBe(true)
    expect(initial.notifications.filter(row => row.title === 'Walk × 2')).toHaveLength(1)
    const change = async (date: string, action: 'complete' | 'restore' | 'miss', day?: string) => {
      const todo = (await service.snapshot()).todos.find(t => t.planDate === '2026-11-' + date)!
      await apply(service, { kind: 'transition', collection: 'todos', id: todo.id, expectedRevision: todo.revision,
        action, ...(day ? { doneAt: '2026-11-' + day + 'T04:00:00Z' } : {}) })
    }
    await change('01', 'miss')
    await change('01', 'restore')
    await change('01', 'miss')
    await change('01', 'complete', '01')
    await change('02', 'complete', '02')
    expect((await service.snapshot()).habits[0]).toMatchObject({ longestStreak: 2, completedCount: 2 })
    await change('01', 'complete', '02')
    expect((await service.snapshot()).habits[0]).toMatchObject({ longestStreak: 1, completedCount: 2 })
    await change('01', 'restore')
    const after = await service.snapshot()
    expect(after.habits[0]).toMatchObject({ completedCount: 1, cycleTodoId: initial.habits[0]!.cycleTodoId })
    expect(after.todos).toHaveLength(3)
  })

  it('settles habit occurrences atomically with streaks and the terminal count', async (test) => {
    const { service } = await open(test),
      parent = await goal(service)
    const receipt = await apply(service, {
      kind: 'createHabit',
      input: { name: 'Walk outside', goalIds: [parent.id], rule: daily(3) },
    })
    let snapshot = await service.snapshot(),
      habit = snapshot.habits[0]!
    expect(habit.id).toBe(receipt.output.id)
    expect(snapshot.todos).toHaveLength(1)
    const settle = async (action: 'complete' | 'miss') => {
      snapshot = await service.snapshot()
      habit = snapshot.habits[0]!
      const todo = snapshot.todos.find(row => row.id === habit.cycleTodoId)!
      const command: T.GrowthCommand = {
        kind: 'transition',
        collection: 'todos',
        id: todo.id,
        expectedRevision: todo.revision,
        action,
      }
      const commandId = key(),
        result = await apply(service, command, commandId)
      expect(await service.execute(command, commandId)).toEqual({ ...result, status: 'noop' })
    }
    await settle('complete')
    expect((await service.snapshot()).habits[0]).toMatchObject({
      currentStreak: 1,
      longestStreak: 1,
      completedCount: 1,
      schedule: { currentDate: '2026-11-02', occurrenceCount: 2 },
    })
    await settle('miss')
    expect((await service.snapshot()).habits[0]).toMatchObject({
      currentStreak: 1,
      longestStreak: 1,
      completedCount: 1,
    })
    await settle('complete')
    snapshot = await service.snapshot()
    expect(snapshot.habits[0]).toMatchObject({
      status: 'completed',
      cycleTodoId: null,
      currentStreak: 1,
      completedCount: 2,
    })
    expect(snapshot.todos.map(row => row.status).sort()).toEqual(['abandoned', 'done', 'done'])
  })

  it('keeps paused habit occurrences read-only and refuses detached or independent cycle edits', async (test) => {
    const { service } = await open(test),
      parent = await goal(service)
    await apply(service, { kind: 'createHabit', input: { name: 'Stretch', goalIds: [parent.id], rule: daily(2) } })
    const snapshot = await service.snapshot(),
      habit = snapshot.habits[0]!,
      todo = snapshot.todos[0]!
    await apply(service, {
      kind: 'transition',
      collection: 'habits',
      id: habit.id,
      expectedRevision: habit.revision,
      action: 'pause',
    })
    expect(
      await service.execute(
        { kind: 'transition', collection: 'todos', id: todo.id, expectedRevision: todo.revision, action: 'complete' },
        key(),
      ),
    ).toMatchObject({ status: 'rejected', code: 'cycleOwned' })
    expect(
      await service.execute(
        { kind: 'delete', collection: 'todos', id: todo.id, expectedRevision: todo.revision },
        key(),
      ),
    ).toMatchObject({ status: 'rejected', code: 'cycleOwned' })
    expect(
      await service.execute(
        { kind: 'updateTodo', id: todo.id, expectedRevision: todo.revision, input: { source: { kind: 'none' } } },
        key(),
      ),
    ).toMatchObject({ status: 'rejected', code: 'immutableSource' })
    await apply(service, {
      kind: 'transition',
      collection: 'habits',
      id: habit.id,
      expectedRevision: habit.revision + 1,
      action: 'activate',
    })
    expect((await service.snapshot()).todos).toHaveLength(1)
  })

  it('rejects inactive goal links without creating a partial recurrence', async (test) => {
    const { service, path } = await open(test),
      parent = await goal(service)
    await apply(service, {
      kind: 'transition',
      collection: 'goals',
      id: parent.id,
      expectedRevision: parent.revision,
      action: 'complete',
    })
    const before = counts(path)
    expect(
      await service.execute(
        { kind: 'createHabit', input: { name: 'No active goal', goalIds: [parent.id], rule: daily() } },
        key(),
      ),
    ).toMatchObject({ status: 'rejected', code: 'goalRequired' })
    expect(counts(path)).toEqual(before)
  })

  it('keeps the same pending todo as one-time when stopping its template and retains completed history', async (test) => {
    const { service } = await open(test, undefined, 2)
    await apply(service, { kind: 'createRepeat', input: { name: 'Check plants', rule: daily(5) } })
    const result = await apply(service, { kind: 'settleOverdue', today: '2026-11-10' })
    expect(result.output.affected).toBe(2)
    let snapshot = await service.snapshot()
    expect(snapshot.repeats[0]?.schedule).toMatchObject({ currentDate: '2026-11-03', occurrenceCount: 3 })
    expect(snapshot.todos.filter(row => row.status === 'todo')).toHaveLength(3)
    const repeat = snapshot.repeats[0]!,
      current = snapshot.todos.find(row => row.id === repeat.cycleTodoId)!
    const deletion = await apply(service, { kind: 'delete', collection: 'repeats', id: repeat.id, expectedRevision: repeat.revision })
    snapshot = await service.snapshot()
    expect(snapshot.repeats).toHaveLength(0)
    expect(snapshot.todos).toHaveLength(3)
    expect(snapshot.todos.filter(row => row.status === 'todo')).toHaveLength(3)
    const detached = snapshot.todos.find(row => row.id === current.id)!
    expect(detached).toEqual({
      ...current,
      revision: current.revision + 1,
      updatedAt: detached.updatedAt,
      source: { kind: 'none' },
    })
    await apply(service, { kind: 'reverse', uri: deletion.resource.uri, expectedRevision: deletion.resource.revision })
    snapshot = await service.snapshot()
    expect(snapshot.repeats[0]?.cycleTodoId).toBe(current.id)
    expect(snapshot.todos.find(row => row.id === current.id)?.source).toEqual({ kind: 'repeat', id: repeat.id })
  })

  it('advances a repeat once when deleting its current todo and reverses the complete effect', async (test) => {
    const { service } = await open(test)
    const created = await apply(service, { kind: 'createRepeat', input: { name: 'Daily walk', rule: daily(2) } })
    const [current] = (await service.snapshot()).todos
    const command = { kind: 'delete', collection: 'todos', id: current!.id, expectedRevision: current!.revision } as const
    const commandId = key()
    const deletion = await apply(service, command, commandId)
    const advanced = await service.snapshot()
    const [next] = advanced.todos
    expect(next).toMatchObject({ planDate: '2026-11-02', source: { kind: 'repeat', id: created.output.id } })
    expect(advanced.repeats[0]).toMatchObject({
      cycleTodoId: next!.id, status: 'active', schedule: { occurrenceCount: 2 },
    })
    expect(await apply(service, command, commandId)).toMatchObject({ status: 'noop' })
    expect(await service.snapshot()).toEqual(advanced)
    await apply(service, { kind: 'reverse', uri: deletion.resource.uri, expectedRevision: deletion.resource.revision })
    const restored = await service.snapshot()
    expect(restored.todos.map(row => row.id)).toEqual([current!.id])
    expect(restored.repeats[0]).toMatchObject({ cycleTodoId: current!.id, schedule: { occurrenceCount: 1 } })
    await apply(service, { ...command, expectedRevision: restored.todos[0]!.revision })
    const [last] = (await service.snapshot()).todos
    await apply(service, { ...command, id: last!.id, expectedRevision: last!.revision })
    const ended = await service.snapshot()
    expect(ended.todos).toEqual([])
    expect(ended.repeats[0]).toMatchObject({ status: 'ended', cycleTodoId: null, schedule: { occurrenceCount: 2 } })
  })

  it('keeps the current occurrence and its receipt history when the next calendar year is unavailable', async (test) => {
    const { service, path } = await open(test)
    await apply(service, { kind: 'createRepeat', input: {
      name: 'Last supported workday',
      rule: { repeatMode: RepeatMode.WORKDAYS, repeatEndMode: RepeatEndMode.FOREVER, repeatStartDate: '2027-12-31' },
    } })
    const before = await service.snapshot()
    const beforeCounts = counts(path)
    const [current] = before.todos
    expect(await service.execute(
      { kind: 'delete', collection: 'todos', id: current!.id, expectedRevision: current!.revision },
      key(),
    )).toMatchObject({ status: 'rejected', code: 'invalidRepeat' })
    expect(await service.snapshot()).toEqual(before)
    expect(counts(path)).toEqual(beforeCounts)
  })

  it('repairs an exact formerly deleted occurrence during due admission without restoring its tombstone', async (test) => {
    const first = await open(test)
    const owned = await apply(first.service, { kind: 'createRepeat', input: { name: 'Legacy recurring todo', rule: daily() } })
    const unrelated = await apply(first.service, { kind: 'createRepeat', input: { name: 'Unverified recurring todo', rule: daily() } })
    const prior = await first.service.snapshot()
    const current = prior.todos.find(todo => todo.name === 'Legacy recurring todo')!
    const unverified = prior.todos.find(todo => todo.name === 'Unverified recurring todo')!
    await first.ctx.fiber.dispose()
    const database = new DatabaseSync(first.path)
    try {
      const writeTombstone = database.prepare('UPDATE growth_record SET deleted = 1, revision = ?, payload = ? WHERE id = ?')
      for (const todo of [current, { ...unverified, source: { kind: 'none' } }]) {
        const deleted = { ...todo, revision: todo.revision + 1 }
        writeTombstone.run(deleted.revision, JSON.stringify(deleted), deleted.id)
      }
    } finally {
      database.close()
    }
    const { service, ctx } = await open(test, first.path, 1)
    const report = vi.spyOn(ctx.logger, 'error').mockImplementation(() => {})
    test.onTestFinished(() => { report.mockRestore() })
    const command = { kind: 'syncDue', now: '2026-11-01T04:00:00.000Z', timeZone: 'Asia/Shanghai' } as const
    await apply(service, command)
    const repaired = await service.snapshot()
    const [next] = repaired.todos
    expect(next).toMatchObject({ planDate: '2026-11-02', status: 'todo' })
    expect(next!.id).not.toBe(current.id)
    expect(repaired.repeats.find(repeat => repeat.id === owned.output.id)).toMatchObject({
      cycleTodoId: next!.id, status: 'active', schedule: { occurrenceCount: 2 },
    })
    expect(repaired.repeats.find(repeat => repeat.id === unrelated.output.id)).toEqual(
      prior.repeats.find(repeat => repeat.id === unrelated.output.id),
    )
    await apply(service, command)
    expect(await service.snapshot()).toEqual(repaired)
    expect(report).toHaveBeenCalledTimes(1)
    const [diagnostic]: unknown[] = report.mock.calls[0] ?? []
    expect(diagnostic instanceof Error && diagnostic.message).toContain(unrelated.output.id)
  })

  it('creates one manually reviewed task todo with existing parent bounds and restores its exact receipt after restart', async (test) => {
    const first = await open(test),
      parent = await goal(first.service)
    const task = await apply(first.service, {
        kind: 'createTask',
        input: {
          name: 'Task parent',
          goalId: parent.id,
          importance: 2,
          difficulty: 2,
          startAt: '2026-11-10',
          endAt: '2026-11-20',
        },
      }),
      commandId = key(),
      command: T.GrowthCommand = {
        kind: 'createTodo',
        input: {
          name: 'Manual task action',
          planDate: '2026-11-13',
          importance: 2,
          source: { kind: 'task', id: task.output.id },
        },
      }
    const receipt = await apply(first.service, command, commandId),
      before = counts(first.path)
    expect((await first.service.snapshot()).todos).toMatchObject([
      { id: receipt.output.id, source: { kind: 'task', id: task.output.id }, status: 'todo' },
    ])
    expect((await first.service.snapshot()).tasks[0]?.status).toBe('todo')
    await first.ctx.fiber.dispose()
    const second = await open(test, first.path)
    expect(await second.service.execute(command, commandId)).toEqual({ ...receipt, status: 'noop' })
    expect(await second.service.receipt(commandId)).toEqual(receipt)
    expect(counts(first.path)).toEqual(before)
    expect((await second.service.snapshot()).todos).toHaveLength(1)
  })

  it('rejects missing task sources, task date or priority violations and forged habit or repeat cycles', async (test) => {
    const { service } = await open(test),
      parent = await goal(service)
    const task = await apply(service, {
      kind: 'createTask',
      input: {
        name: 'Bounded task',
        goalId: parent.id,
        importance: 2,
        difficulty: 2,
        startAt: '2026-11-10',
        endAt: '2026-11-20',
      },
    })
    const input: T.GrowthTodoInput = {
      name: 'Manual action',
      planDate: '2026-11-13',
      importance: 2,
      source: { kind: 'task', id: task.output.id },
    }
    expect(
      await service.execute(
        { kind: 'createTodo', input: { ...input, source: { kind: 'task', id: brandString<T.GrowthId>('missing') } } },
        key(),
      ),
    ).toMatchObject({ status: 'notFound' })
    for (const patch of [{ planDate: '2026-11-09' }, { importance: 3 }])
      expect(await service.execute({ kind: 'createTodo', input: { ...input, ...patch } }, key())).toMatchObject({
        status: 'rejected',
        code: 'parentBounds',
      })
    for (const kind of ['habit', 'repeat'] as const)
      expect(
        await service.execute({ kind: 'createTodo', input: { ...input, source: { kind, id: task.output.id } } }, key()),
      ).toMatchObject({ status: 'rejected', code: 'immutableSource' })
    expect((await service.snapshot()).todos).toHaveLength(0)
  })

  it('commits a historical offset completion instant with its event and exact receipt across restart without repeating a habit cycle', async (test) => {
    const first = await open(test),
      parent = await goal(first.service)
    await apply(first.service, {
      kind: 'createHabit',
      input: { name: 'Daily practice', importance: 2, difficulty: 2, goalIds: [parent.id], rule: daily() },
    })
    const current = (await first.service.snapshot()).todos[0]!,
      commandId = key(),
      doneAt = '2026-11-14T00:15:00+08:00',
      command: T.GrowthCommand = {
        kind: 'transition',
        collection: 'todos',
        id: current.id,
        expectedRevision: current.revision,
        action: 'complete',
        doneAt,
      }
    const receipt = await apply(first.service, command, commandId),
      before = counts(first.path)
    expect((await first.service.snapshot()).todos.find(todo => todo.id === current.id)?.doneAt).toBe(doneAt)
    expect((await first.service.snapshot()).habits[0]).toMatchObject({ completedCount: 1, currentStreak: 1 })
    expect(
      (await first.service.pendingEvents()).find(
        event => event.commandId === commandId && event.kind === 'todoCompleted',
      ),
    ).toMatchObject({ occurredAt: doneAt, values: { doneAt } })
    await first.ctx.fiber.dispose()
    const second = await open(test, first.path)
    expect(await second.service.execute(command, commandId)).toEqual({ ...receipt, status: 'noop' })
    expect(counts(first.path)).toEqual(before)
    expect((await second.service.snapshot()).todos).toHaveLength(2)
    expect((await second.service.snapshot()).habits[0]?.completedCount).toBe(1)
    expect(await second.service.execute({ ...command, doneAt: '2026-11-14T00:16:00+08:00' }, commandId)).toMatchObject({
      status: 'rejected',
      code: 'idempotencyCollision',
    })
  })

  it('keeps omitted completion time at admission and rejects explicit times on other lifecycle operations', async (test) => {
    const { service } = await open(test),
      parent = await goal(service)
    const first = await apply(service, { kind: 'createTodo', input: { name: 'Default now', planDate: '2026-11-13' } }),
      started = Date.now()
    await apply(service, {
      kind: 'transition',
      collection: 'todos',
      id: first.output.id,
      expectedRevision: 1,
      action: 'complete',
    })
    const current = (await service.snapshot()).todos.find(todo => todo.id === first.output.id)!
    expect(Date.parse(current.doneAt!)).toBeGreaterThanOrEqual(started)
    expect(Date.parse(current.doneAt!)).toBeLessThanOrEqual(Date.now())
    const snapshot = await service.snapshot()
    for (const command of [
      {
        kind: 'transition',
        collection: 'goals',
        id: parent.id,
        expectedRevision: parent.revision,
        action: 'complete',
        doneAt: '2026-11-13T01:00:00Z',
      },
      {
        kind: 'transition',
        collection: 'todos',
        id: current.id,
        expectedRevision: current.revision,
        action: 'restore',
        doneAt: '2026-11-13T01:00:00Z',
      },
    ] as const)
      expect(await service.execute(command, key())).toMatchObject({ status: 'rejected', code: 'invalidInput' })
    expect(await service.snapshot()).toEqual(snapshot)
  })

  it('validates explicit completion instants atomically without imposing invented historical or future limits', async (test) => {
    const { service } = await open(test)
    const created = await apply(service, {
        kind: 'createTodo',
        input: { name: 'Reviewed history', planDate: '2026-11-13' },
      }),
      command = {
        kind: 'transition',
        collection: 'todos',
        id: created.output.id,
        expectedRevision: 1,
        action: 'complete',
      } as const
    expect(await service.execute({ ...command, doneAt: 'not-an-instant' }, key())).toMatchObject({
      status: 'rejected',
      code: 'invalidInput',
    })
    expect((await service.snapshot()).todos[0]?.status).toBe('todo')
    await apply(service, { ...command, doneAt: '2000-01-01T00:00:00Z' })
    const future = await apply(service, {
      kind: 'createTodo',
      input: { name: 'Reviewed future instant', planDate: '2026-11-13' },
    })
    await apply(service, { ...command, id: future.output.id, doneAt: '2100-01-01T00:00:00Z' })
    expect((await service.snapshot()).todos.map(todo => todo.doneAt).sort()).toEqual([
      '2000-01-01T00:00:00Z',
      '2100-01-01T00:00:00Z',
    ])
  })

  it('records independent or linked focus without completing a todo and rejects point-time links', async (test) => {
    const { service } = await open(test)
    const range = await apply(service, {
      kind: 'createTodo',
      input: { name: 'Read', planDate: '2026-11-13', planStartTime: '10:00', planEndTime: '11:00' },
    })
    const point = await apply(service, {
      kind: 'createTodo',
      input: { name: 'Leave home', planDate: '2026-11-13', planStartTime: '09:00' },
    })
    const input: T.GrowthTimeInput = {
      startAt: '2026-11-13T10:00:00.000Z',
      endAt: '2026-11-13T10:30:00.000Z',
      durationSeconds: 1800,
      notes: 'Focused reading',
      source: { kind: 'todo', id: range.output.id },
    }
    await apply(service, { kind: 'recordTime', input })
    expect((await service.snapshot()).todos.every(row => row.status === 'todo')).toBe(true)
    expect(
      await service.execute(
        { kind: 'recordTime', input: { ...input, source: { kind: 'todo', id: point.output.id } } },
        key(),
      ),
    ).toMatchObject({ status: 'rejected', code: 'invalidTime' })
    await apply(service, { kind: 'recordTime', input: { ...input, source: { kind: 'none' } } })
    expect((await service.snapshot()).times).toHaveLength(2)
  })

  it('restores exact receipts and pending immutable events after unload and database reopen', async (test) => {
    const first = await open(test),
      commandId = key(),
      command: T.GrowthCommand = { kind: 'createTodo', input: { name: 'Review', planDate: '2026-11-13' } }
    const receipt = await apply(first.service, command, commandId),
      events = await first.service.pendingEvents()
    expect(events).toHaveLength(1)
    await first.fiber.dispose()
    const second = await open(test, first.path)
    expect(await second.service.execute(command, commandId)).toEqual({ ...receipt, status: 'noop' })
    expect(await second.service.pendingEvents()).toEqual(events)
    expect(
      await second.service.execute({ ...command, input: { ...command.input, name: 'Changed input' } }, commandId),
    ).toMatchObject({ status: 'rejected', code: 'idempotencyCollision' })
    await second.service.acknowledgeEvents(events.map(event => event.id))
    await second.service.acknowledgeEvents(events.map(event => event.id))
    expect(await second.service.pendingEvents()).toEqual([])
    expect((await second.service.snapshot()).todos).toHaveLength(1)
    await expect(first.service.snapshot()).rejects.toMatchObject({ code: 'growth/closed' })
  })

  it('drains an admitted command before releasing SQLite and stops new admissions', async (test) => {
    const first = await open(test)
    const pending = first.service.execute(
      { kind: 'createTodo', input: { name: 'Admitted before unload', planDate: '2026-11-13' } },
      key(),
    )
    await first.fiber.dispose()
    expect(await pending).toMatchObject({ status: 'applied' })
    const second = await open(test, first.path)
    expect((await second.service.snapshot()).todos).toHaveLength(1)
  })

  it('reverses a completed habit occurrence with its statistics and successor, increasing every surviving version', async (test) => {
    const { service } = await open(test),
      parent = await goal(service)
    await apply(service, { kind: 'createHabit', input: { name: 'Daily walk', goalIds: [parent.id], rule: daily(3) } })
    const initial = await service.snapshot(),
      original = initial.todos[0]!,
      commandId = key()
    const completed = await apply(
      service,
      {
        kind: 'transition',
        collection: 'todos',
        id: original.id,
        expectedRevision: original.revision,
        action: 'complete',
      },
      commandId,
    )
    const beforeUndo = await service.snapshot()
    expect(beforeUndo.todos).toHaveLength(2)
    const reverse: T.GrowthCommand = {
      kind: 'reverse',
      uri: completed.resource.uri,
      expectedRevision: completed.resource.revision,
      sourceCommandId: commandId,
    }
    const undoId = key(),
      result = await apply(service, reverse, undoId)
    expect(await service.execute(reverse, undoId)).toEqual({ ...result, status: 'noop' })
    const restored = await service.snapshot()
    expect(restored.todos).toHaveLength(1)
    expect(restored.todos[0]).toMatchObject({ id: original.id, status: 'todo', revision: 3, doneAt: null })
    expect(restored.habits[0]).toMatchObject({
      status: 'active',
      cycleTodoId: original.id,
      revision: 3,
      currentStreak: 0,
      longestStreak: 0,
      completedCount: 0,
      schedule: initial.habits[0]!.schedule,
    })
  })

  it('refuses reversal of a cycle group after a successor or statistic was independently changed', async (test) => {
    const { service, path } = await open(test),
      parent = await goal(service)
    await apply(service, { kind: 'createHabit', input: { name: 'Stretch', goalIds: [parent.id], rule: daily(3) } })
    const first = (await service.snapshot()).todos[0]!,
      sourceCommandId = key()
    const completed = await apply(
      service,
      { kind: 'transition', collection: 'todos', id: first.id, expectedRevision: 1, action: 'complete' },
      sourceCommandId,
    )
    const next = (await service.snapshot()).todos.find(todo => todo.id !== first.id)!
    await apply(service, {
      kind: 'updateTodo',
      id: next.id,
      expectedRevision: next.revision,
      input: { name: 'Manually changed next cycle' },
    })
    const before = await service.snapshot(),
      stored = counts(path)
    expect(
      await service.execute(
        {
          kind: 'reverse',
          uri: completed.resource.uri,
          expectedRevision: completed.resource.revision,
          sourceCommandId,
        },
        key(),
      ),
    ).toMatchObject({ status: 'rejected', code: 'invalidState' })
    expect(await service.snapshot()).toEqual(before)
    expect(counts(path)).toEqual(stored)
  })

  it('reverses an exact creation after renewed resource review and preserves original retry identity', async (test) => {
    const { service } = await open(test),
      sourceCommandId = key()
    const command: T.GrowthCommand = { kind: 'createTodo', input: { name: 'Original todo', planDate: '2026-11-13' } }
    const created = await apply(service, command, sourceCommandId)
    await apply(service, {
      kind: 'updateTodo',
      id: created.output.id,
      expectedRevision: 1,
      input: { name: 'Human correction' },
    })
    const stale = await service.execute(
      { kind: 'reverse', uri: created.resource.uri, expectedRevision: 1, sourceCommandId },
      key(),
    )
    expect(stale).toMatchObject({ status: 'conflict', expectedRevision: 1, actualRevision: 2 })
    await apply(service, { kind: 'reverse', uri: created.resource.uri, expectedRevision: 2, sourceCommandId })
    expect((await service.snapshot()).todos).toHaveLength(0)
    expect(await service.execute(command, sourceCommandId)).toEqual({ ...created, status: 'noop' })
  })

  it('rejects reversal of a newly created parent that acquired later independent children', async (test) => {
    const { service } = await open(test),
      sourceCommandId = key()
    const parent = await apply(
      service,
      { kind: 'createGoal', input: { name: 'Parent', type: 'vision' } },
      sourceCommandId,
    )
    await apply(service, { kind: 'createTask', input: { name: 'Later child', goalId: parent.output.id } })
    const before = await service.snapshot()
    expect(
      await service.execute({ kind: 'reverse', uri: parent.resource.uri, expectedRevision: 1, sourceCommandId }, key()),
    ).toMatchObject({ status: 'rejected', code: 'hasDependents' })
    expect(await service.snapshot()).toEqual(before)
  })

  it('migrates generation-one receipts without fabricating reversible before images', async (test) => {
    const first = await open(test),
      commandId = key(),
      command: T.GrowthCommand = { kind: 'createTodo', input: { name: 'Generation one', planDate: '2026-11-13' } }
    const original = await apply(first.service, command, commandId)
    await first.fiber.dispose()
    const database = new DatabaseSync(first.path)
    try {
      database.exec('DROP INDEX growth_receipt_resource')
      database.exec('DROP TABLE growth_notification')
      database.exec('DROP TABLE growth_settings')
      database.exec('ALTER TABLE growth_receipt DROP COLUMN resource_uri')
      database.exec('ALTER TABLE growth_receipt DROP COLUMN resource_revision')
      database.exec('ALTER TABLE growth_receipt DROP COLUMN before_images')
      database.exec('PRAGMA user_version = 1')
    } finally {
      database.close()
    }
    const second = await open(test, first.path)
    expect(await second.service.execute(command, commandId)).toEqual({ ...original, status: 'noop' })
    expect((await second.service.snapshot()).todos).toHaveLength(1)
    expect(
      await second.service.execute(
        { kind: 'reverse', uri: original.resource.uri, expectedRevision: 1, sourceCommandId: commandId },
        key(),
      ),
    ).toMatchObject({ status: 'rejected', code: 'invalidState' })
  })

  it('retains editable focus history after its todo completes and rejects a new link to that completed todo', async (test) => {
    const { service } = await open(test)
    const todo = await apply(service, {
      kind: 'createTodo',
      input: { name: 'Planned focus', planDate: '2026-11-13', planStartTime: '09:00', planEndTime: '10:00' },
    })
    const input: T.GrowthTimeInput = {
      startAt: '2026-11-13T01:00:00.000Z',
      endAt: '2026-11-13T01:30:00.000Z',
      durationSeconds: 1800,
      notes: '',
      source: { kind: 'todo', id: todo.output.id },
    }
    const time = await apply(service, { kind: 'recordTime', input })
    await apply(service, {
      kind: 'transition',
      collection: 'todos',
      id: todo.output.id,
      expectedRevision: 1,
      action: 'complete',
    })
    await apply(service, {
      kind: 'updateTime',
      id: time.output.id,
      expectedRevision: 1,
      input: { notes: 'Recorded review', durationSeconds: 1700 },
    })
    expect((await service.snapshot()).times[0]).toMatchObject({
      notes: 'Recorded review',
      durationSeconds: 1700,
      revision: 2,
    })
    expect(await service.execute({ kind: 'recordTime', input }, key())).toMatchObject({
      status: 'rejected',
      code: 'invalidTime',
    })
    await apply(service, { kind: 'delete', collection: 'todos', id: todo.output.id, expectedRevision: 2 })
    await apply(service, {
      kind: 'updateTime',
      id: time.output.id,
      expectedRevision: 2,
      input: { notes: 'Retained history after source removal' },
    })
    expect((await service.snapshot()).times[0]).toMatchObject({
      notes: 'Retained history after source removal',
      revision: 3,
    })
  })

  it('allows an independent todo to select a goal once while preserving system-owned source identity', async (test) => {
    const { service } = await open(test),
      parent = await goal(service)
    const todo = await apply(service, { kind: 'createTodo', input: { name: 'Independent', planDate: '2026-11-13' } })
    await apply(service, {
      kind: 'updateTodo',
      id: todo.output.id,
      expectedRevision: 1,
      input: { source: { kind: 'goal', id: parent.id } },
    })
    expect(
      await service.execute(
        { kind: 'updateTodo', id: todo.output.id, expectedRevision: 2, input: { source: { kind: 'none' } } },
        key(),
      ),
    ).toMatchObject({ status: 'rejected', code: 'immutableSource' })
  })
})

it('exports only todos with bounded daily recurrence, escaped text and per-occurrence alarms',async (test)=>{
  const { iosCalendar }=await import('../src/ios-calendar.ts')
  const { service }=await open(test)
  await apply(service,{ kind:'createRepeat',input:{ name:'Review, costs; '+ '费用'.repeat(30),rule:daily(5),planStartTime:'14:00',planEndTime:'15:00',reminder:{ todayTimes:[],overdueTimes:[],beforeEndMinutes:30 } } })
  await apply(service,{ kind:'createHabit',input:{ name:'Run',goalIds:[],rule:daily(3),reminder:{ times:['07:00'] } } })
  const snapshot=await service.snapshot()
  const raw=iosCalendar(snapshot,'2026-11-01')
  expect(raw.split('\r\n').every(line=>Buffer.byteLength(line)<=75)).toBe(true)
  expect(raw).toContain('SUMMARY:Review\\, costs\\;')
  expect(raw).toContain('RRULE:FREQ=DAILY;COUNT=4')
  expect(raw).toContain('TRIGGER:PT30M')
  expect(raw).toContain('TRIGGER:-PT120M')
  expect(snapshot.todos).toHaveLength(2)
  for(const t of snapshot.todos)t.status=t.source.kind==='habit'?'abandoned':'done'
  snapshot.habits=[];snapshot.repeats=[]
  const settled=iosCalendar(snapshot,'2026-11-02')
  expect(settled).toContain('SUMMARY:✓ Review')
  expect(settled).not.toContain('Run')
  expect(settled).not.toContain('VALARM')
})

it('projects an endless schedule compactly and stops holiday dates at the published calendar',async (test)=>{
  const { iosCalendar }=await import('../src/ios-calendar.ts')
  const { service }=await open(test)
  const repeatStartDate='2026-11-01'
  await apply(service,{ kind:'createRepeat',input:{ name:'Daily',rule:{ repeatMode:'daily',repeatEndMode:'forever',repeatStartDate } } })
  const snapshot=await service.snapshot()
  const schedule=snapshot.repeats[0]!.schedule
  const view=()=>iosCalendar(snapshot,repeatStartDate).replaceAll('\r\n ','')
  expect(view()).toContain('RRULE:FREQ=DAILY\r\n')
  schedule.rule={ repeatMode:'monthly',repeatConfig:{ monthlyType:'day',day:31 },repeatEndMode:'forever',repeatStartDate }
  expect(view()).toContain('BYMONTHDAY=31,-1;BYSETPOS=1')
  schedule.rule={ repeatMode:'custom',repeatConfig:{ intervalUnit:'week',interval:2,week:{ weekdays:[1,3] } },repeatEndMode:'forTimes',repeatTimes:6,repeatStartDate }
  expect(view()).toContain('WEEKLY;INTERVAL=5;COUNT=3')
  expect(view()).toContain('WEEKLY;INTERVAL=5;COUNT=2')
  schedule.rule={ repeatMode:'workdays',repeatEndMode:'forever',repeatStartDate }
  expect(view()).toContain('RDATE:20261103')
  expect(view()).not.toContain('20280101T')
})

it('converts only open habit occurrences and counts distinct Monday-week check-ins across undo and rollover', async (test) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  test.onTestFinished(() => { vi.useRealTimers() })
  vi.setSystemTime(new Date('2026-12-27T02:00:00Z'))
  const { service } = await open(test)
  const id = (await apply(service, { kind: 'createHabit', input: {
    goalIds: [], name: 'Jump', rule: { repeatMode: 'daily', repeatEndMode: 'forever', repeatStartDate: '2026-12-24' },
  } })).output.id
  await apply(service, { kind: 'settleOverdue', today: '2026-12-27' })
  const old = (await service.snapshot()).todos.find(t => t.planDate === '2026-12-26')!
  await apply(service, { kind: 'transition', collection: 'todos', id: old.id, expectedRevision: old.revision,
    action: 'complete', doneAt: '2026-12-26T01:00:00Z' })
  const owner = async () => (await service.snapshot()).habits[0]!
  await apply(service, { kind: 'updateHabit', id, expectedRevision: (await owner()).revision, input: {
    rule: { repeatMode: 'weeklyGoal', repeatConfig: { days: 2 }, repeatEndMode: 'forever', repeatStartDate: '2026-12-24' },
  } })
  expect((await service.snapshot()).todos.map(t => t.id)).toEqual([old.id])
  expect(await owner()).toMatchObject({ cycleTodoId: null, completedCount: 1, currentStreak: 0 })
  const check = async (doneAt: string) => service.execute({ kind: 'transition', collection: 'habits', id,
    expectedRevision: (await owner()).revision, action: 'complete', doneAt }, key())
  expect((await check('2026-12-25T23:00:00Z')).status).toBe('rejected')
  expect((await check('2026-12-27T01:00:00Z')).status).toBe('applied')
  expect((await check('2026-12-24T01:00:00Z')).status).toBe('applied')
  expect(await owner()).toMatchObject({ completedCount: 3, currentStreak: 1, longestStreak: 1 })
  const latest = (await service.snapshot()).todos.find(t => t.planDate === '2026-12-27')!
  await apply(service, { kind: 'transition', collection: 'todos', id: latest.id,
    expectedRevision: latest.revision, action: 'restore' })
  expect(await owner()).toMatchObject({ completedCount: 2, currentStreak: 1 })
  vi.setSystemTime(new Date('2027-01-04T02:00:00Z'))
  expect(await owner()).toMatchObject({ currentStreak: 0, longestStreak: 1 })
  expect((await service.snapshot()).todos).toHaveLength(2)
})

it('alerts once on the remaining eligible days and removes the weekly calendar alert after check-in', async (test) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  test.onTestFinished(() => { vi.useRealTimers() })
  const { iosCalendar } = await import('../src/ios-calendar.ts')
  const { service } = await open(test)
  const now = (day: number) => '2026-12-' + day + 'T14:00:00Z'
  vi.setSystemTime(new Date(now(25)))
  const id = (await apply(service, { kind: 'createHabit', input: {
    goalIds: [], name: 'Run', reminder: { times: ['21:00', '09:00'] },
    rule: { repeatMode: 'weeklyGoal', repeatConfig: { days: 2 }, repeatEndMode: 'forever', repeatStartDate: '2026-12-21' },
  } })).output.id
  const sync = async (day: number) => {
    vi.setSystemTime(new Date(now(day)))
    await apply(service, { kind: 'syncDue', now: now(day), timeZone: 'Asia/Shanghai' })
    return service.snapshot()
  }
  expect((await sync(25)).notifications).toHaveLength(0)
  expect((await sync(26)).notifications).toMatchObject([{ slotDate: '2026-12-26', slotTime: '09:00' }])
  expect((await sync(26)).notifications).toHaveLength(1)
  await apply(service, { kind: 'transition', collection: 'habits', id, expectedRevision: 1, action: 'complete' })
  expect((await sync(26)).notifications).toHaveLength(0)
  const sunday = await sync(27)
  expect(sunday.notifications).toMatchObject([{ slotDate: '2026-12-27', slotTime: '09:00' }])
  expect(iosCalendar(sunday, '2026-12-27').match(/BEGIN:VALARM/g)).toHaveLength(1)
  await apply(service, { kind: 'transition', collection: 'habits', id, expectedRevision: 2, action: 'complete' })
  const done = await sync(27)
  expect(done.notifications).toHaveLength(0)
  expect(iosCalendar(done, '2026-12-27')).not.toContain('BEGIN:VALARM')
  expect((await sync(28)).todos).toHaveLength(2)
})
