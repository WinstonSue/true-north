/** Consistent online backup, checksum verification and restore across WAL SQLite databases and documents. */
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished } from 'vitest'
import TrueNorthAccounts from '@deepseek-ai/dsh-true-north-accounts'
import TrueNorthExpense from '@deepseek-ai/dsh-true-north-expense'
import { exportTrueNorthBackup, restoreTrueNorthBackup, verifyTrueNorthBackup } from '../src/backup.ts'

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
