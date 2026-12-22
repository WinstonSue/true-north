/** Real SQLite preserves source identity, reviewed operations and suppression across restarts. */
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it, type TestContext } from 'vitest'
import Notifications, { type Config } from '../src/index.ts'
import type * as N from '../src/types.ts'

const key = () => brandString<N.NotificationCommandId>(randomUUID())
const input = (dedupeKey = 'month:2026-10', source = 'expense'): N.NotificationInput => ({ source, dedupeKey, title: 'October statement', body: 'CNY · Income 1.00 · Expense 2.00', target: { kind: 'panel', panelId: brandString<N.NotificationPanelId>('true-north-expense') } })
async function open(test: TestContext, existing?: string, config: Partial<Config> = {}) {
  const root = await mkdtemp(join(tmpdir(), 'notification-inbox-')), path = existing ?? join(root, 'inbox.sqlite'), ctx = new Context()
  test.onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  const fiber = await ctx.plugin(Notifications, { databasePath: path, maxInboxItems: 80, maxTitleLength: 240,
    maxBodyLength: 16384, maxKeyLength: 512, maxTargetLength: 2048, maxInputBytes: 65536, ...config })
  return { ctx, fiber, service: ctx.trueNorthNotifications, path }
}

it('preserves original creation and read timestamps when a source upserts new presentation or retries an unknown result', async (test) => {
  const f = await open(test), first = await f.service.upsert(input()), command = key()
  await f.service.markRead(first.id, command)
  const original = (await f.service.snapshot()).items[0]!
  const changed = { ...input(), body: 'CNY · Income 10.00 · Expense 2.00' }
  await f.service.upsert(changed)
  await f.service.upsert(changed)
  const updated = (await f.service.snapshot()).items[0]!
  expect(updated).toMatchObject({ id: first.id, createdAt: original.createdAt, readAt: original.readAt, body: changed.body })
  const database = new DatabaseSync(f.path)
  try { database.exec("CREATE TRIGGER reject_notification_update BEFORE UPDATE ON notification BEGIN SELECT RAISE(ABORT, 'unexpected write'); END") }
  finally { database.close() }
  expect(await f.service.upsert(changed)).toEqual(first)
  expect(await f.service.upsert({ ...changed, muteKey: changed.dedupeKey })).toEqual(first)
  await f.ctx.fiber.dispose()
  const restarted = await open(test, f.path)
  expect((await restarted.service.snapshot()).items).toEqual([updated])
  expect(await restarted.service.markRead(first.id, command)).toEqual({ status: 'applied', affected: 1 })
})

it('keeps mute identities across source unload and restart while allowing a different source to reuse the key', async (test) => {
  const f = await open(test), created = await f.service.upsert(input('shared', 'growth'))
  await f.service.ignore(created.id, key())
  await f.ctx.fiber.dispose()
  const restarted = await open(test, f.path)
  expect(await restarted.service.upsert({ ...input('shared', 'growth'), title: 'Suppressed replacement' })).toEqual({ status: 'muted', id: created.id })
  await restarted.service.upsert(input('shared', 'expense'))
  const state = await restarted.service.snapshot()
  expect(state.items).toHaveLength(2)
  expect(state.items.find(row => row.id === created.id)?.title).toBe('October statement')
  expect(state.unreadCount).toBe(1)
  await restarted.service.mute('expense', 'future', key())
  expect((await restarted.service.upsert(input('future'))).status).toBe('muted')
  expect((await restarted.service.snapshot()).total).toBe(2)
  await expect(restarted.service.upsert({ ...input('shared', 'growth'), muteKey: 'different-resource' })).rejects.toMatchObject({ code: 'notifications/invalid-request' })
})

it('acknowledges settled source work without reserving an absent delivery or replacing user read state', async (test) => {
  const f = await open(test)
  expect(await f.service.markSourceRead('workflow', 'workspace:later')).toBe(0)
  const delivered = await f.service.upsert(input('workspace:later', 'workflow'))
  expect((await f.service.snapshot()).unreadCount).toBe(1)
  expect(await f.service.markSourceRead('workflow', 'workspace:later')).toBe(1)
  const original = (await f.service.snapshot()).items[0]!
  expect(original.readAt).not.toBeNull()
  expect(await f.service.markSourceRead('workflow', 'workspace:later')).toBe(0)
  await f.service.upsert({ ...input('workspace:later', 'workflow'), body: 'Settled details' })
  expect((await f.service.snapshot()).items[0]).toMatchObject({ id: delivered.id, readAt: original.readAt })
  await f.ctx.fiber.dispose()
  const restarted = await open(test, f.path)
  expect(await restarted.service.markSourceRead('workflow', 'workspace:later')).toBe(0)
  expect((await restarted.service.snapshot()).unreadCount).toBe(0)
})

