/** SQLite-backed reminder admission preserves original slot policies, identity, preferences and recovery. */
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it, vi, type TestContext } from 'vitest'
import Growth from '../src/index.ts'
import { defaultGrowthReminders } from '../src/reminders.ts'
import type * as G from '../src/types.ts'

const key = () => brandString<G.GrowthCommandId>(randomUUID())
async function fixture(test: TestContext, existing?: string) {
  const root = await mkdtemp(join(tmpdir(), 'growth-reminders-')),
    ctx = new Context(),
    path = existing ?? join(root, 'growth.sqlite')
  test.onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await ctx.plugin(Growth, {
    databasePath: path,
    catchUpBatchSize: 20,
    eventBatchSize: 100,
    maintenanceIntervalMs: 0,
    maintenanceRetryDelayMs: 1000,
    notificationRetryDelayMs: 1000,
    timeZone: 'Asia/Shanghai',
  })
  const apply = async (command: G.GrowthCommand, id = key()) => {
    const result = await ctx.trueNorthGrowth.execute(command, id)
    if (!('output' in result)) throw new Error(JSON.stringify(result))
    return result
  }
  return {
    ctx,
    path,
    service: ctx.trueNorthGrowth,
    apply,
    sync: (now: string) => apply({ kind: 'syncDue', now, timeZone: 'Asia/Shanghai' }),
  }
}

it('queues a single advance reminder across local day boundaries for both tasks and todos', async (test) => {
  const f = await fixture(test)
  const goal = await f.apply({ kind: 'createGoal', input: { name: 'Book', type: 'vision' } })
  await f.apply({ kind: 'createTask', input: {
    name: 'Draft', goalId: goal.output.id, endAt: '2026-11-16T15:45:00Z',
    reminder: { currentTimes: [], overdueTimes: [], beforeEndMinutes: 4320 },
  } })
  await f.apply({ kind: 'createTodo', input: {
    name: 'Submit', planDate: '2026-11-14', planStartTime: '00:00', planEndTime: '00:15',
    reminder: { todayTimes: [], overdueTimes: [], beforeEndMinutes: 30 },
  } })
  await f.sync('2026-11-13T15:44:00Z')
  expect(await f.service.pendingNotifications()).toHaveLength(0)
  await f.sync('2026-11-13T15:45:00Z')
  await f.sync('2026-11-13T15:46:00Z')
  expect((await f.service.pendingNotifications()).map(row => [row.title, row.slotDate, row.slotTime]).sort()).toEqual([
    ['Draft', '2026-11-13', '23:45'], ['Submit', '2026-11-13', '23:45'],
  ])
})

it('keeps todo, task and habit slots distinct and repeats unknown delivery with the same identity after restart', async (test) => {
  const f = await fixture(test),
    goal = await f.apply({ kind: 'createGoal', input: { name: 'Health', type: 'vision' } })
  await f.apply({ kind: 'createTodo', input: { name: 'Today', planDate: '2026-11-13', planStartTime: '09:00' } })
  await f.apply({ kind: 'createTodo', input: { name: 'Overdue', planDate: '2026-11-12' } })
  await f.apply({
    kind: 'createTask',
    input: {
      name: 'Active task',
      goalId: goal.output.id,
      startAt: '2026-11-13T01:00:00.000Z',
      endAt: '2026-11-15T01:00:00.000Z',
    },
  })
  await f.apply({
    kind: 'createHabit',
    input: {
      name: 'Daily walk',
      goalIds: [goal.output.id],
      rule: { repeatMode: 'daily', repeatEndMode: 'forever', repeatStartDate: '2026-11-13' },
    },
  })
  const command: G.GrowthCommand = { kind: 'syncDue', now: '2026-11-13T10:00:00.000Z', timeZone: 'Asia/Shanghai' },
    id = key()
  const admitted = await f.apply(command, id)
  expect(await f.service.execute(command, id)).toEqual({ ...admitted, status: 'noop' })
  const first = await f.service.pendingNotifications()
  expect(first.map(value => [value.kind, value.title, value.slotTime]).sort()).toEqual([
    ['task', 'Active task', '09:00'],
    ['todo', 'Overdue', '08:00'],
    ['todo', 'Today', '09:00'],
  ])
  await f.sync('2026-11-13T10:00:01.000Z')
  expect(await f.service.pendingNotifications()).toEqual(first)
  await f.ctx.fiber.dispose()
  const reopened = await fixture(test, f.path)
  expect(await reopened.service.pendingNotifications()).toEqual(first)
  await reopened.service.acknowledgeNotifications(first.map(value => value.id))
  await reopened.service.acknowledgeNotifications(first.map(value => value.id))
  expect(await reopened.service.pendingNotifications()).toEqual([])
  expect((await reopened.service.snapshot()).notifications).toHaveLength(3)
  await reopened.sync('2026-11-13T13:00:00.000Z')
  const evening = await reopened.service.pendingNotifications()
  expect(evening.filter(value => value.kind === 'habit')).toHaveLength(1)
  expect(evening.some(value => value.kind === 'todo' && value.title === 'Daily walk')).toBe(false)
})

