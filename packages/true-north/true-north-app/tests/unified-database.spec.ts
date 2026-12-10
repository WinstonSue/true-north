/** All nine non-account True North domains coexist on one WAL SQLite database while accounts stay isolated. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import TrueNorthAccounts from '@deepseek-ai/dsh-true-north-accounts'
import TrueNorthAutomation from '@deepseek-ai/dsh-true-north-automation'
import TrueNorthExpense from '@deepseek-ai/dsh-true-north-expense'
import TrueNorthGrowth from '@deepseek-ai/dsh-true-north-growth'
import TrueNorthInventory from '@deepseek-ai/dsh-true-north-inventory'
import TrueNorthLibrary from '@deepseek-ai/dsh-true-north-library'
import TrueNorthNotifications from '@deepseek-ai/dsh-true-north-notifications'
import TrueNorthNotificationDelivery from '@deepseek-ai/dsh-true-north-notification-delivery'
import TrueNorthTravel from '@deepseek-ai/dsh-true-north-travel'
import TrueNorthWorkflow from '@deepseek-ai/dsh-true-north-workflow'
import { expect, it } from 'vitest'
import SessionProjectionRegistry from '../../../session/session-projection/src/index.ts'
import { MemoryCredentials } from '../../../credentials/credentials/tests/memory.ts'
import { exportTrueNorthBackup, verifyTrueNorthBackup } from '../src/backup.ts'
import sqliteLock from '../src/sqlite-lock.ts'

async function mountAll(root: string): Promise<Context> {
  const sharedPath = join(root, 'true-north.sqlite')
  const accountsPath = join(root, 'accounts.sqlite')
  const documentsPath = join(root, 'documents')
  const ctx = new Context()
  await ctx.plugin(sqliteLock)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(MemoryCredentials, {})
  await Promise.all([
    ctx.plugin(TrueNorthAccounts, { databasePath: accountsPath }),
    ctx.plugin(TrueNorthAutomation, { databasePath: sharedPath, pollIntervalMs: 3600000 }),
    ctx.plugin(TrueNorthExpense, { databasePath: sharedPath }),
    ctx.plugin(TrueNorthGrowth, { databasePath: sharedPath, maintenanceIntervalMs: 0 }),
    ctx.plugin(TrueNorthInventory, { databasePath: sharedPath }),
    ctx.plugin(TrueNorthLibrary, { databasePath: sharedPath, documentsPath }),
    ctx.plugin(TrueNorthNotifications, { databasePath: sharedPath }),
    ctx.plugin(TrueNorthNotificationDelivery, { databasePath: sharedPath, pollIntervalMs: 3600000 }),
    ctx.plugin(TrueNorthTravel, { databasePath: sharedPath }),
    ctx.plugin(TrueNorthWorkflow, { databasePath: sharedPath }),
  ])
  return ctx
}

it('initializes, persists, reopens, and backs up all domains on shared true-north.sqlite plus isolated accounts.sqlite', async (test) => {
  const root = await mkdtemp(join(tmpdir(), 'true-north-unified-db-'))
  const backupDir = await mkdtemp(join(tmpdir(), 'true-north-unified-backup-'))
  let active: Context | null = null
  test.onTestFinished(async () => {
    if (active) await active.fiber.dispose()
    await rm(root, { recursive: true, force: true })
    await rm(backupDir, { recursive: true, force: true })
  })

  active = await mountAll(root)

  const [notification, expenseResult, inventoryResult, account] = await Promise.all([
    active.trueNorthNotifications.upsert({
      source: 'unified-test',
      dedupeKey: 'k1',
      title: 'Unified DB active',
      body: 'All domains share true-north.sqlite.',
      target: null,
    }),
    active.trueNorthExpense.execute(
      {
        kind: 'createTransaction',
        input: {
          type: 'expense',
          amount: 42.5,
          currency: 'CNY',
          description: 'Lunch',
          category: 'Food',
          tags: ['daily'],
          transactionDateTime: '2026-12-10T12:00:00.000Z',
        },
      },
      brandString<Parameters<TrueNorthExpense['execute']>[1]>('exp-cmd-1'),
    ),
    active.trueNorthInventory.execute(
      {
        kind: 'createLocation',
        input: {
          name: 'Pantry',
        },
      },
      brandString<Parameters<TrueNorthInventory['execute']>[1]>('inv-cmd-1'),
    ),
    active.trueNorthAccounts.create({
      platform: 'Example Mail',
      account: 'alice@example.com',
      passwordHint: 'hint-on-isolated-db',
    }),
  ])
  expect(notification.status).toBe('stored')
  expect(expenseResult.status).toBe('applied')
  expect(inventoryResult.status).toBe('applied')
  expect(account.id).toBeTruthy()

  const db = new DatabaseSync(join(root, 'true-north.sqlite'))
  try {
    const journal = db.prepare('PRAGMA journal_mode').get() as { journal_mode: string }
    expect(journal.journal_mode.toLowerCase()).toBe('wal')
    const domains = (
      db.prepare('SELECT domain FROM true_north_domain_meta ORDER BY domain').all() as { domain: string }[]
    ).map(row => row.domain)
    expect(domains).toEqual([
      'automation',
      'expense',
      'growth',
      'inventory',
      'library',
      'notification-delivery',
      'notifications',
      'travel',
      'workflow',
    ])
  } finally {
    db.close()
  }

  const manifest = await exportTrueNorthBackup(root, backupDir)
  expect(manifest.databases).toEqual(['true-north.sqlite', 'accounts.sqlite'])
  const verified = await verifyTrueNorthBackup(backupDir)
  expect(verified.files.some(file => file.path === '.accounts.key')).toBe(true)

  await active.fiber.dispose()
  active = null

  // Reopen all ten services concurrently against the existing unified database and isolated accounts DB.
  active = await mountAll(root)
  const inbox = await active.trueNorthNotifications.snapshot()
  expect(inbox.items).toHaveLength(1)
  expect(inbox.items[0]?.title).toBe('Unified DB active')
  const detail = await active.trueNorthAccounts.detail(account.id)
  expect(detail?.passwordHint).toBe('hint-on-isolated-db')
})