it('marks the entire inbox read once and rejects reused command identities without reading later arrivals', async (test) => {
  const f = await open(test, undefined, { maxInboxItems: 2 }), id = key()
  for (const name of ['one', 'two', 'three', 'four', 'five']) await f.service.upsert(input(name))
  const receipt = await f.service.markAllRead(id)
  expect(receipt).toEqual({ status: 'applied', affected: 5 })
  const later = await f.service.upsert(input('later'))
  expect(await f.service.markAllRead(id)).toEqual(receipt)
  await expect(f.service.markRead(later.id, id)).rejects.toMatchObject({ code: 'notifications/idempotency-collision' })
  expect((await f.service.snapshot()).unreadCount).toBe(1)
  const missing = brandString<N.NotificationId>('absent'), absent = key()
  expect(await f.service.ignore(missing, absent)).toEqual({ status: 'notFound', affected: 0 })
  expect(await f.service.ignore(missing, absent)).toEqual({ status: 'notFound', affected: 0 })
})

it('bounds every page and reports total continuation and global unread count', async (test) => {
  const f = await open(test, undefined, { maxInboxItems: 2 })
  for (const name of ['one', 'two', 'three', 'four', 'five']) await f.service.upsert(input(name))
  const first = await f.service.snapshot(), second = await f.service.page(2), last = await f.service.page(4)
  expect(first).toMatchObject({ offset: 0, total: 5, hasMore: true, unreadCount: 5 })
  expect([first.items.length, second.items.length, last.items.length]).toEqual([2, 2, 1])
  expect(new Set([...first.items, ...second.items, ...last.items].map(row => row.id)).size).toBe(5)
  expect(last.hasMore).toBe(false)
  await expect(f.service.page(-1)).rejects.toMatchObject({ code: 'notifications/invalid-request' })
})

it('rejects oversized text, targets and complete multibyte messages without writing partial state', async (test) => {
  const f = await open(test, undefined, {
    maxTitleLength: 16, maxBodyLength: 100, maxTargetLength: 32, maxKeyLength: 24, maxInputBytes: 190,
  })
  for (const invalid of [{ ...input(), title: 'x'.repeat(17) }, { ...input(), body: 'x'.repeat(101) }, { ...input(), body: '界'.repeat(80) }, { ...input(), target: { kind: 'entity' as const, uri: 'tn://growth/todos/' + 'x'.repeat(40) } }, { ...input(), dedupeKey: 'x'.repeat(25) }])
    await expect(f.service.upsert(invalid)).rejects.toMatchObject({ code: 'notifications/invalid-request' })
  expect((await f.service.snapshot()).total).toBe(0)
})

it('drains an admitted write before closing its SQLite connection and terminates watch', async (test) => {
  const f = await open(test), stream = f.service.watch(new AbortController().signal)[Symbol.asyncIterator]()
  expect((await stream.next()).value).toMatchObject({ total: 0 })
  const admitted = f.service.upsert(input())
  await f.ctx.fiber.dispose()
  expect((await admitted).status).toBe('stored')
  expect((await stream.next()).done).toBe(true)
  await expect(f.service.snapshot()).rejects.toMatchObject({ code: 'notifications/closed' })
  const reopened = await open(test, f.path)
  expect((await reopened.service.snapshot()).total).toBe(1)
})

it('routes only new admitted messages and does not forward habit execution reminders',async (test)=>{
  const { Phone }=await import('../src/ios.ts')
  const { vi }=await import('vitest')
  const send=vi.spyOn(Phone.prototype,'send').mockResolvedValue(undefined)
  const destination=vi.spyOn(Phone.prototype,'destination').mockImplementation(k=>k==='todo'?'':'device')
  test.onTestFinished(()=>{send.mockRestore();destination.mockRestore()})
  const { service }=await open(test)
  const msg=input('task:1','growth')
  await service.upsert(msg,'task')
  await service.upsert({ ...msg,title:'Update' },'task')
  await service.upsert(input('habit:1','growth'),'habit')
  await service.upsert(input('todo:1','growth'),'todo')
  await service.mute('growth','hidden',key())
  await service.upsert(input('hidden','growth'),'task')
  await service.upsert(input())
  await vi.waitFor(()=>expect(send).toHaveBeenCalledTimes(2))
  expect(send.mock.calls.map(args=>args[0])).toEqual(['task','expense'])
})

it('reads phone preferences through the credential provider attached to the inbox', async (test) => {
  const { ctx,service }=await open(test)
  await ctx.plugin((scope: Context) => { scope.reflect.provide('credentials', { resolve: async () => undefined }) })
  const status=await service.phoneSettings('status')
  expect(status).toMatchObject({ enabled:false,disabled:['todo'],paired:false })
})
