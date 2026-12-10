/**
 * Short SQLite transactions own automation admission and exact retry receipts.
 */
import 'reflect-metadata'
import { chmod, mkdir, open } from 'node:fs/promises'
import { dirname, isAbsolute } from 'node:path'
import { DataSource, type EntityManager } from 'typeorm'
import { z } from 'zod'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import { AutomationError } from './error.ts'
import * as S from './schemas.ts'
import type * as T from './types.ts'

interface Rows {
  rule: T.AutomationRule
  event: T.AutomationEvent
  operation: T.AutomationOperation
  question: T.AutomationQuestion
  recheck: T.AutomationRecheck
  connection: T.AutomationConnection
}
type Table = keyof Rows
const codecs: { [K in Table]: z.ZodType<Rows[K]> } = {
  rule: S.ruleSchema, event: S.eventSchema, operation: S.operationSchema, question: S.questionSchema,
  recheck: S.recheckSchema, connection: S.connectionSchema,
}
const storedRow = z.object({ id: z.string(), body: z.string() })

/**
 * A transaction never invokes an Agent, provider or remote service.
 */
export class AutomationTransaction {
  /**
   * Bind validated policy and resources to their owning lifecycle.
   * @param manager - SQLite transaction whose commit owns all returned values.
   */
  constructor(private readonly manager: EntityManager) {}
  /**
   * Read one validated record under its retained identity.
   * @param table - Record kind.
   * @param id - Stable identity.
   * @returns validated row when present.
   */
  async get<K extends Table>(table: K, id: string): Promise<Rows[K] | null> {
    const rows = z.array(storedRow).parse(await this.manager.query('SELECT id,body FROM automation_record WHERE kind = ? AND id = ?', [table, id]))
    return rows[0] ? this.decode(table, rows[0]) : null
  }
  /**
   * Read validated records in their admission order.
   * @param table - Record kind.
   * @returns validated records in admission order.
   */
  async all<K extends Table>(table: K): Promise<Rows[K][]> {
    const rows = z.array(storedRow).parse(await this.manager.query('SELECT id,body FROM automation_record WHERE kind = ? ORDER BY seq', [table]))
    return rows.map(row => this.decode(table, row))
  }
  private decode<K extends Table>(table: K, row: z.infer<typeof storedRow>): Rows[K] {
    try {
      const value = codecs[table].parse(JSON.parse(row.body))
      const key = 'eventId' in value ? value.eventId : value.id
      if (key !== row.id) throw new AutomationError('AUTOMATION_STORAGE', 'An automation record has a mismatched identity.')
      return value
    } catch (cause) {
      throw new AutomationError('AUTOMATION_STORAGE', 'Automation history cannot be safely read; restore valid storage before continuing.', { cause })
    }
  }
  /**
   * Save one complete record without changing its identity.
   * @param table - Record kind.
   * @param id - Stable identity.
   * @param value - Complete validated record.
   */
  async put<K extends Table>(table: K, id: string, value: Rows[K]): Promise<void> {
    const key = 'eventId' in value ? value.eventId : value.id
    if (key !== id) throw new AutomationError('AUTOMATION_STORAGE', 'An automation write has a mismatched identity.')
    const body = JSON.stringify(codecs[table].parse(value))
    await this.manager.query('INSERT INTO automation_record(kind,id,body) VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET body=excluded.body', [table, id, body])
  }
  /**
   * Remove a mutable rule while retaining admitted work.
   * @param table - Mutable record kind.
   * @param id - Current record to remove; historical operations remain.
   */
  async remove(table: 'rule', id: string): Promise<void> {
    await this.manager.query('DELETE FROM automation_record WHERE kind=? AND id=?', [table, id])
  }
  /**
   * Read retained consumer and notification checkpoints.
   * @param prefix - Private outbox or checkpoint namespace.
   * @returns retained values in identity order.
   */
  async checkpoints(prefix: string): Promise<{ id: string; value: string }[]> {
    return z.array(z.object({ id: z.string(), value: z.string() })).parse(await this.manager.query('SELECT id,value FROM automation_checkpoint WHERE substr(id,1,?)=? ORDER BY id', [prefix.length, prefix]))
  }
  /**
   * Read the next event admission position inside the writer.
   * @returns next event sequence under the single SQLite writer.
   */
  async nextEventSequence(): Promise<number> {
    const rows = z.array(z.object({ value: z.number() })).parse(await this.manager.query("SELECT COALESCE(MAX(json_extract(body, '$.sequence')),0)+1 AS value FROM automation_record WHERE kind='event'"))
    const row = rows[0]
    if (!row) throw new AutomationError('AUTOMATION_STORAGE', 'Automation event sequencing could not be read.')
    return row.value
  }
  /**
   * Read one retained consumer checkpoint.
   * @param key - Private consumer checkpoint.
   * @returns saved value or absence.
   */
  async checkpoint(key: string): Promise<string | null> {
    const rows = z.array(z.object({ value: z.string() })).parse(await this.manager.query('SELECT value FROM automation_checkpoint WHERE id=?', [key]))
    return rows[0]?.value ?? null
  }
  /**
   * Save a consumer checkpoint in the owning transaction.
   * @param key - Private consumer checkpoint.
   * @param value - Complete persisted checkpoint.
   */
  async setCheckpoint(key: string, value: string): Promise<void> {
    await this.manager.query('INSERT INTO automation_checkpoint(id,value) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value', [key, value])
  }
  /**
   * Commit exact-input mutations and retain their original response.
   * @param id - Stable request.
   * @param input - Frozen request fields.
   * @param decode - Result validator.
   * @param work - Local mutations.
   * @returns the original result on exact retry.
   */
  async request<R>(
    id: string, input: object, decode: (value: unknown) => R, work: () => Promise<R>,
  ): Promise<R> {
    const replay = await this.replayRequest(id, input, decode)
    if (replay.found) return replay.value
    const result = await work()
    await this.manager.query('INSERT INTO automation_receipt(id,input,output) VALUES(?,?,?)', [id, JSON.stringify(input), JSON.stringify(result)])
    return result
  }
  /**
   * Read an accepted request without repeating its dependent work.
   * @param id - Exact request identity.
   * @param input - Original values.
   * @param decode - Receipt decoder.
   * @returns A known result without invoking dependencies.
   */
  async replayRequest<R>(
    id: string, input: object, decode: (value: unknown) => R,
  ): Promise<{ found: true; value: R } | { found: false }> {
    const saved = z.array(z.object({ input: z.string(), output: z.string() })).parse(await this.manager.query('SELECT input,output FROM automation_receipt WHERE id=?', [id]))[0]
    const encoded = JSON.stringify(input)
    if (saved) {
      if (!deepEqualJson(z.json().parse(JSON.parse(saved.input)), z.json().parse(JSON.parse(encoded))))
        throw new AutomationError('AUTOMATION_REQUEST_CONFLICT', 'This request identity already belongs to different input.')
      return { found: true, value: decode(JSON.parse(saved.output)) }
    }
    return { found: false }
  }
}

