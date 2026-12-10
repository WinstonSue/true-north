/** Notification recovery reads complete source state and retries destination admission independently of new events. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect, it, vi, type TestContext } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import type { SessionId } from '@deepseek-ai/dsh-session'
import CodeNote from '@deepseek-ai/dsh-true-north-codenote'
import Delivery from '@deepseek-ai/dsh-true-north-notification-delivery'
import Notifications from '@deepseek-ai/dsh-true-north-notifications'
import Automation from '../src/index.ts'
import { NotificationReconciler } from '../src/notifications.ts'
import type * as T from '../src/types.ts'

it('retries a failed source admission without a new source event and stops its timer on disposal', async (test) => {
  vi.useFakeTimers()
  const attempts: number[] = [], first = Promise.withResolvers<undefined>(), report = vi.fn()
  const worker = new NotificationReconciler(async () => {
    attempts.push(attempts.length + 1)
    first.resolve(undefined)
    if (attempts.length === 1) throw new Error('Destination unavailable')
  }, report, 100)
  test.onTestFinished(async () => { await worker.close(); vi.useRealTimers() })
  worker.request()
  await first.promise
  await vi.advanceTimersByTimeAsync(0)
  expect(attempts).toEqual([1])
  expect(report).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(99)
  expect(attempts).toEqual([1])
  await vi.advanceTimersByTimeAsync(1)
  expect(attempts).toEqual([1, 2])
  await worker.close()
  await vi.advanceTimersByTimeAsync(1000)
  expect(attempts).toEqual([1, 2])
})

it('drains an admitted destination call and prevents a trailing reconciliation after close', async () => {
  const entered = Promise.withResolvers<undefined>(), finish = Promise.withResolvers<undefined>()
  let reads = 0
  const worker = new NotificationReconciler(async () => { reads++; entered.resolve(undefined); await finish.promise }, () => {}, 100)
  worker.request()
  await entered.promise
  worker.request()
  let closed = false
  const closing = worker.close().then(() => { closed = true })
  await Promise.resolve()
  expect(closed).toBe(false)
  finish.resolve(undefined)
  await closing
  worker.request()
  expect(reads).toBe(1)
})

async function fixture(test: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'automation-notifications-')), ctx = new Context()
  test.onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  await ctx.plugin(Credentials, { path: join(root, 'credentials.yml'), watch: false })
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(Automation, { databasePath: join(root, 'automation.sqlite'), pageSize: 1,
    pollIntervalMs: 60000, notificationRetryDelayMs: 10, maxDepth: 8, maxInputBytes: 262144, maxResultItems: 100,
    ingressPath: '', ingressSecretRef: '', ingressSource: 'http', publicUrl: '', replyLifetimeMs: 604800000 })
  const automation = ctx.trueNorthAutomation
  ctx.effect(() => automation.registerExecutor('assistant', {
    submit: async operation => ({ kind: 'assistant', reference: `session:${operation.id}`, sessionId: brandString<SessionId>(`session-${operation.id}`) }),
    observe: async () => ({ status: 'pending' }),
  }))
  const channels = ['desktop-one', 'desktop-two'].map(value => brandString<T.AutomationConnectionId>(value))
  for (const id of channels) await automation.saveConnection({ requestId: brandString<T.AutomationRequestId>(id), connection: {
    id, kind: 'notification', provider: 'desktop', name: id, enabled: true, endpoint: '', credentialRef: '', destination: '',
    status: 'unchecked', problem: null,
  } })
  const rule: T.AutomationRuleInput = { id: brandString<T.AutomationRuleId>('personal'), title: 'Personal work', enabled: true,
    source: 'manual', eventTypes: ['manual.run'], action: { kind: 'assistant', preset: 'personal', instructions: 'Summarize.' },
    outputSchema: {}, derivedEventTypes: [], childRuleIds: [], notificationConnectionIds: channels }
  await automation.saveRule({ requestId: brandString<T.AutomationRequestId>('rule'), rule })
  const complete = async (key: string, questions: T.AutomationResult['questions'] = [], notices: T.AutomationResult['notices'] = []) => {
    const operation = await automation.start({ requestId: brandString<T.AutomationRequestId>(key), ruleId: rule.id,
      matterKey: key, payload: {} })
    await expect.poll(async () => (await automation.operation(operation.id))?.execution?.sessionId).toBe(`session-${operation.id}`)
    const running = await automation.operation(operation.id)
    if (!running) throw new Error('Expected admitted operation')
    await automation.submitResult(operation.id, brandString<SessionId>(`session-${operation.id}`), running.attempt, { outcome: 'done', summary: key,
      output: {}, questions, notices, rechecks: [], events: [] })
    return operation
  }
  const destinations = async () => {
    await ctx.plugin(Notifications, { databasePath: join(root, 'inbox.sqlite'), maxInboxItems: 80, maxTitleLength: 240,
      maxBodyLength: 16384, maxKeyLength: 512, maxTargetLength: 2048, maxInputBytes: 65536 })
    await ctx.plugin(CodeNote, { descriptorPath: '', requestTimeoutMs: 30000, maxDescriptorBytes: 65536,
      maxToolPages: 16, maxToolNames: 512 })
    await ctx.plugin(Delivery, { databasePath: join(root, 'delivery.sqlite'), maxHistoryItems: 100, pollIntervalMs: 60000,
      maxInputBytes: 65536, maxResponseBytes: 65536, retryDelayMs: 30000, maxAttempts: 5, requestTimeoutMs: 30000,
      allowLoopbackHttp: false })
  }
  return { ctx, automation, complete, destinations, channels }
}

it('recovers every completed operation beyond the UI page and accepts one delivery per configured channel', async (test) => {
  const f = await fixture(test)
  const operations = []
  for (const key of ['one', 'two', 'three']) operations.push(await f.complete(key))
  expect((await f.automation.snapshot()).operations).toHaveLength(1)
  await f.destinations()
  await expect.poll(async () => (await f.ctx.trueNorthNotificationDelivery.snapshot()).items.length).toBe(6)
  await expect.poll(async () => (await f.ctx.trueNorthNotifications.snapshot()).total).toBe(3)
  const deliveries = (await f.ctx.trueNorthNotificationDelivery.snapshot()).items
  for (const operation of operations) expect(deliveries.filter(row => row.input.subjectKey === operation.id)
    .map(row => row.input.channelId).sort()).toEqual([...f.channels].sort())
})

it('gives changed scoped reply links new immutable requests and isolates each notice destination', async (test) => {
  const f = await fixture(test)
  let generation = 1
  f.ctx.effect(() => f.automation.registerReplyLink(async question => `https://example.test/answer/${question.id}?generation=${generation}`))
  const operation = await f.complete('question', [{ key: 'continue', prompt: 'Continue?', choices: ['yes', 'no'] }],
    [{ key: 'summary', title: 'Summary', body: 'Review the question' }])
  await f.destinations()
  await expect.poll(async () => (await f.ctx.trueNorthNotificationDelivery.snapshot()).items.length).toBe(4)
  generation = 2
  const connection = await f.automation.connection(f.channels[0]!)
  if (!connection) throw new Error('Expected a saved destination')
  await f.automation.saveConnection({ requestId: brandString<T.AutomationRequestId>('refresh-link'), connection })
  await expect.poll(async () => (await f.ctx.trueNorthNotificationDelivery.snapshot()).items.length).toBe(6)
  const deliveries = (await f.ctx.trueNorthNotificationDelivery.snapshot()).items
  expect(deliveries.filter(row => row.input.subjectKey === `${operation.id}:summary`)).toHaveLength(2)
  expect(deliveries.filter(row => row.input.replyUrl?.endsWith('generation=2'))).toHaveLength(2)
})
