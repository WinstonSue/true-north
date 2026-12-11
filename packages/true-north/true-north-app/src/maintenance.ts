/** Scheduled retention pruning and lock-coordinated online backup for True North SQLite stores. */
import { randomBytes } from 'node:crypto'
import type { Dirent } from 'node:fs'
import { mkdir, readdir, readFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-true-north-business'
import {
  exportTrueNorthBackup,
  verifyTrueNorthBackup,
  type BackupOptions,
  type TrueNorthBackupManifest,
} from './backup.ts'
import {
  pruneTrueNorthHistory,
  type PruneRetentionOptions,
  type PruneRetentionSummary,
} from './retention.ts'
import type {} from './sqlite-lock.ts'

/** User-facing configuration for the True North storage maintenance service. */
export interface MaintenanceConfig {
  /** Absolute path to `<dshHome>/true-north`. */
  dataDir: string
  /** Delay before the first scheduled retention pass in milliseconds. Defaults to `30000`. */
  initialDelayMs?: number
  /** Background retention interval in ms (`0` disables scheduling). Defaults to `21600000` (6 hours). */
  pruneIntervalMs?: number
  /** Maximum idempotency receipts retained per receipt table. Defaults to `5000`. */
  maxReceiptsPerTable?: number
  /** Maximum terminal (`sent` / `failed`) delivery jobs retained. Defaults to `2000`. */
  maxTerminalDeliveryJobs?: number
  /** Maximum delivered `growth_notification` rows retained. Defaults to `1000`. */
  maxDeliveredGrowthNotifications?: number
  /** Whether to run `PRAGMA wal_checkpoint(TRUNCATE)` after pruning. Defaults to `true`. */
  checkpointWal?: boolean
}

/** Validated and defaulted runtime configuration for {@link TrueNorthMaintenance}. */
export interface ResolvedMaintenanceConfig {
  readonly dataDir: string
  readonly initialDelayMs: number
  readonly pruneIntervalMs: number
  readonly maxReceiptsPerTable: number
  readonly maxTerminalDeliveryJobs: number
  readonly maxDeliveredGrowthNotifications: number
  readonly checkpointWal: boolean
}

/** Observable state of the latest retention pass. */
export interface MaintenanceStatus {
  readonly lastSummary: PruneRetentionSummary | null
  readonly lastRunAt: string | null
  readonly lastError: string | null
}

/** Summary of one verified local backup stored under `<dataDir>/backups/`. */
export interface ManagedBackupSummary {
  readonly name: string
  readonly createdAt: string
  readonly databases: readonly string[]
  readonly fileCount: number
  readonly totalBytes: number
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Scheduled storage retention pruning and lock-coordinated online backup service. */
    trueNorthMaintenance: TrueNorthMaintenance
  }
}

const DEFAULT_INITIAL_DELAY_MS = 30_000
const DEFAULT_PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000
const DEFAULT_MAX_RECEIPTS = 5000
const DEFAULT_MAX_TERMINAL_JOBS = 2000
const DEFAULT_MAX_DELIVERED_GROWTH = 1000

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readNonNegativeInt(
  record: Record<string, unknown>,
  key: string,
  fallback: number,
  issues: { message: string; path: string[] }[],
): number {
  const raw = record[key]
  if (raw === undefined) return fallback
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < 0) {
    issues.push({ message: `${key} must be a non-negative safe integer.`, path: [key] })
    return fallback
  }
  return raw
}

function validateMaintenanceConfig(
  input: unknown,
): { value: ResolvedMaintenanceConfig } | { issues: readonly { message: string; path?: readonly string[] }[] } {
  if (!isPlainRecord(input)) {
    return { issues: [{ message: 'Maintenance config must be an object.' }] }
  }
  const issues: { message: string; path: string[] }[] = []
  const rawDataDir = input['dataDir']
  const dataDir = typeof rawDataDir === 'string' && isAbsolute(rawDataDir) ? rawDataDir : null
  if (dataDir === null) {
    issues.push({ message: 'dataDir must be an absolute path.', path: ['dataDir'] })
  }
  const initialDelayMs = readNonNegativeInt(input, 'initialDelayMs', DEFAULT_INITIAL_DELAY_MS, issues)
  const pruneIntervalMs = readNonNegativeInt(input, 'pruneIntervalMs', DEFAULT_PRUNE_INTERVAL_MS, issues)
  const maxReceiptsPerTable = readNonNegativeInt(input, 'maxReceiptsPerTable', DEFAULT_MAX_RECEIPTS, issues)
  const maxTerminalDeliveryJobs = readNonNegativeInt(
    input,
    'maxTerminalDeliveryJobs',
    DEFAULT_MAX_TERMINAL_JOBS,
    issues,
  )
  const maxDeliveredGrowthNotifications = readNonNegativeInt(
    input,
    'maxDeliveredGrowthNotifications',
    DEFAULT_MAX_DELIVERED_GROWTH,
    issues,
  )
  const rawCheckpoint = input['checkpointWal']
  let checkpointWal = true
  if (rawCheckpoint !== undefined) {
    if (typeof rawCheckpoint !== 'boolean') {
      issues.push({ message: 'checkpointWal must be a boolean.', path: ['checkpointWal'] })
    } else {
      checkpointWal = rawCheckpoint
    }
  }
  if (issues.length > 0 || dataDir === null) return { issues }
  return {
    value: {
      dataDir,
      initialDelayMs,
      pruneIntervalMs,
      maxReceiptsPerTable,
      maxTerminalDeliveryJobs,
      maxDeliveredGrowthNotifications,
      checkpointWal,
    },
  }
}

