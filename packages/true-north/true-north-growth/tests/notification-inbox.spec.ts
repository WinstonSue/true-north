/** Real Growth and Inbox databases separate due acknowledgement from persistent resource-wide suppression. */
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import Notifications from '@deepseek-ai/dsh-true-north-notifications'
import type { NotificationCommandId } from '@deepseek-ai/dsh-true-north-notifications/types'
import { expect, it, vi } from 'vitest'
import Growth from '../src/index.ts'
import type { GrowthCommand, GrowthCommandId } from '../src/types.ts'

async function applyGrowth(ctx: Context, command: GrowthCommand) {
  const result = await ctx.trueNorthGrowth.execute(command, brandString<GrowthCommandId>(randomUUID()))
  if (!('output' in result)) throw new Error(JSON.stringify(result))
  return result
}

it('mutes future slots of the ignored resource across restart without muting a different todo', async (test) => {
  const root = await mkdtemp(join(tmpdir(), 'growth-inbox-source-'))
  let ctx = new Context()
  test.onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  const boot = async () => {
    await ctx.plugin(Notifications, {
      databasePath: join(root, 'inbox.sqlite'),
      maxInboxItems: 80,
      maxTitleLength: 240,
      maxBodyLength: 16384,
      maxKeyLength: 512,
      maxTargetLength: 2048,
      maxInputBytes: 65536,
    })
    return ctx.plugin(Growth, {
      databasePath: join(root, 'growth.sqlite'),
      catchUpBatchSize: 200,
      eventBatchSize: 100,
      maintenanceIntervalMs: 0,
      maintenanceRetryDelayMs: 1000,
      notificationRetryDelayMs: 1,
      timeZone: 'Asia/Shanghai',
    })
  }
  let source = await boot()
  await applyGrowth(ctx, { kind: 'createTodo', input: { name: 'Muted resource', planDate: '2026-11-13', planStartTime: '09:00' } })
  await applyGrowth(ctx, { kind: 'syncDue', now: '2026-11-13T01:00:00.000Z', timeZone: 'Asia/Shanghai' })
  await vi.waitFor(async () => {
    expect((await ctx.trueNorthNotifications.snapshot()).total).toBe(1)
    expect(await ctx.trueNorthGrowth.pendingNotifications()).toEqual([])
  })
  const first = (await ctx.trueNorthNotifications.snapshot()).items[0]!
  expect(first.muteKey).toMatch(/^todo:/u)
  await ctx.trueNorthNotifications.ignore(first.id, brandString<NotificationCommandId>('ignore-resource'))
  const ignored = (await ctx.trueNorthNotifications.snapshot()).items[0]!
  await ctx.fiber.dispose()
  ctx = new Context()
  source = await boot()
  await applyGrowth(ctx, {
    kind: 'createTodo',
    input: { name: 'Independent resource', planDate: '2026-11-14', planStartTime: '09:00' },
  })
  await applyGrowth(ctx, { kind: 'syncDue', now: '2026-11-14T01:00:00.000Z', timeZone: 'Asia/Shanghai' })
  await vi.waitFor(async () => {
    expect(await ctx.trueNorthGrowth.pendingNotifications()).toEqual([])
    expect((await ctx.trueNorthNotifications.snapshot()).total).toBe(2)
  })
  const snapshot = await ctx.trueNorthNotifications.snapshot()
  expect(snapshot.unreadCount).toBe(1)
  expect(snapshot.items.filter(row => row.muteKey === first.muteKey)).toEqual([ignored])
  expect(snapshot.items.find(row => row.title === 'Independent resource')?.readAt).toBeNull()
  await source.dispose()
  expect(await ctx.trueNorthNotifications.snapshot()).toEqual(snapshot)
})

it('silences only the ignored day when ignoring a todo digest without muting the next day', async (test) => {
  const root = await mkdtemp(join(tmpdir(), 'growth-inbox-digest-'))
  const ctx = new Context()
  test.onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await ctx.plugin(Notifications, {
    databasePath: join(root, 'inbox.sqlite'),
    maxInboxItems: 80,
    maxTitleLength: 240,
    maxBodyLength: 16384,
    maxKeyLength: 512,
    maxTargetLength: 2048,
    maxInputBytes: 65536,
  })
  await ctx.plugin(Growth, {
    databasePath: join(root, 'growth.sqlite'),
    catchUpBatchSize: 200,
    eventBatchSize: 100,
    maintenanceIntervalMs: 0,
    maintenanceRetryDelayMs: 1000,
    notificationRetryDelayMs: 1,
    timeZone: 'Asia/Shanghai',
  })
  await applyGrowth(ctx, { kind: 'createTodo', input: { name: 'Alpha', planDate: '2026-11-13', planStartTime: '09:00' } })
  await applyGrowth(ctx, { kind: 'createTodo', input: { name: 'Beta', planDate: '2026-11-13', planStartTime: '09:00' } })
  await applyGrowth(ctx, { kind: 'syncDue', now: '2026-11-13T01:00:00.000Z', timeZone: 'Asia/Shanghai' })
  await vi.waitFor(async () => {
    expect((await ctx.trueNorthNotifications.snapshot()).total).toBe(1)
  })
  const morning = (await ctx.trueNorthNotifications.snapshot()).items[0]!
  expect(morning.muteKey).toBe('todo:digest-todo:2026-11-13')
  await ctx.trueNorthNotifications.ignore(morning.id, brandString<NotificationCommandId>('ignore-day'))
  // Same-day 21:00 digest is muted.
  await applyGrowth(ctx, { kind: 'syncDue', now: '2026-11-13T13:00:00.000Z', timeZone: 'Asia/Shanghai' })
  await vi.waitFor(async () => {
    expect(await ctx.trueNorthGrowth.pendingNotifications()).toEqual([])
  })
  expect((await ctx.trueNorthNotifications.snapshot()).total).toBe(1)
  // Next-day 08:00 overdue digest arrives normally.
  await applyGrowth(ctx, { kind: 'syncDue', now: '2026-11-14T00:00:00.000Z', timeZone: 'Asia/Shanghai' })
  await vi.waitFor(async () => {
    expect((await ctx.trueNorthNotifications.snapshot()).total).toBe(2)
  })
  const nextDay = (await ctx.trueNorthNotifications.snapshot()).items.find(row => row.readAt === null)!
  expect(nextDay.muteKey).toBe('todo:digest-todo:2026-11-14')
  expect(nextDay.title).toBe('Alpha · Beta')
})