it('versions reminder preferences independently and keeps explicit empty per-entity overrides', async (test) => {
  const f = await fixture(test),
    settings = defaultGrowthReminders()
  settings.todo.todayTimes = ['10:00', 'planStart']
  const changed = await f.apply({ kind: 'updateReminders', expectedRevision: 0, input: settings })
  expect(changed.resource.revision).toBe(1)
  expect(
    await f.service.execute({ kind: 'updateReminders', expectedRevision: 0, input: defaultGrowthReminders() }, key()),
  ).toMatchObject({ status: 'conflict', actualRevision: 1 })
  await f.apply({
    kind: 'createTodo',
    input: { name: 'One matching slot', planDate: '2026-11-13', planStartTime: '10:00' },
  })
  await f.apply({
    kind: 'createTodo',
    input: { name: 'Disabled reminder', planDate: '2026-11-13', reminder: { todayTimes: [], overdueTimes: [] } },
  })
  await f.sync('2026-11-13T12:00:00.000Z')
  expect(await f.service.pendingNotifications()).toHaveLength(1)
  settings.todo.todayTimes = ['25:00']
  expect(
    await f.service.execute({ kind: 'updateReminders', expectedRevision: 1, input: settings }, key()),
  ).toMatchObject({ status: 'rejected', code: 'invalidInput' })
  expect((await f.service.snapshot()).reminderSettings.settings.todo.todayTimes).toEqual(['10:00', 'planStart'])
})

it('keeps the pending todo reminder identity when its repeating template is removed', async (test) => {
  const f = await fixture(test)
  await f.apply({ kind: 'createRepeat', input: {
    name: 'Refill the water',
    rule: { repeatMode: 'daily', repeatEndMode: 'forever', repeatStartDate: '2026-11-13' },
    reminder: { todayTimes: ['09:00'], overdueTimes: [] },
  } })
  const [repeat] = (await f.service.snapshot()).repeats
  await f.sync('2026-11-13T01:00:00.000Z')
  const queued = await f.service.pendingNotifications()
  expect(queued).toHaveLength(1)
  expect(queued[0]?.entityId).toBe(repeat!.cycleTodoId)
  await f.apply({ kind: 'delete', collection: 'repeats', id: repeat!.id, expectedRevision: repeat!.revision })
  await f.sync('2026-11-13T01:02:00.000Z')
  expect(await f.service.pendingNotifications()).toEqual(queued)
  await f.service.acknowledgeNotifications(queued.map(value => value.id))
  await f.sync('2026-11-13T01:05:00.000Z')
  expect(await f.service.pendingNotifications()).toEqual([])
  expect((await f.service.snapshot()).notifications.map(value => value.id)).toEqual(queued.map(value => value.id))
})

it('retains historical suppressed slots after restart without deleting deduplication or hiding a later slot', async (test) => {
  const f = await fixture(test)
  await f.apply({ kind: 'createTodo', input: { name: 'Overdue review', planDate: '2026-11-12' } })
  await f.sync('2026-11-13T13:00:00.000Z')
  const notification = (await f.service.snapshot()).notifications[0]!
  expect(notification.slotTime).toBe('21:00')
  await f.ctx.fiber.dispose()
  const database = new DatabaseSync(f.path)
  try {
    database.prepare('UPDATE growth_notification SET dismissed = 1 WHERE entity_id = ?').run(notification.entityId)
  } finally {
    database.close()
  }
  const reopened = await fixture(test, f.path)
  expect((await reopened.service.snapshot()).notifications).toHaveLength(0)
  await reopened.sync('2026-11-13T13:01:00.000Z')
  expect((await reopened.service.snapshot()).notifications).toHaveLength(0)
  expect(await reopened.service.pendingNotifications()).toEqual([])
  await reopened.sync('2026-11-14T00:00:00.000Z')
  expect((await reopened.service.snapshot()).notifications[0]).toMatchObject({
    slotDate: '2026-11-14',
    slotTime: '08:00',
  })
})