/**
 * Validate and normalize {@link MaintenanceConfig} with explicit defaults.
 * @param input - Raw configuration provided to the maintenance plugin.
 * @returns validated runtime configuration.
 */
export function resolveMaintenanceConfig(input: MaintenanceConfig): ResolvedMaintenanceConfig {
  const result = validateMaintenanceConfig(input)
  if ('issues' in result) {
    throw new Error(result.issues.map(issue => issue.message).join(' '))
  }
  return result.value
}

interface MaintenanceConfigSchema {
  readonly '~standard': {
    readonly version: 1
    readonly vendor: 'true-north'
    readonly validate: typeof validateMaintenanceConfig
    readonly types?: {
      readonly input: MaintenanceConfig
      readonly output: ResolvedMaintenanceConfig
    }
  }
}

const maintenanceConfigSchema: MaintenanceConfigSchema = {
  '~standard': {
    version: 1,
    vendor: 'true-north',
    validate: validateMaintenanceConfig,
  },
}

/**
 * Cordis service that schedules bounded history pruning and coordinates online SQLite backups
 * against {@link Context.trueNorthSqliteLock}.
 */
export class TrueNorthMaintenance extends Service {
  /** Standard-schema validator applied by Cordis before starting the service. */
  static Config = maintenanceConfigSchema

  private readonly resolved: ResolvedMaintenanceConfig
  private readonly lifetime = new AbortController()
  private timer: ReturnType<typeof setTimeout> | undefined
  private tail: Promise<void> = Promise.resolve()
  private lastSummaryValue: PruneRetentionSummary | null = null
  private lastRunAtValue: string | null = null
  private lastErrorValue: string | null = null

  /**
   * @param ctx - Owning Cordis context.
   * @param config - Validated maintenance configuration.
   */
  constructor(ctx: Context, config: MaintenanceConfig) {
    super(ctx, 'trueNorthMaintenance')
    this.resolved = resolveMaintenanceConfig(config)
    ctx.effect(
      () => async () => {
        this.lifetime.abort()
        if (this.timer !== undefined) {
          clearTimeout(this.timer)
          this.timer = undefined
        }
        await this.tail
      },
      'true-north-maintenance: stop timers and drain active work',
    )
  }

  /** Start the background retention timer when `pruneIntervalMs > 0` and bridge to Business RPC when present. */
  [Service.init](): void {
    this.ctx.inject(['trueNorthBusiness'], (inner) => {
      inner.effect(
        () => inner.trueNorthBusiness.registerMaintenance(this),
        'true-north-maintenance: bridge to business remote',
      )
    })
    if (this.resolved.pruneIntervalMs > 0 && !this.lifetime.signal.aborted) {
      this.scheduleNext(this.resolved.initialDelayMs)
    }
  }

  /**
   * Read the most recent retention summary, timestamp, and error diagnostic.
   * @returns snapshot of the latest maintenance status.
   */
  status(): MaintenanceStatus {
    return {
      lastSummary: this.lastSummaryValue,
      lastRunAt: this.lastRunAtValue,
      lastError: this.lastErrorValue,
    }
  }

  /**
   * Execute one bounded retention pass immediately under the shared SQLite write lock.
   * @param overrides - Optional per-call overrides for retention caps or WAL checkpointing.
   * @returns per-table deletion counts and total rows pruned.
   */
  pruneNow(overrides?: PruneRetentionOptions): Promise<PruneRetentionSummary> {
    return this.enqueue(async () => {
      if (this.lifetime.signal.aborted) {
        throw new Error('True North maintenance service is stopping.')
      }
      const options: PruneRetentionOptions = {
        maxReceiptsPerTable: overrides?.maxReceiptsPerTable ?? this.resolved.maxReceiptsPerTable,
        maxTerminalDeliveryJobs: overrides?.maxTerminalDeliveryJobs ?? this.resolved.maxTerminalDeliveryJobs,
        maxDeliveredGrowthNotifications:
          overrides?.maxDeliveredGrowthNotifications ?? this.resolved.maxDeliveredGrowthNotifications,
        checkpoint: overrides?.checkpoint ?? this.resolved.checkpointWal,
      }
      const summary = await this.withLocks(['true-north.sqlite'], () =>
        pruneTrueNorthHistory(this.resolved.dataDir, options),
      )
      this.lastSummaryValue = summary
      this.lastRunAtValue = new Date().toISOString()
      this.lastErrorValue = null
      return summary
    })
  }

