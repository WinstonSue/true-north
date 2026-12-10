/** Real SQLite transactions preserve travel data, exact retries, event delivery and compensation across restarts. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it, onTestFinished } from 'vitest'
import Travel from '../src/index.ts'
import type * as T from '../src/types.ts'
import { receiptSchema } from '../src/schema.ts'
const draft: T.TripInput = {
  title: 'Weekend trip',
  legs: [
    {
      key: 'out',
      origin: 'Shanghai',
      destination: 'Hangzhou',
      mode: 'train',
      departAt: '2026-11-20T08:00',
      arriveAt: '2026-11-20T10:00',
    },
  ],
  activities: [
    {
      key: 'lake',
      kind: 'attraction',
      title: 'West Lake',
      startAt: '2026-11-20T11:00',
    },
  ],
  actions: [
    {
      title: 'Visit lake',
      activityKey: 'lake',
      scheduleMode: 'absolute',
      absoluteDueAt: '2026-11-20T11:00',
      completionEffect: 'complete_activity',
    },
  ],
}
const key = (value: string): T.TravelCommandId => brandString<T.TravelCommandId>(value)
async function fixture(path?: string): Promise<{
  ctx: Context
  path: string
}> {
  const directory = path ? null : await mkdtemp(join(tmpdir(), 'true-north-travel-test-'))
  if (directory)
    onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const databasePath = path ?? join(directory!, 'travel.sqlite'), ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(Travel, { databasePath, maxTripComponents: 1000, eventBatchSize: 100 })
  return { ctx, path: databasePath }
}
it('commits an aggregate, one receipt and one event for concurrent unchanged retries', async () => {
  const { ctx } = await fixture(), command: T.TravelCommand = { kind: 'createTrip', input: draft }
  const results = await Promise.all([
    ctx.trueNorthTravel.execute(command, key('create')),
    ctx.trueNorthTravel.execute(command, key('create')),
  ])
  expect(results.map(row => row.status)).toEqual(['applied', 'noop'])
  expect((await ctx.trueNorthTravel.snapshot()).trips).toHaveLength(1)
  expect(await ctx.trueNorthTravel.pendingEvents()).toHaveLength(1)
  expect(await ctx.trueNorthTravel.execute({
    ...command,
    input: {
      ...draft,
      title: 'Different request',
    },
  }, key('create'))).toMatchObject({
    status: 'rejected',
    code: 'idempotencyCollision',
  })
  expect((await ctx.trueNorthTravel.snapshot()).trips[0]?.title).toBe('Weekend trip')
})
it('reopens its own fresh database and replays receipts without duplicating durable facts', async () => {
  const first = await fixture(), command: T.TravelCommand = { kind: 'createTrip', input: draft }
  const created = await first.ctx.trueNorthTravel.execute(command, key('reopen'))
  const before = await first.ctx.trueNorthTravel.snapshot(), events = await first.ctx.trueNorthTravel.pendingEvents()
  await first.ctx.fiber.dispose()
  const second = await fixture(first.path)
  expect(await second.ctx.trueNorthTravel.snapshot()).toEqual(before)
  expect(await second.ctx.trueNorthTravel.execute(command, key('reopen'))).toEqual({ ...created, status: 'noop' })
  expect(await second.ctx.trueNorthTravel.pendingEvents()).toEqual(events)
  await second.ctx.trueNorthTravel.acknowledgeEvent(events[0]!.id)
  await second.ctx.fiber.dispose()
  const third = await fixture(first.path)
  expect(await third.ctx.trueNorthTravel.pendingEvents()).toEqual([])
})
it('rolls back all aggregate effects when receipt persistence fails', async () => {
  const { ctx, path } = await fixture()
  await ctx.trueNorthTravel.execute({ kind: 'createTrip', input: draft }, key('seed'))
  const before = await ctx.trueNorthTravel.snapshot(), trip = before.trips[0]!, file = new DatabaseSync(path)
  try {

    file.exec("CREATE TRIGGER refuse_receipt BEFORE INSERT ON travel_receipt WHEN NEW.id = 'fail' BEGIN SELECT RAISE(ABORT, 'test receipt failure'); END")
  }
  finally {
    file.close()
  }
  await expect(ctx.trueNorthTravel.execute({
    kind: 'completeAction',
    id: trip.actions[0]!.id,
    expectedRevision: 1,
  }, key('fail'))).rejects.toMatchObject({
    code: 'travel/storage',
  })
  expect(await ctx.trueNorthTravel.snapshot()).toEqual(before)
  expect(await ctx.trueNorthTravel.pendingEvents()).toHaveLength(1)
})
it('stores completion inverses and resumes exact reviewed compensation after restart', async () => {
  const first = await fixture()
  await first.ctx.trueNorthTravel.execute({ kind: 'createTrip', input: draft }, key('seed'))
  const trip = (await first.ctx.trueNorthTravel.snapshot()).trips[0]!, action = trip.actions[0]!
  await first.ctx.trueNorthTravel.execute({ kind: 'completeAction', id: action.id, expectedRevision: 1 }, key('complete'))
  await first.ctx.fiber.dispose()
  const second = await fixture(first.path), command: T.TravelCommand = { kind: 'restoreAction', id: action.id, expectedRevision: 2 }
  expect(await second.ctx.trueNorthTravel.execute(command, key('restore'))).toMatchObject({ status: 'applied' })
  expect(await second.ctx.trueNorthTravel.execute(command, key('restore'))).toMatchObject({ status: 'noop' })
  const restored = (await second.ctx.trueNorthTravel.snapshot()).trips[0]!
  expect(restored.actions[0]?.status).toBe('pending')
  expect(restored.activities[0]?.status).toBe('planned')
  expect((await second.ctx.trueNorthTravel.pendingEvents()).map(event => event.kind)).toEqual([
    'tripCreated',
    'actionCompleted',
    'actionRestored',
  ])
})
it('publishes committed snapshots and stops admission when its owner unloads', async () => {

  const
    { ctx } = await fixture(),
    service = ctx.trueNorthTravel,
    cancellation = new AbortController(),
    stream = service.watch(cancellation.signal)[Symbol.asyncIterator]()
  expect((await stream.next()).value).toMatchObject({ trips: [] })
  const update = stream.next()
  await service.execute({ kind: 'createTrip', input: draft }, key('create'))
  const updated = await update
  if (updated.done) throw new Error('Travel observation ended before the committed replacement')
  expect(updated.value.trips).toHaveLength(1)
  cancellation.abort()
  expect((await stream.next()).done).toBe(true)
  await ctx.fiber.dispose()
  await expect(service.snapshot()).rejects.toMatchObject({ code: 'travel/closed' })
})
it('refuses unknown database generations instead of modifying them', async () => {
  const root = await mkdtemp(join(tmpdir(), 'true-north-travel-generation-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const path = join(root, 'travel.sqlite'), file = new DatabaseSync(path)
  try {
    file.exec('PRAGMA user_version = 99')
  }
  finally {
    file.close()
  }
  await expect(fixture(path)).rejects.toMatchObject({ code: 'travel/schema-version' })
  const observed = new DatabaseSync(path, { readOnly: true })
  try {
    expect(observed.prepare('PRAGMA user_version').get()?.user_version).toBe(99)
  }
  finally {
    observed.close()
  }
})
it.each(['wrong-parent', 'duplicate-id', 'wrong-key', 'missing-reference', 'wrong-dispatch-source'])('refuses inconsistent durable aggregate %s before exposing or mutating it', async (damage) => {
  const { ctx, path } = await fixture()
  await ctx.trueNorthTravel.execute({ kind: 'createTrip', input: draft }, key('seed'))
  const trip = (await ctx.trueNorthTravel.snapshot()).trips[0]!
  if (damage === 'wrong-parent') trip.legs[0]!.tripId = 'other-trip' as T.TravelId
  if (damage === 'duplicate-id') trip.actions[0]!.id = trip.legs[0]!.id
  if (damage === 'wrong-key') trip.id = 'other-key' as T.TravelId
  if (damage === 'missing-reference') trip.actions[0]!.activityId = 'missing' as T.TravelId
  if (damage === 'wrong-dispatch-source') trip.actions[0]!.dispatchSnapshot = {
    title: 'Captured task', dueDate: '2026-11-20', dueTime: '11:00', resourceUri: 'tn://travel/actions/another-action',
  }
  const file = new DatabaseSync(path)
  try { file.prepare('UPDATE travel_trip SET value = ?').run(JSON.stringify(trip)) } finally { file.close() }
  await expect(ctx.trueNorthTravel.snapshot()).rejects.toMatchObject({ code: 'travel/storage' })
  await expect(ctx.trueNorthTravel.execute({ kind: 'createTrip', input: draft }, key('after-damage'))).rejects.toMatchObject({ code: 'travel/storage' })
  expect(await ctx.trueNorthTravel.pendingEvents()).toHaveLength(1)
})

it('projects original ownership from older receipts without rewriting their committed decision', async () => {
  const f = await fixture()
  await f.ctx.trueNorthTravel.execute({ kind: 'createTrip', input: draft }, key('legacy-trip'))
  const action = (await f.ctx.trueNorthTravel.snapshot()).trips[0]!.actions[0]!
  const first: T.TravelCommand = { kind: 'recordExternalLink', target: 'actions', id: action.id,
    expectedRevision: action.revision, externalUri: 'tn://growth/todos/existing' }
  const owned = await f.ctx.trueNorthTravel.execute(first, key('owned-link'))
  if (owned.status !== 'applied') throw new Error('Expected the original link mutation')
  const second: T.TravelCommand = { ...first, expectedRevision: owned.resource.revision }
  expect(await f.ctx.trueNorthTravel.execute(second, key('preexisting-link'))).toMatchObject({ status: 'noop' })
  const file = new DatabaseSync(f.path)
  try {
    const rows = file.prepare('SELECT id, value FROM travel_receipt WHERE id IN (?, ?)').all('owned-link', 'preexisting-link')
    for (const row of rows) {
      if (typeof row.value !== 'string' || typeof row.id !== 'string') throw new Error('Expected durable receipt fields')
      const receipt = receiptSchema.parse(JSON.parse(row.value))
      delete receipt.output.effectApplied
      file.prepare('UPDATE travel_receipt SET value = ? WHERE id = ?').run(JSON.stringify(receipt), row.id)
    }
  } finally { file.close() }
  expect(await f.ctx.trueNorthTravel.execute(first, key('owned-link'))).toMatchObject({ status: 'noop', output: { effectApplied: true } })
  expect(await f.ctx.trueNorthTravel.execute(second, key('preexisting-link'))).toMatchObject({ status: 'noop', output: { effectApplied: false } })
  const stored = new DatabaseSync(f.path)
  try {
    const row = stored.prepare('SELECT value FROM travel_receipt WHERE id = ?').get('owned-link')
    if (typeof row?.value !== 'string') throw new Error('Expected the original stored receipt')
    const receipt = receiptSchema.parse(JSON.parse(row.value))
    expect(receipt.status).toBe('applied')
    expect(receipt.output.effectApplied).toBeUndefined()
  } finally { stored.close() }
})
