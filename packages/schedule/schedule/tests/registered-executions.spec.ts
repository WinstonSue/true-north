/** Registered admissions retain exact identity across uncertainty without creating a Session. */
import { expect, it, onTestFinished, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ScheduleInvocationId, ScheduleRequestId, ScheduleInvocation } from '../src/execution-types.ts'
import { harness, gatedScheduleBackend } from './harness.ts'
import { MemoryMediaPool } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'

const request = (id: string) => brandString<ScheduleRequestId>(id)
const input = { title: 'Daily workflow', timing: { kind: 'every' as const, every_seconds: 3600 },
  execution: { kind: 'fixture', payload: { definitionVersion: 1 } } }

it('creates, runs, paginates and deletes a registered task without Session admission', async () => {
  const f = await harness()
  onTestFinished(() => f.ctx.fiber.dispose())
  const execute = vi.fn(async (_invocation: ScheduleInvocation) => ({ reference: 'tn://workflow/plans/one' }))
  f.ctx.effect(() => f.service.registerExecutor('fixture', { resolve: async value => value, execute }))
  const task = await f.service.create({ ...input, requestId: request('create-one') })
  expect(await f.service.create({ ...input, requestId: request('create-one') })).toEqual(task)
  expect(task).not.toHaveProperty('prompt')
  expect(task).not.toHaveProperty('target')
  expect(await f.service.run({ id: task.id, requestId: request('run-one') })).toMatchObject({
    id: task.id, scheduledAt: task.scheduledAt, lastDelivery: { reference: 'tn://workflow/plans/one' },
  })
  await f.service.run({ id: task.id, requestId: request('run-one') })
  expect(execute).toHaveBeenCalledTimes(1)
  expect(await f.service.catalog()).toHaveLength(1)
  const history = await f.service.history({ id: task.id, limit: 1 })
  expect(history).toMatchObject({ execution: true, records: [{ reference: 'tn://workflow/plans/one' }] })
  expect(f.resolve).not.toHaveBeenCalled()
  expect(f.createSession).not.toHaveBeenCalled()
  expect(f.stat).not.toHaveBeenCalled()
  await expect(f.service.create({ ...input, requestId: request('create-one'), title: 'Changed' })).rejects.toThrow('different content')
  expect(await f.service.edit({ id: task.id, action: 'delete' })).toEqual({ id: task.id, deleted: true })
  expect(await f.service.catalog()).toEqual([])
})

it('replays a frozen pending invocation after restart even after the next execution selection changes', async () => {
  const pool = new MemoryMediaPool()
  const first = await harness({ pool })
  onTestFinished(() => first.ctx.fiber.dispose())
  const plans = new Map<ScheduleInvocationId, ScheduleInvocation>()
  const accept = (invocation: ScheduleInvocation) => {
    const prior = plans.get(invocation.id)
    if (prior) expect(invocation).toEqual(prior)
    else plans.set(invocation.id, structuredClone(invocation))
    return { reference: `tn://workflow/plans/${invocation.id}` }
  }
  first.ctx.effect(() => first.service.registerExecutor('fixture', {
    resolve: async value => value,
    execute: async (invocation) => { accept(invocation); throw new Error('Reply lost after plan commit') },
  }))
  const task = await first.service.create(input)
  await expect(first.service.run({ id: task.id, requestId: request('retry') })).rejects.toThrow('Reply lost')
  await first.service.edit({ id: task.id, action: 'update', patch: {
    execution: { kind: 'fixture', payload: { definitionVersion: 2 } }, active: false,
  } })
  await first.ctx.fiber.dispose()
  const second = await harness({ pool })
  onTestFinished(() => second.ctx.fiber.dispose())
  second.ctx.effect(() => second.service.registerExecutor('fixture', { resolve: async value => value, execute: async invocation => accept(invocation) }))
  await vi.waitFor(async () =>{  expect(await second.service.view({ id: task.id })).toMatchObject({
    execution: { payload: { definitionVersion: 2 } }, status: 'paused', lastDelivery: { requestId: 'retry' },
  }) })
  expect(plans.size).toBe(1)
  expect([...plans.values()][0]?.execution.payload).toEqual({ definitionVersion: 1 })
  expect(await second.service.view({ id: task.id })).not.toHaveProperty('pending')
})

it('aborts and drains accepted executor callbacks before registration disposal settles', async () => {
  const f = await harness()
  onTestFinished(() => f.ctx.fiber.dispose())
  const started = Promise.withResolvers<undefined>(), settled = Promise.withResolvers<undefined>()
  const unregister = f.service.registerExecutor('fixture', { resolve: async value => value,
    execute: async (_invocation, signal) => {
      started.resolve(undefined)
      await new Promise<void>((resolve) =>{  signal.addEventListener('abort', () =>{  resolve() }, { once: true }) })
      await settled.promise
      signal.throwIfAborted()
      return { reference: 'unreachable' }
    },
  })
  const task = await f.service.create(input)
  const running = f.service.run({ id: task.id, requestId: request('abort') })
  const observed = running.catch((error: unknown) => error)
  await started.promise
  let disposed = false
  const disposal = unregister().then(() => { disposed = true })
  await Promise.resolve()
  expect(disposed).toBe(false)
  settled.resolve(undefined)
  await disposal
  await observed
  expect(await f.service.view({ id: task.id })).toMatchObject({ pending: true })
  await expect(f.service.create(input)).rejects.toMatchObject({ code: 'schedule/executor-unavailable' })
})

