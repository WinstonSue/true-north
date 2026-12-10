/** Instance-owned SQLite claims and closed workflow record decoding. */
import { chmod, mkdir, open } from 'node:fs/promises'
import { dirname, isAbsolute } from 'node:path'
import { DataSource, type EntityManager } from 'typeorm'
import { brandString } from '@deepseek-ai/dsh-brand'
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import { legacyPlanSchema, recordSchemas } from './schemas.ts'
import type * as T from './types.ts'
import type { AssociationReceipt, ReviewedAssociationReceipt } from './association-types.ts'

/** Typed records persisted by the workflow owner. */
export interface WorkflowRows {
  composition: T.WorkflowCompositionDraft
  definition: T.WorkflowDefinition
  version: T.WorkflowDefinitionVersion
  association: T.WorkflowAssociation
  association_receipt: AssociationReceipt
  association_review: ReviewedAssociationReceipt
  plan: T.WorkflowPlan
  node: T.WorkflowNodeState
  workspace: T.WorkflowWorkspace
  attempt: T.WorkflowCommandAttempt
  event: T.WorkflowDomainEvent
  ticket: T.WorkflowConflictTicket
  delivery: {
    eventId: T.WorkflowEventId
    attempts: number
    status: 'pending' | 'processed' | 'failed'
    message: string
  }
}
type Table = keyof WorkflowRows
const SCHEMA_VERSION = 7
const tables: readonly Table[] = [
  'composition',
  'definition',
  'version',
  'association',
  'association_receipt',
  'association_review',
  'plan',
  'node',
  'workspace',
  'attempt',
  'event',
  'ticket',
  'delivery',
]
const identities: { [Key in Table]: (row: WorkflowRows[Key]) => string } = {
  composition: row => row.id,
  definition: row => row.id,
  version: row => versionRowKey(row.definitionId, row.version),
  association: row => row.id,
  association_receipt: row => row.idempotencyKey,
  association_review: row => row.commandId,
  plan: row => row.id,
  node: row => nodeRowKey(row.planId, row.nodeKey),
  workspace: row => row.id,
  attempt: row => row.idempotencyKey,
  event: row => row.id,
  ticket: row => row.id,
  delivery: row => row.eventId,
}

/** One short SQLite transaction; providers execute only after it commits. */
export class WorkflowTransaction {
  /** Whether this transaction must publish a committed change. */
  dirty = false
  constructor(
    private readonly manager: EntityManager,
    private readonly decode: <Key extends Table>(table: Key, key: string, value: string) => WorkflowRows[Key],
  ) {}

  /**
   * Read a validated workflow record.
   * @param table - Owner-defined table.
   * @param key - Primary identity.
   * @returns the decoded record or absence.
   */
  async get<Key extends Table>(table: Key, key: string): Promise<WorkflowRows[Key] | null> {
    const rows: { value: string }[] = await this.manager.query(`SELECT value FROM workflow_${table} WHERE key = ?`, [
      key,
    ])
    return rows[0] ? this.decode(table, key, rows[0].value) : null
  }

  /**
   * Read validated records in insertion order.
   * @param table - Owner-defined table.
   * @returns every decoded record in insertion order.
   */
  async all<Key extends Table>(table: Key): Promise<WorkflowRows[Key][]> {
    const rows: { key: string; value: string }[] = await this.manager.query(
      `SELECT key, value FROM workflow_${table} ORDER BY rowid`,
    )
    return rows.map(row => this.decode(table, row.key, row.value))
  }

  /**
   * Read immutable event rows after a committed position without changing delivery state.
   * @param after - Exclusive event admission position.
   * @param limit - Validated maximum page size.
   * @returns Admission-ordered events and the same-transaction high-water mark.
   */
  async events(after: number, limit: number): Promise<T.WorkflowEventPage> {
    const rows: { position: number; key: string; value: string }[] = await this.manager.query(
      'SELECT rowid AS position, key, value FROM workflow_event WHERE rowid > ? ORDER BY rowid LIMIT ?', [after, limit],
    )
    const head: { position: number | null }[] = await this.manager.query('SELECT max(rowid) AS position FROM workflow_event')
    const cursor = (position: number): T.WorkflowEventCursor => brandString<T.WorkflowEventCursor>(String(position))
    return {
      events: rows.map(row => ({ cursor: cursor(row.position), event: this.decode('event', row.key, row.value) })),
      nextCursor: cursor(rows.at(-1)?.position ?? after),
      headCursor: cursor(head[0]?.position ?? 0),
    }
  }

