/** Bounded retention pruning for delivered outbox rows, idempotency receipts, and terminal delivery jobs. */
import { stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { openMaintenanceDb } from './maintenance-db.ts'
import { TRUE_NORTH_DATABASES } from './backup.ts'

/** Retention caps controlling which historical rows are pruned. */
export interface PruneRetentionOptions {
  /** Maximum idempotency receipts retained per receipt table (newest by rowid). Defaults to `5000`. */
  readonly maxReceiptsPerTable?: number
  /** Maximum terminal (`sent` / `failed`) delivery jobs retained. Defaults to `2000`. */
  readonly maxTerminalDeliveryJobs?: number
  /** Maximum already-delivered `growth_notification` rows retained. Defaults to `1000`. */
  readonly maxDeliveredGrowthNotifications?: number
  /** Run `PRAGMA wal_checkpoint(TRUNCATE)` after pruning rows. Defaults to `false`. */
  readonly checkpoint?: boolean
}

/** Per-table deletion counts reported by {@link pruneTrueNorthHistory}. */
export interface PruneRetentionSummary {
  readonly scannedDatabases: readonly string[]
  readonly deletedByTable: Readonly<Record<string, number>>
  readonly totalDeleted: number
}

const DELIVERED_OUTBOX_TABLES = ['inventory_event', 'library_event', 'travel_event'] as const

const RECEIPT_TABLES = [
  'automation_receipt',
  'expense_receipt',
  'growth_receipt',
  'inventory_receipt',
  'library_receipt',
  'notification_receipt',
  'travel_receipt',
] as const

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath)
    return true
  } catch (_error) {
    return false
  }
}

function assertNonNegativeInteger(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Retention option ${name} must be a non-negative integer.`)
  }
}

function pruneKeepNewest(
  db: Awaited<ReturnType<typeof openMaintenanceDb>>, table: string, keep: number, whereClause?: string,
): Promise<number> {
  const filter = whereClause ? `WHERE ${whereClause}` : ''
  const sql = whereClause
    ? `DELETE FROM ${table} WHERE ${whereClause} AND rowid NOT IN (`
      + `SELECT rowid FROM ${table} ${filter} ORDER BY rowid DESC LIMIT ?)`
    : `DELETE FROM ${table} WHERE rowid NOT IN (SELECT rowid FROM ${table} ORDER BY rowid DESC LIMIT ?)`
  return db.run(sql, keep)
}

/**
 * Prune already-delivered outbox rows, excess idempotency receipts, and old terminal delivery jobs
 * across True North SQLite databases without touching active, pending, or compensation-owned records.
 * @param dataDir - Absolute path to `<dshHome>/true-north`.
 * @param options - Optional per-table retention limits and WAL checkpoint toggle.
 * @returns per-table deletion counts and total deleted rows.
 */
export async function pruneTrueNorthHistory(
  dataDir: string,
  options: PruneRetentionOptions = {},
): Promise<PruneRetentionSummary> {
  if (!isAbsolute(dataDir)) {
    throw new Error('Retention dataDir must be an absolute path.')
  }
  const maxReceipts = options.maxReceiptsPerTable ?? 5000
  const maxJobs = options.maxTerminalDeliveryJobs ?? 2000
  const maxGrowthDelivered = options.maxDeliveredGrowthNotifications ?? 1000
  assertNonNegativeInteger('maxReceiptsPerTable', maxReceipts)
  assertNonNegativeInteger('maxTerminalDeliveryJobs', maxJobs)
  assertNonNegativeInteger('maxDeliveredGrowthNotifications', maxGrowthDelivered)

  const scannedDatabases: string[] = []
  const deletedByTable: Record<string, number> = {}
  let totalDeleted = 0

  const recordDeleted = (table: string, count: number): void => {
    if (count <= 0) return
    deletedByTable[table] = (deletedByTable[table] ?? 0) + count
    totalDeleted += count
  }

  for (const name of TRUE_NORTH_DATABASES) {
    if (name === 'accounts.sqlite') continue
    const dbPath = join(dataDir, name)
    if (!(await fileExists(dbPath))) continue
    scannedDatabases.push(name)
    const db = await openMaintenanceDb(dbPath)
    try {
      const tables = await db.tables()
      await db.run('BEGIN IMMEDIATE')
      try {
        for (const table of DELIVERED_OUTBOX_TABLES) {
          if (!tables.has(table)) continue
          recordDeleted(table, await db.run(`DELETE FROM ${table} WHERE delivered = 1`))
        }
        if (tables.has('growth_notification')) {
          recordDeleted(
            'growth_notification',
            await pruneKeepNewest(db, 'growth_notification', maxGrowthDelivered, 'delivered = 1'),
          )
        }
        for (const table of RECEIPT_TABLES) {
          if (table === 'expense_receipt' && tables.has('expense_fund')) continue
          if (!tables.has(table)) continue
          recordDeleted(table, await pruneKeepNewest(db, table, maxReceipts))
        }
        if (tables.has('delivery_job')) {
          recordDeleted(
            'delivery_job',
            await pruneKeepNewest(db, 'delivery_job', maxJobs, "status IN ('sent', 'failed')"),
          )
        }
        await db.run('COMMIT')
      } catch (error) {
        await db.run('ROLLBACK')
        throw error
      }
      if (options.checkpoint) {
        await db.run('PRAGMA wal_checkpoint(TRUNCATE)')
      }
    } finally {
      await db.close()
    }
  }

  return { scannedDatabases, deletedByTable, totalDeleted }
}