it('replays creation after normalization and independent edits without revalidating its old selection', async () => {
  const f = await harness()
  onTestFinished(() => f.ctx.fiber.dispose())
  const unregister = f.service.registerExecutor('fixture', {
    resolve: async () => ({ definitionVersion: 1, normalized: true }),
    execute: async () => ({ reference: 'tn://workflow/plans/one' }),
  })
  const task = await f.service.create({ ...input, requestId: request('normalized-create') })
  await f.service.edit({ id: task.id, action: 'update', patch: { title: 'Renamed', active: false } })
  await unregister()
  expect(await f.service.create({ ...input, requestId: request('normalized-create') })).toMatchObject({
    id: task.id, title: 'Renamed', status: 'paused', execution: { payload: { normalized: true } },
  })
})

it('retains an exact pending invocation when the receipt write fails after business admission', async () => {
  const pool = new MemoryMediaPool()
  let writes = 0
  const f = await harness({ pool, backend: gatedScheduleBackend(pool, {
    putRecord: async () => { if (++writes === 3) throw new Error('Receipt commit failed') },
  }) })
  onTestFinished(() => f.ctx.fiber.dispose())
  const admissions = new Map<ScheduleInvocationId, ScheduleInvocation>()
  f.ctx.effect(() => f.service.registerExecutor('fixture', { resolve: async value => value,
    execute: async (invocation) => {
      if (admissions.has(invocation.id)) expect(invocation).toEqual(admissions.get(invocation.id))
      else admissions.set(invocation.id, structuredClone(invocation))
      return { reference: `tn://workflow/plans/${invocation.id}` }
    },
  }))
  const task = await f.service.create(input)
  await expect(f.service.run({ id: task.id, requestId: request('lost-receipt') })).rejects.toThrow('Receipt commit failed')
  expect(await f.service.view({ id: task.id })).toMatchObject({ pending: true, problem: 'Receipt commit failed' })
  await f.service.run({ id: task.id, requestId: request('lost-receipt') })
  expect(admissions.size).toBe(1)
  expect(await f.service.view({ id: task.id })).not.toHaveProperty('pending')
})

it('collapses missed fixed-rate triggers, pauses future delivery, and keeps manual runs off the original clock', async () => {
  vi.useFakeTimers()
  onTestFinished(() => { vi.useRealTimers() })
  vi.setSystemTime(new Date('2026-11-14T01:00:00.000Z'))
  const f = await harness()
  onTestFinished(() => f.ctx.fiber.dispose())
  const execute = vi.fn(async (_invocation: ScheduleInvocation) => ({ reference: 'tn://workflow/plans/one' }))
  f.ctx.effect(() => f.service.registerExecutor('fixture', { resolve: async value => value, execute }))
  const task = await f.service.create({ ...input, timing: { kind: 'every', every_seconds: 60 } })
  vi.setSystemTime(new Date('2026-11-14T01:29:00.000Z'))
  await vi.advanceTimersByTimeAsync(60_000)
  expect(execute).toHaveBeenCalledTimes(1)
  expect(execute.mock.calls[0]?.[0]).toMatchObject({ scheduledAt: '2026-11-14T01:30:00.000Z' })
  expect(await f.service.view({ id: task.id })).toMatchObject({ scheduledAt: '2026-11-14T01:31:00.000Z' })
  await f.service.edit({ id: task.id, action: 'update', patch: { active: false } })
  await vi.advanceTimersByTimeAsync(120_000)
  expect(execute).toHaveBeenCalledTimes(1)
  await f.service.run({ id: task.id, requestId: request('paused-manual') })
  expect(execute).toHaveBeenCalledTimes(2)
  expect(await f.service.view({ id: task.id })).toMatchObject({ status: 'paused', scheduledAt: '2026-11-14T01:31:00.000Z' })
})

it('retries a reviewed failed scheduled occurrence without consuming a different immediate request', async () => {
  vi.useFakeTimers()
  onTestFinished(() => { vi.useRealTimers() })
  vi.setSystemTime(new Date('2026-11-14T01:00:00.000Z'))
  const f = await harness()
  onTestFinished(() => f.ctx.fiber.dispose())
  let unavailable = true
  const accepted = new Map<ScheduleInvocationId, ScheduleInvocation>()
  f.ctx.effect(() => f.service.registerExecutor('fixture', { resolve: async value => value,
    execute: async (invocation) => {
      if (unavailable) throw new Error('Provider unavailable')
      accepted.set(invocation.id, invocation)
      return { reference: `tn://workflow/plans/${invocation.id}` }
    },
  }))
  const task = await f.service.create({ ...input, timing: { kind: 'every', every_seconds: 60 } })
  await vi.advanceTimersByTimeAsync(60_000)
  const failed = await f.service.view({ id: task.id })
  if (!('execution' in failed) || !failed.pendingInvocationId) throw new Error('Expected a frozen invocation')
  expect(await f.service.run({ id: task.id, requestId: request('different-manual') }))
    .toEqual({ id: task.id, code: 'schedule_execution_pending' })
  unavailable = false
  await f.service.run({ id: task.id, retryInvocationId: failed.pendingInvocationId })
  expect(accepted.size).toBe(1)
  expect(accepted.get(failed.pendingInvocationId)?.scheduledAt).toBe('2026-11-14T01:01:00.000Z')
  expect(await f.service.view({ id: task.id })).toMatchObject({ scheduledAt: '2026-11-14T01:02:00.000Z' })
  const history = await f.service.history({ id: task.id, limit: 10 })
  expect(history).toMatchObject({ execution: true, records: [{ id: failed.pendingInvocationId }] })
  if ('records' in history) expect(history.records[0]).not.toHaveProperty('requestId')
})
