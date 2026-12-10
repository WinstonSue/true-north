/** Real domain and inbox SQLite files preserve monthly updates through optional-provider unload and restart. */
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import Notifications from '@deepseek-ai/dsh-true-north-notifications'
import type { NotificationCommandId } from '@deepseek-ai/dsh-true-north-notifications/types'
import { expect, it, vi } from 'vitest'
import Expense from '../src/index.ts'
import type { ExpenseCommand, ExpenseCommandId, TransactionId } from '../src/types.ts'

it('updates the selected month after booking and currency assignment, preserving read and mute state after optional-source reload', async (test) => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-09-29T16:00:00.000Z'))
  const root = await mkdtemp(join(tmpdir(), 'expense-month-inbox-')), ctx = new Context(), path = join(root, 'inbox.sqlite')
  test.onTestFinished(async () => { await ctx.fiber.dispose(); vi.useRealTimers(); await rm(root, { recursive: true, force: true }) })
  const inboxConfig = { databasePath: path, maxInboxItems: 80, maxTitleLength: 240,
    maxBodyLength: 16384, maxKeyLength: 512, maxTargetLength: 2048, maxInputBytes: 65536 }
  let provider = await ctx.plugin(Notifications, inboxConfig)
  const source = await ctx.plugin(Expense, { databasePath: join(root, 'expense.sqlite'),
    maxImportFileBytes: 20 * 1024 * 1024, maxImportRows: 20000, maxImportRecordSize: 1024 * 1024,
    maxPreviews: 5, previewTtlMs: 30 * 60 * 1000, maxCurrencyAssignmentRecords: 10000,
    statementIntervalMs: 3600000, statementDebounceMs: 0, notificationRetryDelayMs: 1 })
  const apply = (command: ExpenseCommand) => ctx.trueNorthExpense.execute(command, brandString<ExpenseCommandId>(randomUUID()))
  await vi.waitFor(async () => { expect((await ctx.trueNorthNotifications.snapshot()).items[0]).toMatchObject({ dedupeKey: 'month:2026-09', body: '收入 0.00 · 支出 0.00' }) })
  const row = (await ctx.trueNorthNotifications.snapshot()).items[0]!
  await ctx.trueNorthNotifications.markRead(row.id, brandString<NotificationCommandId>('read-month'))
  const read = (await ctx.trueNorthNotifications.snapshot()).items[0]!
  const first = await apply({ kind: 'createTransaction', input: { type: 'expense', amount: 12.3, currency: 'CNY', description: 'September', category: 'dining', transactionDateTime: '2026-09-30T15:59:59.999Z' } })
  expect(first.status).toBe('applied')
  await apply({ kind: 'createTransaction', input: { type: 'income', amount: 7, currency: null, description: 'Unknown currency', category: 'salary', transactionDateTime: '2026-08-31T16:00:00.000Z' } })
  await apply({ kind: 'createTransaction', input: { type: 'expense', amount: 999, currency: 'USD', description: 'October', category: 'dining', transactionDateTime: '2026-09-30T16:00:00.000Z' } })
  await vi.waitFor(async () => {
    const current = (await ctx.trueNorthNotifications.snapshot()).items[0]!
    expect(current.body).toBe('币种待确认 · 收入 7.00 · 支出 0.00\nCNY · 收入 0.00 · 支出 12.30')
    expect(current).toMatchObject({ id: row.id, createdAt: read.createdAt, readAt: read.readAt })
  })
  const unknown = (await ctx.trueNorthExpense.snapshot({})).transactions.find(row => row.currency === null)!
  await apply({ kind: 'assignCurrency', input: { kind: 'transaction', records: [{ id: unknown.id, expectedRevision: 1 }], currency: 'USD' } })
  await vi.waitFor(async () => { expect((await ctx.trueNorthNotifications.snapshot()).items[0]!.body).toBe('CNY · 收入 0.00 · 支出 12.30\nUSD · 收入 7.00 · 支出 0.00') })
  await ctx.trueNorthNotifications.ignore(row.id, brandString<NotificationCommandId>('ignore-month'))
  const ignored = (await ctx.trueNorthNotifications.snapshot()).items[0]!
  await provider.dispose()
  await apply({ kind: 'updateTransaction', id: first.status === 'applied' ? first.output.id as TransactionId : unknown.id, expectedRevision: 1, input: { amount: 20 } })
  provider = await ctx.plugin(Notifications, inboxConfig)
  await vi.waitFor(async () => { expect((await ctx.trueNorthNotifications.snapshot()).items[0]).toEqual(ignored) })
  await source.dispose()
  expect((await ctx.trueNorthNotifications.snapshot()).items[0]).toEqual(ignored)
})
