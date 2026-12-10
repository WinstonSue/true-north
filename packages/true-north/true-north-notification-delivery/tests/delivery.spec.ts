/** Owned SQLite files and registered providers exercise delivery receipts and restart recovery. */
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it, type TestContext } from 'vitest'
import { MemoryCredentials } from '../../../credentials/credentials/tests/memory.ts'
import Delivery, { type Config } from '../src/index.ts'
import type * as D from '../src/types.ts'

export const config: Omit<Config, 'databasePath'> = {
  maxHistoryItems: 100,
  maxInputBytes: 65536,
  maxResponseBytes: 65536,
  pollIntervalMs: 3600000,
  retryDelayMs: 30000,
  maxAttempts: 3,
  requestTimeoutMs: 30000,
  allowLoopbackHttp: true,
}
const channel: D.DeliveryChannel = {
  id: 'desktop',
  provider: 'desktop',
  endpoint: '',
  credentialRef: '',
  destination: '',
  enabled: true,
}
const input = (requestId = 'one', subjectKey = 'subject'): D.DeliveryInput => ({
  requestId: brandString<D.DeliveryRequestId>(requestId),
  channelId: 'desktop',
  subjectKey,
  title: 'A decision is needed',
  body: 'Review the current business question.',
  problemId: 'problem',
  problemVersion: 2,
  target: 'workflow',
  replyUrl: 'https://example.invalid/reply',
})
async function fixture(test: TestContext, databasePath?: string, overrides: Partial<Config> = {}) {
  const root = await mkdtemp(join(tmpdir(), 'true-north-delivery-')),
    ctx = new Context(),
    path = databasePath ?? join(root, 'delivery.sqlite')
  test.onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await ctx.plugin(MemoryCredentials, {})
  await ctx.plugin(Delivery, { ...config, ...overrides, databasePath: path })
  return { ctx, service: ctx.trueNorthNotificationDelivery, path }
}

it('persists immutable acceptance and updates a confirmed remote message for the next source version', async (test) => {
  const f = await fixture(test),
    sent: D.DeliveryInput[] = [],
    updated: string[] = []
  await f.service.configureChannel(channel)
  f.service.registerProvider('desktop', {
    send: async (data) => {
      sent.push(data)
      return { status: 'sent', messageId: 'message' }
    },
    update: async (id) => {
      updated.push(id)
      return { status: 'sent', messageId: id }
    },
  })
  const first = await f.service.enqueue(input())
  expect(await f.service.enqueue(input())).toEqual(first)
  await expect(f.service.enqueue({ ...input(), body: 'Changed with same request' })).rejects.toMatchObject({
    code: 'notification-delivery/idempotency-collision',
  })
  await f.service.processPending()
  expect(await f.service.get(first.id)).toMatchObject({ status: 'sent', attempt: 1, messageId: 'message' })
  const next = await f.service.enqueue({ ...input('two'), body: 'Resolved' })
  await f.service.processPending()
  expect(sent).toHaveLength(1)
  expect(updated).toEqual(['message'])
  expect(await f.service.get(next.id)).toMatchObject({ status: 'sent', messageId: 'message' })
  await f.ctx.fiber.dispose()
  const restored = await fixture(test, f.path)
  expect(await restored.service.enqueue(input())).toMatchObject({ id: first.id, status: 'sent' })
  expect((await restored.service.snapshot()).items).toHaveLength(2)
})

