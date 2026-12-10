/** Consistent online backup, checksum verification and restore for True North local stores. */
import { createHash } from 'node:crypto'
import { chmod, copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** Known True North SQLite database files under `<dshHome>/true-north`. */
export const TRUE_NORTH_DATABASES = [
  'true-north.sqlite',
  'accounts.sqlite',
  'automation.sqlite',
  'expense.sqlite',
  'growth.sqlite',
  'inventory.sqlite',
  'library.sqlite',
  'notification-delivery.sqlite',
  'notifications.sqlite',
  'travel.sqlite',
  'workflow.sqlite',
] as const

/** One backed-up file entry recorded in the backup manifest. */
export interface BackupFileEntry {
  readonly path: string
  readonly kind: 'sqlite' | 'document' | 'key'
  readonly bytes: number
  readonly sha256: string
}

/** Manifest stored alongside a True North backup directory for integrity verification. */
export interface TrueNorthBackupManifest {
  readonly version: 1
  readonly createdAt: string
  readonly databases: readonly string[]
  readonly files: readonly BackupFileEntry[]
}

/** Options controlling what is captured into a backup directory. */
export interface BackupOptions {
  /** Include `.accounts.key` so encrypted recovery hints remain readable after restore. Defaults to `true`. */
  readonly includeAccountKey?: boolean
  /** Include the `documents/` captured-article and media tree. Defaults to `true`. */
  readonly includeDocuments?: boolean
}

function escapeSqlLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

async function sha256File(filePath: string): Promise<{ bytes: number; sha256: string }> {
  const data = await readFile(filePath)
  return {
    bytes: data.byteLength,
    sha256: createHash('sha256').update(data).digest('hex'),
  }
}

async function listFilesRecursive(rootDir: string, currentDir = rootDir): Promise<string[]> {
  const entries = await readdir(currentDir, { withFileTypes: true })
  const results: string[] = []
  for (const entry of entries) {
    const full = join(currentDir, entry.name)
    if (entry.isDirectory()) {
      results.push(...(await listFilesRecursive(rootDir, full)))
    } else if (entry.isFile()) {
      results.push(relative(rootDir, full))
    }
  }
  return results.sort()
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath)
    return true
  } catch (_error) {
    return false
  }
}

/**
 * Create a consistent online backup of all existing True North SQLite databases (via SQLite
 * `VACUUM INTO`, safe under WAL mode), optional `.accounts.key`, and `documents/` tree.
 * @param sourceDir - Absolute path to `<dshHome>/true-north`.
 * @param destinationDir - Absolute path to a fresh backup output directory.
 * @param options - Optional flags for account key and documents inclusion.
 * @returns written backup manifest with SHA-256 digests for every backed-up artifact.
 */
