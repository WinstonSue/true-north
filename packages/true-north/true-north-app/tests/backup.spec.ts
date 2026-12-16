/** Consistent online backup, checksum verification and restore across WAL SQLite databases and documents. */
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sqlite3 from 'sqlite3'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished } from 'vitest'
import TrueNorthAccounts from '@deepseek-ai/dsh-true-north-accounts'
import TrueNorthExpense from '@deepseek-ai/dsh-true-north-expense'
import { exportTrueNorthBackup, restoreTrueNorthBackup, verifyTrueNorthBackup } from '../src/backup.ts'
import { pruneTrueNorthHistory } from '../src/retention.ts'

it('backs up live WAL SQLite databases, account key and documents, verifies integrity, and restores cleanly', async () => {
  const root = await mkdtemp(join(tmpdir(), 'true-north-backup-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const sourceDir = join(root, 'source')
  const backupDir = join(root, 'backup')
  const restoreDir = join(root, 'restored')
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())

  await ctx.plugin(TrueNorthAccounts, { databasePath: join(sourceDir, 'accounts.sqlite') })
  await ctx.plugin(TrueNorthExpense, {
    databasePath: join(sourceDir, 'expense.sqlite'),
    maxImportFileBytes: 20 * 1024 * 1024,
    maxImportRows: 20000,
    maxImportRecordSize: 1024 * 1024,
    maxPreviews: 5,
    previewTtlMs: 30 * 60 * 1000,
    maxCurrencyAssignmentRecords: 10000,
    statementIntervalMs: 3600000,
    statementDebounceMs: 0,
    notificationRetryDelayMs: 1000,
  })
  const created = await ctx.trueNorthAccounts.create({ platform: 'Bank', account: 'alice', passwordHint: 'MY_HINT' })
  await mkdir(join(sourceDir, 'documents', 'doc-1'), { recursive: true })
  await writeFile(join(sourceDir, 'documents', 'doc-1', 'index.md'), '# Saved note\n', 'utf8')

  const manifest = await exportTrueNorthBackup(sourceDir, backupDir)
  expect(manifest.databases).toEqual(['accounts.sqlite', 'expense.sqlite'])
  expect(manifest.files.map(file => file.path)).toEqual([
    'accounts.sqlite',
    'expense.sqlite',
    '.accounts.key',
    'documents/doc-1/index.md',
  ])

  const verified = await verifyTrueNorthBackup(backupDir)
  expect(verified.files).toHaveLength(4)

  await restoreTrueNorthBackup(backupDir, restoreDir)
  expect(await readFile(join(restoreDir, 'documents', 'doc-1', 'index.md'), 'utf8')).toBe('# Saved note\n')

  const verifyCtx = new Context()
  onTestFinished(() => verifyCtx.fiber.dispose())
  await verifyCtx.plugin(TrueNorthAccounts, { databasePath: join(restoreDir, 'accounts.sqlite') })
  expect((await verifyCtx.trueNorthAccounts.detail(created.id)).passwordHint).toBe('MY_HINT')

  // Detect tampering before restore.
  await writeFile(join(backupDir, 'documents', 'doc-1', 'index.md'), 'CORRUPTED', 'utf8')
  await expect(verifyTrueNorthBackup(backupDir)).rejects.toThrow('Backup integrity mismatch')
})

it('prunes delivered outbox rows, excess receipts, and terminal delivery jobs while preserving active rows', async () => {
  const root = await mkdtemp(join(tmpdir(), 'true-north-prune-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const dbPath = join(root, 'true-north.sqlite')
  const db = new DatabaseSync(dbPath)
  try {
    db.exec('CREATE TABLE library_event (id TEXT PRIMARY KEY, body_json TEXT NOT NULL, delivered INTEGER NOT NULL DEFAULT 0)')
    db.exec('CREATE TABLE growth_receipt (id TEXT PRIMARY KEY, input_hash TEXT NOT NULL, result TEXT NOT NULL)')
    db.exec(
      'CREATE TABLE delivery_job (id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, subject_key TEXT NOT NULL, '
      + 'status TEXT NOT NULL, due_at TEXT NULL, payload TEXT NOT NULL, channel TEXT NOT NULL)',
    )
    db.exec("INSERT INTO library_event VALUES ('e1', '{}', 1), ('e2', '{}', 0)")
    for (let i = 1; i <= 5; i++) {
      db.prepare('INSERT INTO growth_receipt VALUES (?, ?, ?)').run(`r${i}`, `h${i}`, '{}')
    }
    db.exec(
      'INSERT INTO delivery_job VALUES '
      + "('j1', 'c1', 's1', 'sent', NULL, '{}', '{}'),"
      + "('j2', 'c1', 's1', 'failed', NULL, '{}', '{}'),"
      + "('j3', 'c1', 's1', 'sent', NULL, '{}', '{}'),"
      + "('j4', 'c1', 's1', 'pending', NULL, '{}', '{}'),"
      + "('j5', 'c1', 's1', 'unknown', NULL, '{}', '{}')",
    )
  } finally {
    db.close()
  }

  const summary = await pruneTrueNorthHistory(root, {
    maxReceiptsPerTable: 2,
    maxTerminalDeliveryJobs: 1,
    checkpoint: true,
  })
  expect(summary.scannedDatabases).toEqual(['true-north.sqlite'])
  expect(summary.deletedByTable).toEqual({
    library_event: 1,
    growth_receipt: 3,
    delivery_job: 2,
  })
  expect(summary.totalDeleted).toBe(6)

  const check = new DatabaseSync(dbPath)
  try {
    const remainingEvents = (check.prepare('SELECT id FROM library_event ORDER BY id').all() as { id: string }[]).map(r => r.id)
    expect(remainingEvents).toEqual(['e2'])
    const remainingReceipts = (check.prepare('SELECT id FROM growth_receipt ORDER BY id').all() as { id: string }[]).map(r => r.id)
    expect(remainingReceipts).toEqual(['r4', 'r5'])
    const remainingJobs = (check.prepare('SELECT id FROM delivery_job ORDER BY id').all() as { id: string }[]).map(r => r.id)
    expect(remainingJobs).toEqual(['j3', 'j4', 'j5'])
  } finally {
    check.close()
  }
})

it.each(['prune', 'backup'])('keeps the live writer WAL reachable after %s and subsequent writes', async (operation) => {
  const root = await mkdtemp(join(tmpdir(), 'true-north-live-'))
  const path = join(root, 'true-north.sqlite')
  const writer = new sqlite3.Database(path)
  const exec = (sql: string) => new Promise<void>((resolve, reject) => {
    writer.exec(sql, (error) =>{  if (error) reject(error); else resolve() })
  })
  try {
    await exec('PRAGMA journal_mode=WAL; CREATE TABLE sample (id INTEGER); INSERT INTO sample VALUES (1)')
    if (operation === 'prune') await pruneTrueNorthHistory(root, { checkpoint: true })
    else await exportTrueNorthBackup(root, join(root, 'backup'))
    await exec('INSERT INTO sample VALUES (2)')
    // Crash recovery must work from the named files while the original connection is still open.
    const copy = join(root, 'crash.sqlite')
    for (const suffix of ['', '-wal']) await writeFile(copy + suffix, await readFile(path + suffix))
    const reader = new DatabaseSync(copy)
    try {
      expect(reader.prepare('SELECT id FROM sample ORDER BY id').all()).toEqual([{ id: 1 }, { id: 2 }])
    } finally {
      reader.close()
    }
  } finally {
    await new Promise<void>((resolve, reject) =>{  writer.close((error) =>{  if (error) reject(error); else resolve() }) })
    await rm(root, { recursive: true, force: true })
  }
})