  /**
   * Commit a complete record under its stable identity.
   * @param table - Owner-defined table.
   * @param key - Stable identity.
   * @param value - Complete record to commit.
   */
  async put<Key extends Table>(table: Key, key: string, value: WorkflowRows[Key]): Promise<void> {
    const json = JSON.stringify(value)
    recordSchemas[table].parse(JSON.parse(json))
    if (identities[table](value) !== key) throw new Error('Workflow record identity does not match its storage key')
    await this.manager.query(
      `INSERT INTO workflow_${table} (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [key, json],
    )
    this.dirty = true
  }
}

/** SQLite lifetime and serialization are owned by exactly one plugin instance. */
export class WorkflowDatabase {
  private readonly source: DataSource
  private tail: Promise<void> = Promise.resolve()
  private invalid = false

  constructor(
    private readonly databasePath: string,
    private readonly changed: () => void,
    private readonly serialize?: <T>(work: () => Promise<T>) => Promise<T>,
  ) {
    if (!isAbsolute(databasePath))
      throw new RemoteError('business-workflow/configuration', 'Workflow database path must be absolute', {})
    this.source = new DataSource({ type: 'sqlite', database: databasePath, entities: [], synchronize: false })
  }

  private withLock<T>(work: () => Promise<T>): Promise<T> {
    return this.serialize ? this.serialize(work) : work()
  }

  /** Open or upgrade native workflow storage and validate records before accepting actions. */
  async open(): Promise<void> {
    await this.withLock(() => this.openUnlocked())
  }

  private async openUnlocked(): Promise<void> {
    await mkdir(dirname(this.databasePath), { recursive: true, mode: 0o700 })
    await open(this.databasePath, 'wx', 0o600).then(h => h.close()).catch(() => undefined)
    if (process.platform !== 'win32') await chmod(this.databasePath, 0o600).catch(() => undefined)
    await this.source.initialize()
    await this.source.query('PRAGMA busy_timeout = 5000')
    await this.source.query('PRAGMA journal_mode = WAL')
    await this.source.query('PRAGMA foreign_keys = ON')
    await this.source.query('PRAGMA synchronous = NORMAL')
    let shared = false
    const version: { user_version: number }[] = await this.source.query('PRAGMA user_version')
    let generation = version[0]?.user_version
    const metaTables: { name: string }[] = await this.source.query(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'true_north_domain_meta'",
    )
    if (metaTables.length) {
      const metaRows: { domain: string; version: number }[] = await this.source.query(
        'SELECT domain, version FROM true_north_domain_meta',
      )
      shared = metaRows.some(row => row.domain !== 'workflow')
      if (shared) generation = metaRows.find(row => row.domain === 'workflow')?.version ?? 0
    }
    if (
      generation !== 0 &&
      generation !== 1 &&
      generation !== 2 &&
      generation !== 3 &&
      generation !== 4 &&
      generation !== 5 &&
      generation !== 6 &&
      generation !== SCHEMA_VERSION
    )
      throw new RemoteError('business-workflow/schema-version', 'Unsupported workflow database schema', {})
    if (generation === 0)
      await this.source.transaction(async (manager) => {
        await manager.query(
          'CREATE TABLE IF NOT EXISTS true_north_domain_meta (domain TEXT PRIMARY KEY NOT NULL, version INTEGER NOT NULL)',
        )
        for (const table of tables)
          await manager.query(
            `CREATE TABLE workflow_${table} (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)))`,
          )
        await manager.query(
          "CREATE UNIQUE INDEX workflow_version_unique ON workflow_version (json_extract(value, '$.definitionId'), json_extract(value, '$.version'))",
        )
        await manager.query(
          "CREATE UNIQUE INDEX workflow_template_unique ON workflow_definition (json_extract(value, '$.sourceTemplateKey')) WHERE json_extract(value, '$.sourceTemplateKey') IS NOT NULL",
        )
        await manager.query(
          "CREATE UNIQUE INDEX workflow_owner_unique ON workflow_association (json_extract(value, '$.owner.namespace'), json_extract(value, '$.owner.kind'), json_extract(value, '$.owner.id'))",
        )
        await manager.query(
          "CREATE UNIQUE INDEX workflow_instance_unique ON workflow_plan (json_extract(value, '$.origin.associationId'), json_extract(value, '$.origin.triggerEventId'))",
        )
        await manager.query(
          "CREATE UNIQUE INDEX workflow_composition_run_unique ON workflow_plan (json_extract(value, '$.origin.compositionId'), json_extract(value, '$.origin.compositionRevision'))",
        )
        await manager.query(
          "CREATE UNIQUE INDEX workflow_node_unique ON workflow_node (json_extract(value, '$.planId'), json_extract(value, '$.nodeKey'))",
        )
        await manager.query(
          "CREATE UNIQUE INDEX workflow_workspace_unique ON workflow_workspace (json_extract(value, '$.planId'), json_extract(value, '$.nodeKey'))",
        )
        await manager.query(
          "CREATE UNIQUE INDEX workflow_adopt_key_unique ON workflow_workspace (json_extract(value, '$.adoptKey'))",
        )
        await manager.query(
          "CREATE UNIQUE INDEX workflow_attempt_key_unique ON workflow_attempt (json_extract(value, '$.idempotencyKey'))",
        )
        await manager.query(
          "CREATE UNIQUE INDEX workflow_ticket_unique ON workflow_ticket (json_extract(value, '$.planId'), json_extract(value, '$.nodeKey')) WHERE json_extract(value, '$.status') = 'open'",
        )
        await manager.query(
          "CREATE TRIGGER workflow_version_immutable BEFORE UPDATE ON workflow_version BEGIN SELECT RAISE(ABORT, 'Published workflow versions are immutable'); END",
        )
        await manager.query(
          "CREATE TRIGGER workflow_event_immutable BEFORE UPDATE ON workflow_event BEGIN SELECT RAISE(ABORT, 'Workflow events are immutable'); END",
        )
        await manager.query(
          "CREATE TRIGGER workflow_association_receipt_immutable BEFORE UPDATE ON workflow_association_receipt BEGIN SELECT RAISE(ABORT, 'Association receipts are immutable'); END",
        )
        await manager.query(
          "CREATE TRIGGER workflow_association_review_immutable BEFORE UPDATE ON workflow_association_review BEGIN SELECT RAISE(ABORT, 'Reviewed association receipts are immutable'); END",
        )
        await manager.query(
          "CREATE TRIGGER workflow_plan_graph_immutable BEFORE UPDATE ON workflow_plan WHEN json_extract(OLD.value, '$.graph') IS NOT json_extract(NEW.value, '$.graph') OR json_extract(OLD.value, '$.pins') IS NOT json_extract(NEW.value, '$.pins') OR json_extract(OLD.value, '$.origin') IS NOT json_extract(NEW.value, '$.origin') BEGIN SELECT RAISE(ABORT, 'Running workflow graphs are immutable'); END",
        )
        await this.addScheduleIndex(manager)
        await this.recordSchemaVersion(manager, shared)
      })
    if (generation === 1 || generation === 2) {
      await this.source.transaction(async (manager) => {
        const previous = new WorkflowTransaction(manager, this.decode)
        for (const table of tables)
          if (
            table !== 'plan' &&
            table !== 'association_receipt' &&
            table !== 'association_review' &&
            !(table === 'composition' && generation === 1)
          )
            await previous.all(table)
        const plans: { key: string; value: string }[] = await manager.query('SELECT key, value FROM workflow_plan')
        const upgrades = plans.map((row) => {
          const old = (() => {
            try {
              return legacyPlanSchema.parse(JSON.parse(row.value))
            } catch (cause) {
              throw new RemoteError(
                'business-workflow/history-invalid',
                'A legacy plan cannot be migrated safely',
                {},
                { cause },
              )
            }
          })()
          if (old.id !== row.key)
            throw new RemoteError('business-workflow/history-invalid', 'A legacy plan identity is invalid', {})
          const { definitionId, definitionVersion, associationId, triggerEventId, ...value } = old
          return {
            key: row.key,
            value: {
              ...value,
              origin: { kind: 'event' as const, definitionId, definitionVersion, associationId, triggerEventId },
            },
          }
        })
        if (generation === 1)
          await manager.query(
            'CREATE TABLE workflow_composition (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)))',
          )
        for (const row of upgrades)
          await manager.query('UPDATE workflow_plan SET value = ? WHERE key = ?', [JSON.stringify(row.value), row.key])
        await manager.query('DROP INDEX workflow_instance_unique')
        await manager.query(
          "CREATE UNIQUE INDEX workflow_instance_unique ON workflow_plan (json_extract(value, '$.origin.associationId'), json_extract(value, '$.origin.triggerEventId'))",
        )
        await manager.query(
          "CREATE UNIQUE INDEX workflow_composition_run_unique ON workflow_plan (json_extract(value, '$.origin.compositionId'), json_extract(value, '$.origin.compositionRevision'))",
        )
        await manager.query('DROP TRIGGER workflow_plan_graph_immutable')
        await manager.query(
          "CREATE TRIGGER workflow_plan_graph_immutable BEFORE UPDATE ON workflow_plan WHEN json_extract(OLD.value, '$.graph') IS NOT json_extract(NEW.value, '$.graph') OR json_extract(OLD.value, '$.pins') IS NOT json_extract(NEW.value, '$.pins') OR json_extract(OLD.value, '$.origin') IS NOT json_extract(NEW.value, '$.origin') BEGIN SELECT RAISE(ABORT, 'Running workflow graphs are immutable'); END",
        )
        await this.addAssociationReceipts(manager)
        await this.addReviewedAssociationReceipts(manager)
        const migrated = new WorkflowTransaction(manager, this.decode)
        for (const table of tables) await migrated.all(table)
        await this.addScheduleIndex(manager)
        await this.recordSchemaVersion(manager, shared)
      })
    }
    if (generation === 3)
      await this.source.transaction(async (manager) => {
        const previous = new WorkflowTransaction(manager, this.decode)
        for (const table of tables)
          if (table !== 'association_receipt' && table !== 'association_review') await previous.all(table)
        await this.addAssociationReceipts(manager)
        await this.addReviewedAssociationReceipts(manager)
        const migrated = new WorkflowTransaction(manager, this.decode)
        for (const table of tables) await migrated.all(table)
        await this.addScheduleIndex(manager)
        await this.recordSchemaVersion(manager, shared)
      })
    if (generation === 4)
      await this.source.transaction(async (manager) => {
        const previous = new WorkflowTransaction(manager, this.decode)
        for (const table of tables) if (table !== 'association_review') await previous.all(table)
        await this.addReviewedAssociationReceipts(manager)
        const migrated = new WorkflowTransaction(manager, this.decode)
        for (const table of tables) await migrated.all(table)
        await this.addScheduleIndex(manager)
        await this.recordSchemaVersion(manager, shared)
      })
    if (generation === 5) await this.source.transaction(async (manager) => {
      const previous = new WorkflowTransaction(manager, this.decode)
      for (const table of tables) await previous.all(table)
      await this.addScheduleIndex(manager)
      await this.recordSchemaVersion(manager, shared)
    })
    if (generation === 6) await this.source.transaction(async (manager) => {
      const previous = new WorkflowTransaction(manager, this.decode)
      for (const table of tables) await previous.all(table)
      await this.recordSchemaVersion(manager, shared)
    })
    const tx = new WorkflowTransaction(this.source.manager, this.decode)
    for (const table of tables) await tx.all(table)
  }

  private async recordSchemaVersion(manager: EntityManager, shared: boolean): Promise<void> {
    await manager.query(
      'CREATE TABLE IF NOT EXISTS true_north_domain_meta (domain TEXT PRIMARY KEY NOT NULL, version INTEGER NOT NULL)',
    )
    await manager.query(
      `INSERT OR REPLACE INTO true_north_domain_meta (domain, version) VALUES ('workflow', ${SCHEMA_VERSION})`,
    )
    if (!shared) await manager.query(`PRAGMA user_version = ${SCHEMA_VERSION}`)
  }

  private async addScheduleIndex(manager: EntityManager): Promise<void> {
    await manager.query("CREATE UNIQUE INDEX workflow_schedule_unique ON workflow_plan (json_extract(value, '$.origin.taskId'), json_extract(value, '$.origin.occurrenceId')) WHERE json_extract(value, '$.origin.kind') = 'schedule'")
  }

  private async addAssociationReceipts(manager: EntityManager): Promise<void> {
    await manager.query(
      'CREATE TABLE workflow_association_receipt (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)))',
    )
    await manager.query(
      "CREATE TRIGGER workflow_association_receipt_immutable BEFORE UPDATE ON workflow_association_receipt BEGIN SELECT RAISE(ABORT, 'Association receipts are immutable'); END",
    )
  }

  private async addReviewedAssociationReceipts(manager: EntityManager): Promise<void> {
    await manager.query(
      'CREATE TABLE workflow_association_review (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)))',
    )
    await manager.query(
      "CREATE TRIGGER workflow_association_review_immutable BEFORE UPDATE ON workflow_association_review BEGIN SELECT RAISE(ABORT, 'Reviewed association receipts are immutable'); END",
    )
  }

  private readonly decode = <Key extends Table>(table: Key, key: string, value: string): WorkflowRows[Key] => {
    try {
      const row = recordSchemas[table].parse(JSON.parse(value)) as WorkflowRows[Key]
      if (identities[table](row) !== key) throw new Error('Workflow record identity does not match its storage key')
      return row
    } catch (error) {
      this.invalid = true
      throw new RemoteError(
        'business-workflow/history-invalid',
        'Stored workflow records failed validation; further changes are disabled',
        {},
        { cause: error },
      )
    }
  }

  /**
   * Serialize only the store operation; a provider must never execute inside this callback.
   * @param work - Short transaction over closed records.
   * @returns the committed callback value or a typed storage failure.
   */
  transaction<Value>(work: (tx: WorkflowTransaction) => Promise<Value>): Promise<Value> {
    const run = this.tail.then(async () => {
      if (this.invalid)
        throw new RemoteError(
          'business-workflow/history-invalid',
          'Workflow records require repair before further changes',
          {},
        )
      try {
        const result = await this.withLock(() =>
          this.source.transaction(async (manager) => {
            const tx = new WorkflowTransaction(manager, this.decode)
            const value = await work(tx)
            return { value, dirty: tx.dirty }
          }),
        )
        if (result.dirty) this.changed()
        return result.value
      } catch (error) {
        if (remoteErrorOf(error)) throw error
        throw new RemoteError(
          'business-workflow/storage',
          'Workflow storage failed; retain the same command identity when retrying',
          {},
          { cause: error },
        )
      }
    })
    this.tail = run.then(
      () => {},
      () => {},
    )
    return run
  }

  /** Drain admitted transactions before releasing SQLite. */
  async close(): Promise<void> {
    await this.tail
    if (this.source.isInitialized) await this.source.destroy()
  }
}

/**
 * Identify a graph node within one execution.
 * @param planId - Frozen plan identity.
 * @param nodeKey - Authored node key.
 * @returns an unambiguous composite row identity.
 */
export function nodeRowKey(planId: T.WorkflowPlanId, nodeKey: string): string {
  return JSON.stringify([planId, nodeKey])
}
/**
 * Identify an immutable published graph version.
 * @param definitionId - Definition identity.
 * @param version - Published version.
 * @returns an unambiguous immutable version identity.
 */
export function versionRowKey(definitionId: T.WorkflowDefinitionId, version: number): string {
  return JSON.stringify([definitionId, version])
}