it('retains uncertain sends and blocks following updates until evidence reconciles the original outcome', async (test) => {
  const f = await fixture(test)
  await f.service.configureChannel(channel)
  let sends = 0
  f.service.registerProvider('desktop', {
    send: async () => {
      sends++
      return { status: 'unknown', reason: 'lost-response' }
    },
  })
  const first = await f.service.enqueue(input())
  await f.service.processPending()
  await expect(f.service.retry(first.id)).rejects.toMatchObject({
    code: 'notification-delivery/reconciliation-required',
  })
  const next = await f.service.enqueue(input('two'))
  await f.service.processPending()
  expect(await f.service.get(next.id)).toMatchObject({ status: 'blocked', reason: 'earlier-message-outcome-unknown' })
  expect(sends).toBe(1)
  const reviewed = (await f.service.get(first.id))!
  await f.service.reconcileUnknown({
    id: first.id,
    expectedAttempt: reviewed.attempt,
    expectedUpdatedAt: reviewed.updatedAt,
    outcome: 'sent',
    evidence: 'Confirmed in the destination.',
    messageId: 'message',
  })
  expect(await f.service.get(first.id)).toMatchObject({
    status: 'sent',
    messageId: 'message',
    reason: 'Confirmed in the destination.',
  })
})

it('rejects stale recovery evidence after another human retries the delivery', async (test) => {
  const f = await fixture(test)
  await f.service.configureChannel(channel)
  f.service.registerProvider('desktop', { send: async () => ({ status: 'unknown', reason: 'lost-response' }) })
  const accepted = await f.service.enqueue(input())
  await f.service.processPending()
  const reviewed = (await f.service.get(accepted.id))!
  const evidence: D.DeliveryReconciliation = {
    id: reviewed.id,
    expectedAttempt: reviewed.attempt,
    expectedUpdatedAt: reviewed.updatedAt,
    outcome: 'not-sent',
    evidence: 'The destination confirms absence.',
    messageId: null,
  }
  await f.service.reconcileUnknown(evidence)
  await f.service.retry(reviewed.id)
  await f.service.processPending()
  expect(await f.service.get(reviewed.id)).toMatchObject({ status: 'unknown', attempt: reviewed.attempt + 1 })
  await expect(f.service.reconcileUnknown({ ...evidence, outcome: 'sent' })).rejects.toMatchObject({
    code: 'notification-delivery/conflict',
  })
  expect(await f.service.get(reviewed.id)).toMatchObject({ status: 'unknown', attempt: reviewed.attempt + 1 })
})

it('retries only confirmed rejections and does not move an accepted notification to a replacement destination', async (test) => {
  const f = await fixture(test),
    destinations: string[] = []
  await f.service.configureChannel({ ...channel, destination: 'original' })
  let sends = 0
  f.service.registerProvider('desktop', {
    send: async (_input, target) => {
      sends++
      destinations.push(target.destination)
      return sends === 1 ? { status: 'retry', reason: 'rate-limit' } : { status: 'sent' }
    },
  })
  const record = await f.service.enqueue(input())
  await f.service.configureChannel({ ...channel, destination: 'replacement' })
  await f.service.processPending()
  expect(await f.service.get(record.id)).toMatchObject({ status: 'retry', attempt: 1 })
  await f.service.retry(record.id)
  await f.service.processPending()
  expect(await f.service.get(record.id)).toMatchObject({ status: 'sent', attempt: 2 })
  expect(destinations).toEqual(['original', 'original'])
})

it('marks a persisted sending record unknown on restart without another provider call', async (test) => {
  const f = await fixture(test)
  await f.service.configureChannel(channel)
  const record = await f.service.enqueue(input())
  await f.ctx.fiber.dispose()
  const database = new DatabaseSync(f.path)
  try {
    const interrupted = { ...record, status: 'sending', attempt: 1 }
    database
      .prepare('UPDATE delivery_job SET status = ?, payload = ? WHERE id = ?')
      .run('sending', JSON.stringify(interrupted), record.id)
  } finally {
    database.close()
  }
  const restarted = await fixture(test, f.path)
  let calls = 0
  restarted.service.registerProvider('desktop', {
    send: async () => {
      calls++
      return { status: 'sent' }
    },
  })
  await restarted.service.processPending()
  expect(await restarted.service.get(record.id)).toMatchObject({
    status: 'unknown',
    reason: 'host-restarted-before-receipt',
  })
  expect(calls).toBe(0)
})

