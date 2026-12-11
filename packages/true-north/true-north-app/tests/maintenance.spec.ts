/** Scheduled retention pruning, lock-coordinated backup, config validation, and clean teardown. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import { verifyTrueNorthBackup } from '../src/backup.ts'
import TrueNorthMaintenance, { resolveMaintenanceConfig } from '../src/maintenance.ts'
import sqliteLock from '../src/sqlite-lock.ts'

function seedDatabase(dataDir: string): void {
  const shared = new DatabaseSync(join(dataDir, 'true-north.sqlite'))
  try {
    shared.exec('PRAGMA journal_mode = WAL')
    shared.exec('CREATE TABLE library_event (id TEXT PRIMARY KEY, delivered INTEGER NOT NULL)')
    shared.exec('CREATE TABLE expense_receipt (id TEXT PRIMARY KEY)')
    shared.exec("INSERT INTO library_event VALUES ('e1', 1), ('e2', 0)")
    for (let i = 1; i <= 5; i += 1) {
      shared.exec(`INSERT INTO expense_receipt VALUES ('r${i}')`)
    }
  } finally {
    shared.close()
  }
  const accounts = new DatabaseSync(join(dataDir, 'accounts.sqlite'))
  try {
    accounts.exec('PRAGMA journal_mode = WAL')
    accounts.exec('CREATE TABLE account_record (id TEXT PRIMARY KEY)')
    accounts.exec("INSERT INTO account_record VALUES ('a1')")
  } finally {
    accounts.close()
  }
}

it('validates maintenance configuration loudly', () => {
  expect(() => resolveMaintenanceConfig({ dataDir: 'relative/path' })).toThrow('dataDir must be an absolute path.')
  expect(() => resolveMaintenanceConfig({ dataDir: '/tmp/tn', pruneIntervalMs: -1 })).toThrow(
    'pruneIntervalMs must be a non-negative safe integer.',
  )
  const resolved = resolveMaintenanceConfig({ dataDir: '/tmp/tn' })
  expect(resolved).toEqual({
    dataDir: '/tmp/tn',
    initialDelayMs: 30_000,
    pruneIntervalMs: 6 * 60 * 60 * 1000,
    maxReceiptsPerTable: 5000,
    maxTerminalDeliveryJobs: 2000,
    maxDeliveredGrowthNotifications: 1000,
    checkpointWal: true,
  })
})

it('prunes manually and creates lock-coordinated verified backups', async () => {
  const root = await mkdtemp(join(tmpdir(), 'true-north-maint-'))
  const dataDir = join(root, 'data')
  const backupDir = join(root, 'backup')
  const { mkdir } = await import('node:fs/promises')
  await mkdir(dataDir, { recursive: true })
  seedDatabase(dataDir)

  const ctx = new Context()
  const lockCalls: string[] = []
  try {
    ctx.provide('trueNorthSqliteLock', {
      serialize<T>(databasePath: string, work: () => Promise<T>): Promise<T> {
        lockCalls.push(databasePath)
        return work()
      },
    })
    await ctx.plugin(TrueNorthMaintenance, {
      dataDir,
      pruneIntervalMs: 0,
      maxReceiptsPerTable: 2,
      checkpointWal: true,
    })

    const summary = await ctx.trueNorthMaintenance.pruneNow()
    expect(summary.totalDeleted).toBe(4)
    expect(summary.deletedByTable).toEqual({ library_event: 1, expense_receipt: 3 })
    expect(lockCalls).toContain(join(dataDir, 'true-north.sqlite'))

    const status = ctx.trueNorthMaintenance.status()
    expect(status.lastSummary).toEqual(summary)
    expect(status.lastRunAt).not.toBeNull()
    expect(status.lastError).toBeNull()

    lockCalls.length = 0
    const manifest = await ctx.trueNorthMaintenance.createBackup(backupDir)
    expect(manifest.databases).toEqual(['true-north.sqlite', 'accounts.sqlite'])
    expect(lockCalls).toEqual([join(dataDir, 'accounts.sqlite'), join(dataDir, 'true-north.sqlite')])
    const verified = await verifyTrueNorthBackup(backupDir)
    expect(verified.files.length).toBe(2)

    expect(await ctx.trueNorthMaintenance.listManagedBackups()).toEqual([])
    const firstManaged = await ctx.trueNorthMaintenance.createManagedBackup()
    expect(firstManaged.name).toMatch(/^backup-\d{8}-\d{6}-[0-9a-f]{4}$/u)
    expect(firstManaged.databases).toEqual(['true-north.sqlite', 'accounts.sqlite'])
    expect(firstManaged.fileCount).toBe(2)
    expect(firstManaged.totalBytes).toBeGreaterThan(0)
    const listed = await ctx.trueNorthMaintenance.listManagedBackups()
    expect(listed).toEqual([firstManaged])
  } finally {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  }
})

it('runs scheduled background pruning and stops cleanly on context disposal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'true-north-maint-bg-'))
  seedDatabase(root)

  const ctx = new Context()
  try {
    await ctx.plugin(sqliteLock)
    await ctx.plugin(TrueNorthMaintenance, {
      dataDir: root,
      initialDelayMs: 10,
      pruneIntervalMs: 60_000,
      maxReceiptsPerTable: 3,
      checkpointWal: false,
    })

    await expect.poll(() => ctx.trueNorthMaintenance.status().lastSummary?.totalDeleted).toBe(3)
    expect(ctx.trueNorthMaintenance.status().lastError).toBeNull()
  } finally {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