it('filters overdue task slots before its actual deadline and retires completed habit occurrence delivery', async (test) => {
  const f = await fixture(test),
    goal = await f.apply({ kind: 'createGoal', input: { name: 'Review', type: 'vision' } })
  await f.apply({
    kind: 'createTask',
    input: {
      name: 'Deadline task',
      goalId: goal.output.id,
      startAt: '2026-11-12T01:00:00.000Z',
      endAt: '2026-11-13T01:30:00.000Z',
    },
  })
  const habit = await f.apply({
    kind: 'createHabit',
    input: {
      name: 'Review habit',
      goalIds: [goal.output.id],
      rule: { repeatMode: 'daily', repeatEndMode: 'forever', repeatStartDate: '2026-11-13' },
    },
  })
  await f.sync('2026-11-13T13:00:00.000Z')
  const pending = await f.service.pendingNotifications()
  expect(pending.filter(value => value.kind === 'task').map(value => value.slotTime)).toEqual(['21:00'])
  const current = (await f.service.snapshot()).habits.find(row => row.id === habit.output.id)!
  await f.apply({
    kind: 'transition',
    collection: 'todos',
    id: current.cycleTodoId!,
    expectedRevision: 1,
    action: 'complete',
  })
  expect((await f.service.pendingNotifications()).some(value => value.kind === 'habit')).toBe(false)
  expect((await f.service.snapshot()).notifications.some(value => value.kind === 'habit')).toBe(false)
})

it('rolls back due admission and every overdue effect when the next holiday year is unsupported', async (test) => {
  const f = await fixture(test),
    goal = await f.apply({ kind: 'createGoal', input: { name: 'Holiday schedule', type: 'vision' } })
  await f.apply({
    kind: 'createHabit',
    input: {
      name: 'Workday walk',
      goalIds: [goal.output.id],
      rule: { repeatMode: 'workdays', repeatEndMode: 'forever', repeatStartDate: '2027-12-31' },
    },
  })
  const before = await f.service.snapshot()
  expect(
    await f.service.execute({ kind: 'syncDue', now: '2028-01-02T12:00:00.000Z', timeZone: 'Asia/Shanghai' }, key()),
  ).toMatchObject({ status: 'rejected', code: 'invalidRepeat' })
  expect(await f.service.snapshot()).toEqual(before)
  expect(await f.service.pendingNotifications()).toEqual([])
})

it('adds reminder tables to generation two without changing existing records or receipt replay', async (test) => {
  const f = await fixture(test),
    id = key(),
    command: G.GrowthCommand = { kind: 'createTodo', input: { name: 'Generation two', planDate: '2026-11-13' } },
    created = await f.apply(command, id)
  await f.ctx.fiber.dispose()
  const database = new DatabaseSync(f.path)
  try {
    database.exec('DROP TABLE growth_notification')
    database.exec('DROP TABLE growth_settings')
    database.exec('PRAGMA user_version = 2')
  } finally {
    database.close()
  }
  const reopened = await fixture(test, f.path)
  expect(await reopened.service.execute(command, id)).toEqual({ ...created, status: 'noop' })
  expect((await reopened.service.snapshot()).reminderSettings).toEqual({
    revision: 0,
    settings: defaultGrowthReminders(),
  })
})

it('completes the last bounded workday occurrence without requiring next-year holiday data', async (test) => {
  const f = await fixture(test)
  await f.apply({
    kind: 'createRepeat',
    input: {
      name: 'Last supported workday',
      rule: {
        repeatMode: 'workdays',
        repeatStartDate: '2027-12-31',
        repeatEndMode: 'toDate',
        repeatEndDate: '2027-12-31',
      },
    },
  })
  const occurrence = (await f.service.snapshot()).todos[0]!
  await f.apply({ kind: 'transition', collection: 'todos', id: occurrence.id, expectedRevision: 1, action: 'complete' })
  const saved = await f.service.snapshot()
  expect(saved.repeats[0]).toMatchObject({ status: 'ended', cycleTodoId: null })
  expect(saved.todos).toHaveLength(1)
  expect(saved.todos[0]).toMatchObject({ status: 'done', revision: 2 })
})

it('contains a throwing change observer and continues delivering committed changes to later observers', async (test) => {
  const f = await fixture(test),
    error = new Error('Observer failed'),
    reported = vi.spyOn(f.ctx.logger, 'error').mockImplementation(() => {}),
    observed = vi.fn()
  test.onTestFinished(() => {
    reported.mockRestore()
  })
  const first = f.service.observeChanges(() => {
      throw error
    }),
    second = f.service.observeChanges(observed)
  test.onTestFinished(() => {
    first()
    second()
  })
  expect(
    await f.apply({ kind: 'createTodo', input: { name: 'Committed anyway', planDate: '2026-11-13' } }),
  ).toMatchObject({ status: 'applied' })
  expect(observed).toHaveBeenCalledOnce()
  expect(reported).toHaveBeenCalledWith(error)
})