export async function exportTrueNorthBackup(
  sourceDir: string,
  destinationDir: string,
  options: BackupOptions = {},
): Promise<TrueNorthBackupManifest> {
  if (!isAbsolute(sourceDir) || !isAbsolute(destinationDir)) {
    throw new Error('Backup sourceDir and destinationDir must be absolute paths.')
  }
  const includeAccountKey = options.includeAccountKey ?? true
  const includeDocuments = options.includeDocuments ?? true
  await mkdir(destinationDir, { recursive: true, mode: 0o700 })

  const databases: string[] = []
  const files: BackupFileEntry[] = []

  for (const name of TRUE_NORTH_DATABASES) {
    const sourcePath = join(sourceDir, name)
    if (!(await pathExists(sourcePath))) continue
    const targetPath = join(destinationDir, name)
    const db = new DatabaseSync(sourcePath)
    try {
      db.exec('PRAGMA busy_timeout = 5000')
      db.exec(`VACUUM INTO ${escapeSqlLiteral(targetPath)}`)
    } finally {
      db.close()
    }
    if (process.platform !== 'win32') await chmod(targetPath, 0o600).catch(() => undefined)
    const digest = await sha256File(targetPath)
    databases.push(name)
    files.push({ path: name, kind: 'sqlite', ...digest })
  }

  if (includeAccountKey) {
    const keySource = join(sourceDir, '.accounts.key')
    if (await pathExists(keySource)) {
      const keyTarget = join(destinationDir, '.accounts.key')
      await copyFile(keySource, keyTarget)
      if (process.platform !== 'win32') await chmod(keyTarget, 0o600).catch(() => undefined)
      const digest = await sha256File(keyTarget)
      files.push({ path: '.accounts.key', kind: 'key', ...digest })
    }
  }

  if (includeDocuments) {
    const docsSource = join(sourceDir, 'documents')
    if (await pathExists(docsSource)) {
      const relativeFiles = await listFilesRecursive(docsSource)
      for (const rel of relativeFiles) {
        const src = join(docsSource, rel)
        const dst = join(destinationDir, 'documents', rel)
        await mkdir(dirname(dst), { recursive: true, mode: 0o700 })
        await copyFile(src, dst)
        const digest = await sha256File(dst)
        files.push({ path: join('documents', rel), kind: 'document', ...digest })
      }
    }
  }

  const manifest: TrueNorthBackupManifest = {
    version: 1,
    createdAt: new Date().toISOString(),
    databases,
    files,
  }
  const manifestPath = join(destinationDir, 'manifest.json')
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  return manifest
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isBackupFileKind(value: unknown): value is BackupFileEntry['kind'] {
  return value === 'sqlite' || value === 'document' || value === 'key'
}

function parseBackupManifest(raw: string): TrueNorthBackupManifest {
  const parsed: unknown = JSON.parse(raw)
  if (!isRecord(parsed)) {
    throw new Error('Unsupported True North backup manifest format.')
  }
  const { version, createdAt, databases: rawDatabases, files: rawFiles } = parsed
  if (
    version !== 1
    || typeof createdAt !== 'string'
    || !Array.isArray(rawDatabases)
    || !rawDatabases.every((item): item is string => typeof item === 'string')
    || !Array.isArray(rawFiles)
  ) {
    throw new Error('Unsupported True North backup manifest format.')
  }
  const files: BackupFileEntry[] = []
  for (const item of rawFiles) {
    if (!isRecord(item)) {
      throw new Error('Unsupported True North backup manifest entry.')
    }
    const { path, kind, bytes, sha256 } = item
    if (
      typeof path !== 'string'
      || !isBackupFileKind(kind)
      || typeof bytes !== 'number'
      || typeof sha256 !== 'string'
    ) {
      throw new Error('Unsupported True North backup manifest entry.')
    }
    files.push({ path, kind, bytes, sha256 })
  }
  return { version: 1, createdAt, databases: rawDatabases, files }
}

/**
 * Verify every file listed in a True North backup manifest against its SHA-256 checksum.
 * @param backupDir - Absolute path to the backup directory containing `manifest.json`.
 * @returns parsed and verified backup manifest.
 */
export async function verifyTrueNorthBackup(backupDir: string): Promise<TrueNorthBackupManifest> {
  if (!isAbsolute(backupDir)) throw new Error('Backup directory path must be absolute.')
  const raw = await readFile(join(backupDir, 'manifest.json'), 'utf8')
  const manifest = parseBackupManifest(raw)
  const resolvedRoot = resolve(backupDir)
  for (const entry of manifest.files) {
    const candidate = resolve(resolvedRoot, entry.path)
    if (!candidate.startsWith(`${resolvedRoot}/`) && candidate !== resolvedRoot) {
      throw new Error(`Backup manifest entry escapes backup directory: ${entry.path}`)
    }
    const digest = await sha256File(candidate)
    if (digest.sha256 !== entry.sha256 || digest.bytes !== entry.bytes) {
      throw new Error(`Backup integrity mismatch for ${entry.path}`)
    }
  }
  return manifest
}

/**
 * Verify and restore a True North backup into a target data directory (must be stopped before restore).
 * @param backupDir - Absolute path to the backup directory.
 * @param targetDir - Absolute path to the destination `<dshHome>/true-north` directory.
 * @returns verified manifest of restored files.
 */
export async function restoreTrueNorthBackup(
  backupDir: string,
  targetDir: string,
): Promise<TrueNorthBackupManifest> {
  if (!isAbsolute(targetDir)) throw new Error('Restore targetDir must be an absolute path.')
  const manifest = await verifyTrueNorthBackup(backupDir)
  await mkdir(targetDir, { recursive: true, mode: 0o700 })
  for (const entry of manifest.files) {
    const src = resolve(backupDir, entry.path)
    const dst = resolve(targetDir, entry.path)
    await mkdir(dirname(dst), { recursive: true, mode: 0o700 })
    await copyFile(src, dst)
    if ((entry.kind === 'sqlite' || entry.kind === 'key') && process.platform !== 'win32') {
      await chmod(dst, 0o600).catch(() => undefined)
    }
  }
  return manifest
}