it('withdraws providers after aborting their active request and commits the final unknown receipt before closing', async (test) => {
  const f = await fixture(test)
  await f.service.configureChannel(channel)
  const started = Promise.withResolvers<boolean>()
  const dispose = f.service.registerProvider('desktop', {
    send: async (_input, _channel, signal) => {
      started.resolve(true)
      await new Promise<void>((resolve) => {
        if (signal.aborted) resolve()
        else
          signal.addEventListener(
            'abort',
            () => {
              resolve()
            },
            { once: true },
          )
      })
      return { status: 'unknown', reason: 'provider-retired' }
    },
  })
  const record = await f.service.enqueue(input()),
    pumping = f.service.processPending()
  await started.promise
  await dispose()
  await pumping
  expect(await f.service.get(record.id)).toMatchObject({ status: 'unknown', reason: 'provider-retired' })
  await f.ctx.fiber.dispose()
  await expect(f.service.enqueue(input('later'))).rejects.toMatchObject({ code: 'notification-delivery/closed' })
})

it('pages an operation and its notices independently of newer global history', async (test) => {
  const f = await fixture(test, undefined, { maxHistoryItems: 2 })
  await f.service.configureChannel(channel)
  const first = await f.service.enqueue(input('first', 'operation'))
  const notice = await f.service.enqueue(input('notice', 'operation:notice'))
  const third = await f.service.enqueue(input('third', 'operation:other'))
  for (const name of ['operation-unrelated', 'different', 'operationX:notice'])
    await f.service.enqueue(input(name, name))
  expect((await f.service.snapshot()).items.every(record => ![first.id, notice.id, third.id].includes(record.id))).toBe(
    true,
  )
  const page = await f.service.forOperation('operation', null, 'all')
  expect(page.items.map(record => record.id)).toEqual([third.id, notice.id])
  expect(page.nextCursor).not.toBeNull()
  const older = await f.service.forOperation('operation', page.nextCursor, 'all')
  expect(older.items.map(record => record.id)).toEqual([first.id])
  expect(older.nextCursor).toBeNull()
  expect(older.unknownCount).toBe(0)
  await expect(f.service.forOperation('operation', 'invalid', 'all')).rejects.toMatchObject({
    code: 'notification-delivery/invalid-request',
  })
})

it('rejects self-contained endpoint misconfiguration before storing a destination', async (test) => {
  const f = await fixture(test)
  await expect(
    f.service.configureChannel({
      ...channel,
      provider: 'slack',
      endpoint: 'https://user:password@example.invalid/hook',
    }),
  ).rejects.toMatchObject({ code: 'notification-delivery/invalid-request' })
  await expect(
    f.service.configureChannel({
      ...channel,
      provider: 'feishu',
      endpoint: 'https://example.invalid/path',
      credentialRef: 'FEISHU_TOKEN',
      destination: 'chat',
    }),
  ).rejects.toMatchObject({ code: 'notification-delivery/invalid-request' })
  expect((await f.service.snapshot()).channels).toEqual([])
})

it('exposes old unknown outcomes through an operation count and bounded filtered history', async (test) => {
  const f = await fixture(test, undefined, { maxHistoryItems: 2 })
  await f.service.configureChannel(channel)
  f.service.registerProvider('desktop', { send: async () => ({ status: 'unknown', reason: 'lost-response' }) })
  const unknown = await f.service.enqueue(input('unknown', 'operation:question'))
  await f.service.processPending()
  for (const name of ['one', 'two', 'three']) await f.service.enqueue(input(name, 'operation'))
  expect((await f.service.forOperation('operation', null, 'all')).items.map(record => record.id)).not.toContain(
    unknown.id,
  )
  const pending = await f.service.forOperation('operation', null, 'unknown')
  expect(pending).toMatchObject({ unknownCount: 1, nextCursor: null })
  expect(pending.items.map(record => record.id)).toEqual([unknown.id])
})