it('runs autonomous due admission without a Workflow consumer and drains its timer on service disposal', async (test) => {
  const root = await mkdtemp(join(tmpdir(), 'growth-autonomous-')),
    ctx = new Context()
  test.onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await ctx.plugin(Growth, {
    databasePath: join(root, 'growth.sqlite'),
    catchUpBatchSize: 20,
    eventBatchSize: 100,
    maintenanceIntervalMs: 5,
    maintenanceRetryDelayMs: 1000,
    notificationRetryDelayMs: 1000,
    timeZone: 'UTC',
  })
  await ctx.trueNorthGrowth.execute(
    {
      kind: 'createTodo',
      input: {
        name: 'Autonomous reminder',
        planDate: '2020-01-01',
        reminder: { todayTimes: ['00:00'], overdueTimes: ['00:00'] },
      },
    },
    key(),
  )
  const stop = new AbortController(),
    signal = AbortSignal.any([stop.signal, AbortSignal.timeout(10000)])
  try {
    for await (const snapshot of ctx.trueNorthGrowth.watch(signal))
      if (snapshot.notifications.length) {
        const value = snapshot.notifications[0]!
        expect(value).toMatchObject({ title: 'Autonomous reminder', slotTime: '00:00' })
        expect(value.slotDate).toBe(new Date(value.occurredAt).toISOString().slice(0, 10))
        break
      }
  } finally {
    stop.abort()
  }
  expect(await ctx.trueNorthGrowth.pendingNotifications()).toHaveLength(1)
  await ctx.fiber.dispose()
})

it('returns noop without inserting receipts during idle syncDue maintenance ticks', async (test) => {
  const f = await fixture(test)
  const first = await f.service.execute({ kind: 'syncDue', now: '2026-11-13T10:00:00.000Z', timeZone: 'Asia/Shanghai' }, key())
  expect(first).toMatchObject({ status: 'noop', output: { affected: 0 } })
  const second = await f.service.execute({ kind: 'syncDue', now: '2026-11-13T10:01:00.000Z', timeZone: 'Asia/Shanghai' }, key())
  expect(second).toMatchObject({ status: 'noop', output: { affected: 0 } })
  const db = new DatabaseSync(f.path, { readOnly: true })
  try {
    expect(db.prepare('SELECT count(*) AS count FROM growth_receipt').get()?.count).toBe(0)
  } finally { db.close() }
})

it('persists agenda visibility independently of reminders and rejects stale edits', async (test) => {
  const f = await fixture(test)
  const initial = await f.service.snapshot()
  expect(initial.agendaSettings).toEqual({ revision: 0, settings: { todo: 3, repeat: null, habit: null } })
  const input = { todo: 0, repeat: 5, habit: null }
  await f.apply({ kind: 'updateAgenda', expectedRevision: 0, input })
  const reopened = await fixture(test, f.path)
  expect(await reopened.service.snapshot()).toMatchObject({
    agendaSettings: { revision: 1, settings: input }, reminderSettings: initial.reminderSettings,
  })
  expect(await reopened.service.execute({ kind: 'updateAgenda', expectedRevision: 0, input }, key())).toMatchObject({ status: 'conflict' })
})

it('groups seven overdue repeat occurrences per source and slot and excludes corrected items', async (test) => {
  const f = await fixture(test)
  for (const name of ['Walk', 'Read']) {
    await f.apply({ kind: 'createRepeat', input: { name, rule: {
      repeatMode: 'daily', repeatStartDate: '2026-11-01', repeatEndMode: 'forever',
    }, reminder: { todayTimes: [], overdueTimes: ['08:00', '21:00'] } } })
  }
  await f.sync('2026-11-08T04:00:00Z')
  await f.sync('2026-11-08T04:01:00Z')
  const snapshot = await f.service.snapshot()
  expect(snapshot.todos).toHaveLength(16)
  expect(snapshot.notifications.map(row => row.title).sort()).toEqual(['Read × 7', 'Walk × 7'])
  for (const row of snapshot.todos.filter(t => t.name === 'Walk' && t.planDate < '2026-11-03')) {
    await f.apply({ kind: 'transition', collection: 'todos', action: 'complete', id: row.id, expectedRevision: row.revision })
  }
  await f.sync('2026-11-08T13:00:00Z')
  const updated = await f.service.snapshot()
  expect(updated.notifications.map(row => row.title).sort()).toEqual(['Read × 7', 'Walk × 5'])
  expect(updated.todos).toHaveLength(16)
})