/**
 * One plugin instance owns the database and drains its writer before disposal.
 */
export class AutomationDatabase {
  private readonly source: DataSource
  private writer = Promise.resolve()
  private stopping = false
  private invalid = false
  /**
   * Bind validated policy and resources to their owning lifecycle.
   * @param path - Independent automation SQLite file.
   * @param serialize - Optional Cordis-owned per-file serializer for shared SQLite databases.
   */
  constructor(
    path: string,
    private readonly serialize?: <R>(work: () => Promise<R>) => Promise<R>,
  ) {
    if (!isAbsolute(path)) throw new AutomationError('AUTOMATION_CONFIGURATION', 'Automation storage requires an absolute path.')
    this.source = new DataSource({ type: 'sqlite', database: path, entities: [], synchronize: false })
  }
  private withLock<R>(work: () => Promise<R>): Promise<R> {
    return this.serialize ? this.serialize(work) : work()
  }
  /**
   * Create fresh storage or validate the current generation.
   */
  async open(): Promise<void> {
    await this.withLock(async () => {
      const dbPath = String(this.source.options.database)
      await mkdir(dirname(dbPath), { recursive: true, mode: 0o700 })
      await open(dbPath, 'wx', 0o600).then(h => h.close()).catch(() => undefined)
      if (process.platform !== 'win32') await chmod(dbPath, 0o600).catch(() => undefined)
      await this.source.initialize()
      await this.source.query('PRAGMA busy_timeout = 5000')
      await this.source.query('PRAGMA journal_mode = WAL')
      await this.source.query('PRAGMA foreign_keys = ON')
      await this.source.query('PRAGMA synchronous = NORMAL')
      let shared = false
      let version = z.array(z.object({ user_version: z.number() })).parse(await this.source.query('PRAGMA user_version'))[0]?.user_version ?? 0
      const allTables = z.array(z.object({ name: z.string() })).parse(
        await this.source.query("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"),
      )
      if (allTables.some(row => row.name === 'true_north_domain_meta')) {
        const metaRows = z.array(z.object({ domain: z.string(), version: z.number() })).parse(
          await this.source.query('SELECT domain, version FROM true_north_domain_meta'),
        )
        shared = metaRows.some(row => row.domain !== 'automation')
        if (shared) version = metaRows.find(row => row.domain === 'automation')?.version ?? 0
      }
      if (version === 1) {
        const tx = new AutomationTransaction(this.source.manager)
        for (const table of Object.keys(codecs)) await tx.all(z.enum(['rule', 'event', 'operation', 'question', 'recheck', 'connection']).parse(table))
        return
      }
      if (version !== 0) throw new AutomationError('AUTOMATION_STORAGE', 'Automation database generation is unsupported.')
      if (!shared && allTables.some(row => row.name !== 'true_north_domain_meta'))
        throw new AutomationError('AUTOMATION_CONFIGURATION', 'Automation requires an independent database.')
      await this.source.transaction(async (manager) => {
        await manager.query('CREATE TABLE IF NOT EXISTS true_north_domain_meta (domain TEXT PRIMARY KEY NOT NULL, version INTEGER NOT NULL)')
        const existing = z.array(z.object({ version: z.number() })).parse(
          await manager.query("SELECT version FROM true_north_domain_meta WHERE domain = 'automation'"),
        )
        if (existing[0]?.version === 1) return
        await manager.query('CREATE TABLE automation_record(seq INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, UNIQUE(kind,id))')
        await manager.query('CREATE TABLE automation_receipt(id TEXT PRIMARY KEY, input TEXT NOT NULL, output TEXT NOT NULL)')
        await manager.query('CREATE TABLE automation_checkpoint(id TEXT PRIMARY KEY, value TEXT NOT NULL)')
        await manager.query("INSERT OR REPLACE INTO true_north_domain_meta (domain, version) VALUES ('automation', 1)")
        if (!shared) await manager.query('PRAGMA user_version=1')
      })
    })
  }
  /**
   * Serialize short local work and publish its committed result.
   * @param work - Short local reads and writes.
   * @returns committed result.
   */
  transaction<R>(work: (tx: AutomationTransaction) => Promise<R>): Promise<R> {
    if (this.stopping) return Promise.reject(new AutomationError('AUTOMATION_CLOSED', 'Automation storage is stopping.'))
    if (this.invalid) return Promise.reject(new AutomationError('AUTOMATION_STORAGE', 'Automation history requires repair before further changes.'))
    const operation = this.writer.then(() => {
      if (this.invalid) throw new AutomationError('AUTOMATION_STORAGE', 'Automation history requires repair before further changes.')
      return this.withLock(() => this.source.transaction(manager => work(new AutomationTransaction(manager))))
    }).catch((error: unknown) => {
      if (error instanceof AutomationError && error.code === 'AUTOMATION_STORAGE') this.invalid = true
      throw error
    })
    this.writer = operation.then(() => {}, () => {})
    return operation
  }
  /**
   * Stop admission, drain the writer and close SQLite.
   */
  async close(): Promise<void> {
    this.stopping = true
    await this.writer
    if (this.source.isInitialized) await this.source.destroy()
  }
}