  /**
   * Create a consistent online backup under the shared SQLite locks for accounts and business stores.
   * @param destinationDir - Absolute path to a fresh backup output directory.
   * @param options - Optional flags controlling account key and documents inclusion.
   * @returns written backup manifest with SHA-256 digests.
   */
  createBackup(destinationDir: string, options?: BackupOptions): Promise<TrueNorthBackupManifest> {
    return this.enqueue(async () => {
      if (this.lifetime.signal.aborted) {
        throw new Error('True North maintenance service is stopping.')
      }
      return this.withLocks(['accounts.sqlite', 'true-north.sqlite'], () =>
        exportTrueNorthBackup(this.resolved.dataDir, destinationDir, options),
      )
    })
  }

  /**
   * Create and SHA-256-verify a timestamped backup inside `<dataDir>/backups/` without accepting arbitrary paths.
   * @param options - Optional flags controlling account key and documents inclusion.
   * @returns verified summary of the newly created local backup.
   */
  createManagedBackup(options?: BackupOptions): Promise<ManagedBackupSummary> {
    return this.enqueue(async () => {
      if (this.lifetime.signal.aborted) {
        throw new Error('True North maintenance service is stopping.')
      }
      const backupsRoot = join(this.resolved.dataDir, 'backups')
      await mkdir(backupsRoot, { recursive: true, mode: 0o700 })
      const stamp = new Date().toISOString().replace(/[-:]/gu, '').replace(/\.\d+Z$/u, '').replace('T', '-')
      const name = `backup-${stamp}-${randomBytes(2).toString('hex')}`
      const destinationDir = join(backupsRoot, name)
      const manifest = await this.withLocks(['accounts.sqlite', 'true-north.sqlite'], async () => {
        await exportTrueNorthBackup(this.resolved.dataDir, destinationDir, options)
        return verifyTrueNorthBackup(destinationDir)
      })
      return {
        name,
        createdAt: manifest.createdAt,
        databases: manifest.databases,
        fileCount: manifest.files.length,
        totalBytes: manifest.files.reduce((sum, entry) => sum + entry.bytes, 0),
      }
    })
  }

  /**
   * List verified manifest summaries of local backups stored under `<dataDir>/backups/`.
   * @param limit - Maximum recent backups to return. Defaults to `20`.
   * @returns newest-first managed backup summaries.
   */
  async listManagedBackups(limit: number = 20): Promise<ManagedBackupSummary[]> {
    const backupsRoot = join(this.resolved.dataDir, 'backups')
    let entries: Dirent[]
    try {
      entries = await readdir(backupsRoot, { withFileTypes: true })
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
        return []
      }
      throw error
    }
    const summaries: ManagedBackupSummary[] = []
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^backup-[0-9A-Za-z-]+$/u.test(entry.name)) continue
      try {
        const raw = await readFile(join(backupsRoot, entry.name, 'manifest.json'), 'utf8')
        const parsed: unknown = JSON.parse(raw)
        if (!isPlainRecord(parsed) || parsed['version'] !== 1 || typeof parsed['createdAt'] !== 'string') continue
        const rawDbs = parsed['databases']
        const rawFiles = parsed['files']
        if (
          !Array.isArray(rawDbs)
          || !rawDbs.every((item): item is string => typeof item === 'string')
          || !Array.isArray(rawFiles)
        ) {
          continue
        }
        let totalBytes = 0
        let validFiles = true
        for (const file of rawFiles) {
          if (!isPlainRecord(file) || typeof file['bytes'] !== 'number') {
            validFiles = false
            break
          }
          totalBytes += file['bytes']
        }
        if (!validFiles) continue
        summaries.push({
          name: entry.name,
          createdAt: parsed['createdAt'],
          databases: rawDbs,
          fileCount: rawFiles.length,
          totalBytes,
        })
      } catch (_error) {
        // Skip incomplete or unreadable backup directories when listing summaries.
      }
    }
    return summaries
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.name.localeCompare(a.name))
      .slice(0, Math.max(0, limit))
  }

  private scheduleNext(delayMs: number): void {
    if (this.lifetime.signal.aborted) return
    const timer = setTimeout(() => {
      this.timer = undefined
      if (this.lifetime.signal.aborted) return
      void this.pruneNow()
        .catch((error: unknown) => {
          if (this.lifetime.signal.aborted) return
          const message = error instanceof Error ? error.message : String(error)
          this.lastErrorValue = message
          this.lastRunAtValue = new Date().toISOString()
          this.ctx.logger.warn('True North background retention failed: %s', message)
        })
        .finally(() => {
          if (!this.lifetime.signal.aborted && this.resolved.pruneIntervalMs > 0) {
            this.scheduleNext(this.resolved.pruneIntervalMs)
          }
        })
    }, delayMs)
    timer.unref()
    this.timer = timer
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.tail.then(work, work)
    this.tail = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  private withLocks<T>(databaseNames: readonly string[], work: () => Promise<T>): Promise<T> {
    const lock = this.ctx.get('trueNorthSqliteLock')
    if (!lock) return work()
    const runAt = (index: number): Promise<T> => {
      const name = databaseNames[index]
      if (!name) return work()
      return lock.serialize(join(this.resolved.dataDir, name), () => runAt(index + 1))
    }
    return runAt(0)
  }
}

export default TrueNorthMaintenance
