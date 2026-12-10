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
    ctx.plugin(TrueNorthAutomation, {
      databasePath: sharedPath,
      maxDepth: 8,
      pageSize: 100,
      maxInputBytes: 262144,
      maxResultItems: 100,
      pollIntervalMs: 3600000,
      ingressPath: '',
      ingressSecretRef: '',
      ingressSource: 'http',
      publicUrl: '',
      replyLifetimeMs: 604800000,
      notificationRetryDelayMs: 30000,
    }),
    ctx.plugin(TrueNorthExpense, {
      databasePath: sharedPath,
      maxImportFileBytes: 20 * 1024 * 1024,
      maxImportRows: 20000,
      maxImportRecordSize: 1024 * 1024,
      maxPreviews: 5,
      previewTtlMs: 30 * 60 * 1000,
      maxCurrencyAssignmentRecords: 10000,
      statementIntervalMs: 3600000,
      statementDebounceMs: 0,
      notificationRetryDelayMs: 1000,
    }),
    ctx.plugin(TrueNorthGrowth, {
      databasePath: sharedPath,
      catchUpBatchSize: 200,
      eventBatchSize: 100,
      maintenanceIntervalMs: 0,
      maintenanceRetryDelayMs: 1000,
      notificationRetryDelayMs: 1000,
      timeZone: 'Asia/Shanghai',
    }),
    ctx.plugin(TrueNorthInventory, { databasePath: sharedPath }),
    ctx.plugin(TrueNorthLibrary, {
      databasePath: sharedPath,
      documentsPath,
      maxBatchItems: 10000,
      maxDocumentBytes: 5 * 1024 * 1024,
      maxCaptureBytes: 20 * 1024 * 1024,
      maxCaptureAssets: 100,
    }),
    ctx.plugin(TrueNorthNotifications, {
      databasePath: sharedPath,
      maxInboxItems: 80,
      maxTitleLength: 240,
      maxBodyLength: 16384,
      maxKeyLength: 512,
      maxTargetLength: 2048,
      maxInputBytes: 65536,
    }),
    ctx.plugin(TrueNorthNotificationDelivery, {
      databasePath: sharedPath,
      maxHistoryItems: 100,
      maxInputBytes: 65536,
      maxResponseBytes: 65536,
      pollIntervalMs: 3600000,
      retryDelayMs: 30000,
      maxAttempts: 5,
      requestTimeoutMs: 30000,
      allowLoopbackHttp: false,
    }),
    ctx.plugin(TrueNorthTravel, {
      databasePath: sharedPath,
      maxTripComponents: 1000,
      eventBatchSize: 100,
    }),
    ctx.plugin(TrueNorthWorkflow, {
      databasePath: sharedPath,
      eventBatchSize: 100,
      maxEventAttempts: 8,
      diagnosticTextChars: 400,
      diagnosticArrayItems: 20,
      resourcePageSize: 50,
      notificationRetryDelayMs: 1000,
    }),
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
  expect(inbox.items.find(item => item.source === 'unified-test')?.title).toBe('Unified DB active')
  const detail = await active.trueNorthAccounts.detail(account.id)
  expect(detail?.passwordHint).toBe('hint-on-isolated-db')
})
