/** Native personal Growth service with durable reviewed commands and event delivery. */
import { weeklyProgress } from './weekly.ts'
import { createHash } from 'node:crypto'
import { EventEmitter, on } from 'node:events'
import { chmod, mkdir, open } from 'node:fs/promises'
import { dirname, isAbsolute } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import schema from '@deepseek-ai/schemastery'
import { brandString } from '@deepseek-ai/dsh-brand'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { Remote, RemoteError, remoteErrorOf, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { DataSource, In } from 'typeorm'
import { z } from 'zod'
import { GrowthDecision, rejectGrowth } from './decision.ts'
import { GrowthMutation, growthEventIdentity } from './mutation.ts'
import { decodeGrowthRecord } from './schema.ts'
import {
  GROWTH_SCHEMA_SQL,
  GROWTH_UNDO_SCHEMA_SQL,
  GROWTH_REMINDER_SCHEMA_SQL,
  growthRecordSchema,
  growthReceiptSchema,
  growthEventSchema,
  growthSettingsSchema,
  growthNotificationSchema,
} from './database.ts'
import {
  growthCalendar,
  applyGrowthMaintenance,
  readAgenda,
  readGrowthReminders,
  visibleGrowthNotifications,
  pendingGrowthNotifications,
} from './reminders.ts'
import { iosCalendar } from './ios-calendar.ts'
import { GrowthMaintenanceWorker } from './maintenance.ts'
import { GrowthNotificationDelivery } from './notification-delivery.ts'
import type {} from '@deepseek-ai/dsh-true-north-notifications'
import type * as T from './types.ts'

/** Product-owned storage and bounded overdue recovery. */
export interface Config {
  /** Absolute path to a fresh, independent Growth SQLite database. */
  databasePath: string
  /** Maximum recurring occurrences settled by one overdue-recovery command. */
  catchUpBatchSize: number
  /** Maximum pending immutable domain facts returned in one delivery batch. */
  eventBatchSize: number
  /** Interval between due admissions; zero explicitly pauses automatic maintenance. */
  maintenanceIntervalMs: number
  /** Delay before retrying an unchanged due admission after storage uncertainty. */
  maintenanceRetryDelayMs: number
  /** Delay before repeating the same unacknowledged inbox delivery. */
  notificationRetryDelayMs: number
  /** Calendar timezone used by automatic overdue settlement and reminder slots. */
  timeZone: string
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Goals, tasks, habits, todos, recurring occurrences and focus records. */
    trueNorthGrowth: TrueNorthGrowth
    /** Cordis-owned per-file serializer for domains sharing one SQLite database. */
    trueNorthSqliteLock: { serialize<T>(databasePath: string, work: () => Promise<T>): Promise<T> }
  }
}
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Original due identities remain queued after an unconfirmed inbox send. */ 'growth/notification-delivery': Record<
      string,
      never
    >
  }
}

const id = z
  .string()
  .min(1)
  .transform(value => brandString<T.GrowthId>(value))
const receiptSchema = z
  .object({
    status: z.enum(['applied', 'noop']),
    resource: z.object({ uri: z.string().min(1), revision: z.number().int().positive() }).strict(),
    output: z
      .object({
        id,
        name: z.string().optional(),
        createdIds: z.array(id).optional(),
        affected: z.number().int().nonnegative().optional(),
      })
      .strict(),
  })
  .strict()
const eventSchema = z
  .object({
    id: z
      .string()
      .min(1)
      .transform(value => brandString<T.GrowthEventId>(value)),
    commandId: z
      .string()
      .min(1)
      .transform(value => brandString<T.GrowthCommandId>(value)),
    collection: z.enum(['goals', 'tasks', 'todos', 'habits', 'repeats', 'times']),
    recordId: id,
    revision: z.number().int().positive(),
    kind: z.enum([
      'todoCreated',
      'todoUpdated',
      'todoCompleted',
      'todoDeleted',
      'goalChanged',
      'taskChanged',
      'habitChanged',
      'repeatChanged',
      'timeChanged',
    ]),
    title: z.string(),
    resource: z.object({ uri: z.string(), revision: z.string() }).strict(),
    occurredAt: z.iso.datetime({ offset: true }),
    values: z.record(z.string(), z.json()),
  })
  .strict()
const undoSchema = z.array(
  z
    .object({
      id,
      collection: z.enum(['goals', 'tasks', 'todos', 'habits', 'repeats', 'times']),
      before: z
        .object({ payload: z.string(), deleted: z.boolean(), revision: z.number().int().positive() })
        .strict()
        .nullable(),
      afterRevision: z.number().int().positive(),
      afterDeleted: z.boolean(),
    })
    .strict(),
)

function commandHash(command: T.GrowthCommand): string {
  const text = JSON.stringify(command, (_key, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)))
      : value,
  )
  return createHash('sha256').update(text).digest('hex')
}

/** Every mutation, successful receipt and delivery fact commits through one database transaction. */
export class TrueNorthGrowth extends TypertRemoteService {
  static Config: schema<Config> = schema.object({
    databasePath: schema.string().required(),
    catchUpBatchSize: schema.number().min(1).step(1).default(200),
    eventBatchSize: schema.number().min(1).step(1).default(100),
    maintenanceIntervalMs: schema.number().min(0).step(1).default(60000),
    maintenanceRetryDelayMs: schema.number().min(1).step(1).default(1000),
    notificationRetryDelayMs: schema.number().min(1).step(1).default(1000),
    timeZone: schema.string().default('Asia/Shanghai'),
  })
  private readonly database: DataSource
  private readonly lifetime = new AbortController()
  private readonly changes = new EventEmitter()
  private readonly reportedUnavailableCycles = new Set<T.GrowthId>()
  private operations = Promise.resolve()
  private maintenance: GrowthMaintenanceWorker | null = null

  /**
   * @param ctx - Cordis owner of database, streams and admitted work.
   * @param config - Explicit fresh database path and batch limits.
   */
  constructor(
    ctx: Context,
    private readonly config: Config,
  ) {
    super(ctx, 'trueNorthGrowth')
    this.changes.setMaxListeners(0)
    if (!isAbsolute(config.databasePath))
      throw new RemoteError('growth/configuration', 'Growth database path must be absolute.', {})
    try {
      new Intl.DateTimeFormat('en', { timeZone: config.timeZone }).format()
    } catch (error) {
      throw new RemoteError('growth/configuration', 'Set a supported Growth calendar timezone.', {}, { cause: error })
    }
    this.database = new DataSource({
      type: 'sqlite',
      database: config.databasePath,
      entities: [
        growthRecordSchema,
        growthReceiptSchema,
        growthEventSchema,
        growthSettingsSchema,
        growthNotificationSchema,
      ],
      synchronize: false,
    })
    ctx.effect(
      () => async () => {
        this.lifetime.abort()
        await this.maintenance?.close()
        await this.operations
        if (this.database.isInitialized) await this.database.destroy()
      },
      'growth: drain operations and close database',
    )
  }

  private withDbLock<R>(work: () => Promise<R>): Promise<R> {
    const lock = this.ctx.get('trueNorthSqliteLock')
    return lock ? lock.serialize(this.config.databasePath, work) : work()
  }

  /** Initialize the fresh schema before accepting domain operations. */
  async [Service.init](): Promise<void> {
    await this.withDbLock(async () => {
      await mkdir(dirname(this.config.databasePath), { recursive: true, mode: 0o700 })
      await open(this.config.databasePath, 'wx', 0o600).then(h => h.close()).catch(() => undefined)
      if (process.platform !== 'win32') await chmod(this.config.databasePath, 0o600).catch(() => undefined)
      await this.database.initialize()
      await this.database.query('PRAGMA busy_timeout = 5000')
      await this.database.query('PRAGMA journal_mode = WAL')
      await this.database.query('PRAGMA foreign_keys = ON')
      await this.database.query('PRAGMA synchronous = NORMAL')
      let shared = false
      const versions: { user_version: number }[] = await this.database.query('PRAGMA user_version')
      let version = versions[0]?.user_version
      const allTables: { name: string }[] = await this.database.query(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
      )
      if (allTables.some(row => row.name === 'true_north_domain_meta')) {
        const metaRows: { domain: string; version: number }[] = await this.database.query(
          'SELECT domain, version FROM true_north_domain_meta',
        )
        shared = metaRows.some(row => row.domain !== 'growth')
        if (shared) version = metaRows.find(row => row.domain === 'growth')?.version ?? 0
      }
      if (version === 3) return
      if (version !== 0 && version !== 1 && version !== 2)
        throw new RemoteError('growth/schema-version', 'Growth database schema version is unsupported.', {})
      if (version === 0 && !shared && allTables.some(row => row.name !== 'true_north_domain_meta'))
        throw new RemoteError(
          'growth/configuration',
          'Growth requires a fresh product database; existing unrelated tables were found.',
          {},
        )
      await this.database.transaction(async (manager) => {
        await manager.query(
          'CREATE TABLE IF NOT EXISTS true_north_domain_meta (domain TEXT PRIMARY KEY NOT NULL, version INTEGER NOT NULL)',
        )
        if (version === 0) for (const sql of GROWTH_SCHEMA_SQL) await manager.query(sql)
        if (version === 0 || version === 1) for (const sql of GROWTH_UNDO_SCHEMA_SQL) await manager.query(sql)
        for (const sql of GROWTH_REMINDER_SCHEMA_SQL) await manager.query(sql)
        await manager.query("INSERT OR REPLACE INTO true_north_domain_meta (domain, version) VALUES ('growth', 3)")
        if (!shared) await manager.query('PRAGMA user_version = 3')
      })
    })
    this.startConsumers()
  }

  private startConsumers(): void {
    this.startMaintenance()
    this.ctx.inject(['trueNorthNotifications'], (scope) => {
      const inbox = scope.trueNorthNotifications
      scope.effect(()=>{
        let cached: { date:string; value:Promise<string> } | undefined
        const invalidate=()=>{cached=undefined}
        this.changes.on('changed',invalidate)
        const remove=inbox.registerCalendar(()=>{
          const date=growthCalendar(new Date().toISOString(),this.config.timeZone).date
          if(cached?.date!==date){
            const value=this.snapshot().then(snapshot=>iosCalendar(snapshot,date))
            cached={ date,value }
            void value.catch(()=>{if(cached?.value===value)invalidate()})
          }
          return cached.value
        })
        return ()=>{remove();this.changes.off('changed',invalidate)}
      }, 'Read-only todo subscription')
      scope.effect(() => {
        const delivery = new GrowthNotificationDelivery(
          {
            pending: () => this.pendingNotifications(),
            acknowledge: ids => this.acknowledgeNotifications(ids),
            upsert: (input,kind) => inbox.upsert(input,kind),
            report: (error) => {
              scope.logger.error(
                new RemoteError(
                  'growth/notification-delivery',
                  'Growth reminders remain pending; inbox delivery will retry the same notification.',
                  {},
                  { cause: error },
                ),
              )
            },
          },
          this.config.notificationRetryDelayMs,
        )
        const stop = this.observeChanges(() => {
          delivery.notify()
        })
        delivery.notify()
        return async () => {
          stop()
          await delivery.close()
        }
      }, 'Growth shared inbox delivery')
    })
  }

  private startMaintenance(): void {
    if (this.config.maintenanceIntervalMs === 0) return
    this.maintenance = new GrowthMaintenanceWorker(
      {
        execute: (command, id) => this.execute(command, id),
        now: () => new Date().toISOString(),
        refused: (result) => {
          this.ctx.logger.error(
            new RemoteError(
              'growth/maintenance-refused',
              'Growth due admission was refused; existing records are unchanged. Review the recurrence or calendar settings.',
              { status: result.status, code: result.status === 'rejected' ? result.code : result.status },
            ),
          )
        },
        failed: (error) => {
          this.ctx.logger.error(
            new RemoteError(
              'growth/maintenance-failed',
              'Growth due admission could not be confirmed; the unchanged operation will be retried.',
              {},
              { cause: error },
            ),
          )
        },
      },
      this.config.timeZone,
      this.config.maintenanceIntervalMs,
      this.config.maintenanceRetryDelayMs,
    )
    this.maintenance.start()
  }

  private run<R>(work: () => Promise<R>): Promise<R> {
    if (this.lifetime.signal.aborted)
      return Promise.reject(new RemoteError('growth/closed', 'Growth service is stopping.', {}))
    const result = this.operations.then(() => this.withDbLock(work)).catch((error: unknown) => {
      if (remoteErrorOf(error)) throw error
      throw new RemoteError(
        'growth/storage',
        'Growth storage could not complete this operation. Retain any unchanged command identity before retrying.',
        {},
        { cause: error },
      )
    })
    this.operations = result.then(
      () => {},
      () => {},
    )
    return result
  }

  /**
   * Read one committed organizer snapshot with no domain mutations.
   * @returns validated active records; settled occurrence and focus history is retained.
   */
  @Remote
  snapshot(): Promise<T.GrowthSnapshot> {
    return this.run(async () => {
      const rows = await this.database
        .getRepository(growthRecordSchema)
        .find({ where: { deleted: false }, order: { id: 'ASC' } })
      const result: T.GrowthSnapshot = {
        timeZone: this.config.timeZone,
        goals: [],
        tasks: [],
        todos: [],
        habits: [],
        repeats: [],
        times: [],
        agendaSettings: await readAgenda(this.database.manager),
        reminderSettings: await readGrowthReminders(this.database.manager),
        notifications: [],
      }
      for (const row of rows) {
        const value: unknown = JSON.parse(row.payload)
        switch (row.collection) {
          case 'goals':
            result.goals.push(decodeGrowthRecord('goals', value))
            break
          case 'tasks':
            result.tasks.push(decodeGrowthRecord('tasks', value))
            break
          case 'todos':
            result.todos.push(decodeGrowthRecord('todos', value))
            break
          case 'habits':
            result.habits.push(decodeGrowthRecord('habits', value))
            break
          case 'repeats':
            result.repeats.push(decodeGrowthRecord('repeats', value))
            break
          case 'times':
            result.times.push(decodeGrowthRecord('times', value))
            break
          default:
            assertNever(row.collection)
        }
      }
      const today = growthCalendar(new Date().toISOString(), this.config.timeZone).date
      for (const habit of result.habits) {
        const progress = weeklyProgress(habit, result.todos, today, this.config.timeZone)
        if (progress) habit.currentStreak = progress.currentStreak
      }
      result.notifications = await visibleGrowthNotifications(this.database.manager, result, this.config.timeZone)
      return result
    })
  }

  /**
   * Follow committed organizer state until cancellation or plugin disposal.
   * @param signal - Caller-owned stream cancellation.
   * @returns an initial snapshot and later successful command snapshots.
   */
  @Remote({ mode: 'stream' })
  async *watch(signal: AbortSignal): AsyncIterable<T.GrowthSnapshot> {
    const combined = AbortSignal.any([signal, this.lifetime.signal])
    const changes = on(this.changes, 'changed', { signal: combined })
    try {
      yield await this.snapshot()
      for await (const [] of changes) yield await this.snapshot()
    } catch (error) {
      if (!combined.aborted) throw error
    } finally {
      await changes.return?.()
    }
  }

  /**
   * Read a committed command receipt without executing or changing its domain operation.
   * @param commandId - Exact identity persisted by the original user confirmation.
   * @returns its validated durable receipt, or null when no successful receipt committed.
   */
  @Remote
  receipt(commandId: T.GrowthCommandId): Promise<T.GrowthReceipt | null> {
    if (!commandId.trim()) throw new RemoteError('growth/invalid-request', 'A Growth command identity is required.', {})
    return this.run(async () => {
      try {
        return await this.database.transaction(async (manager) => {
          const row = await manager.getRepository(growthReceiptSchema).findOneBy({ id: commandId })
          if (!row) return null
          const receipt = receiptSchema.parse(JSON.parse(row.result))
          return {
            status: receipt.status,
            resource: receipt.resource,
            output: {
              id: receipt.output.id,
              ...(receipt.output.name === undefined ? {} : { name: receipt.output.name }),
              ...(receipt.output.createdIds === undefined ? {} : { createdIds: receipt.output.createdIds }),
              ...(receipt.output.affected === undefined ? {} : { affected: receipt.output.affected }),
            },
          }
        })
      } catch (error) {
        if (remoteErrorOf(error)) throw error
        throw new RemoteError(
          'growth/storage',
          'The committed Growth receipt could not be read. Reconnect and retry.',
          {},
          { cause: error },
        )
      }
    })
  }

  /**
   * Apply a user-confirmed operation with its exact retry identity.
   * Deleting an open repeat occurrence advances its schedule in the same transaction.
   * Deleting its template detaches the pending todo without changing its identity or status.
   * @param command - Reviewed mutation and expected record revisions.
   * @param commandId - Nonempty identity reused only for the unchanged command.
   * @returns an atomic receipt, unchanged replay or correctable domain refusal.
   * @throws A storage error when the outcome cannot be acknowledged; retry the identical command identity.
   */
  @Remote
  execute(command: T.GrowthCommand, commandId: T.GrowthCommandId): Promise<T.GrowthCommandResult> {
    if (!commandId.trim()) throw new RemoteError('growth/invalid-request', 'A Growth command identity is required.', {})
    return this.run(async () => {
      try {
        const hash = commandHash(command)
        const unavailableCycles = new Set<T.GrowthId>()
        const result = await this.database.transaction(async (manager) => {
          const receipts = manager.getRepository(growthReceiptSchema),
            previous = await receipts.findOneBy({ id: commandId })
          if (previous) {
            if (previous.inputHash !== hash)
              return {
                status: 'rejected',
                code: 'idempotencyCollision',
                message: 'This command identity already belongs to different input.',
              } as const
            const receipt = receiptSchema.parse(JSON.parse(previous.result))
            return {
              status: 'noop' as const,
              resource: receipt.resource,
              output: {
                id: receipt.output.id,
                ...(receipt.output.name === undefined ? {} : { name: receipt.output.name }),
                ...(receipt.output.createdIds === undefined ? {} : { createdIds: receipt.output.createdIds }),
                ...(receipt.output.affected === undefined ? {} : { affected: receipt.output.affected }),
              },
            }
          }
          const mutation = new GrowthMutation(manager, commandId, this.config.catchUpBatchSize, (id) => {
            unavailableCycles.add(id)
          }, this.config.timeZone)
          let receipt: T.GrowthReceipt
          const maintenance = command.kind === 'updateAgenda' || command.kind === 'updateReminders' || command.kind === 'syncDue'
          if (command.kind === 'reverse') {
            const original = await receipts.findOneBy(
              command.sourceCommandId === undefined
                ? { resourceUri: command.uri, resourceRevision: command.expectedRevision }
                : { id: command.sourceCommandId },
            )
            if (!original?.beforeImages)
              rejectGrowth('invalidState', 'This reviewed resource version has no stored reversible command.')
            receipt = await mutation.reverse(
              command.uri,
              command.expectedRevision,
              undoSchema.parse(JSON.parse(original.beforeImages)),
            )
          } else if (command.kind === 'updateAgenda' || command.kind === 'updateReminders' || command.kind === 'syncDue') {
            receipt = await applyGrowthMaintenance(manager, command, commandId, mutation)
          } else receipt = await mutation.apply(command)
          // Idle maintenance ticks produce zero changes; omit receipt persistence to prevent unbounded table growth.
          if (!(command.kind === 'syncDue' && receipt.status === 'noop')) {
            await receipts.insert({
              id: commandId,
              inputHash: hash,
              result: JSON.stringify(receipt),
              resourceUri: receipt.resource.uri,
              resourceRevision: receipt.resource.revision,
              beforeImages: maintenance ? null : JSON.stringify(mutation.undoEntries()),
            })
          }
          return receipt
        })
        for (const id of unavailableCycles) {
          if (this.reportedUnavailableCycles.has(id)) continue
          this.reportedUnavailableCycles.add(id)
          this.ctx.logger.error(new RemoteError(
            'growth/maintenance-refused',
            `Repeating template ${id} refers to a missing or unverified current todo. Its schedule was left unchanged.`,
            { status: 'rejected', code: 'cycleOwned' },
          ))
        }
        if (result.status === 'applied') this.changes.emit('changed')
        return result
      } catch (error) {
        if (error instanceof GrowthDecision) return error.failure
        if (remoteErrorOf(error)) throw error
        throw new RemoteError(
          'growth/storage',
          'Growth operation failed; retry with the same command identity.',
          {},
          { cause: error },
        )
      }
    })
  }

  /**
   * Observe committed changes without reading or mirroring domain records.
   * @param listener - Coalescing callback; exceptions are reported without changing committed outcomes or starving other listeners.
   * @returns a disposer removed by its consumer before releasing a delivery worker.
   */
  observeChanges(listener: () => void): () => void {
    if (this.lifetime.signal.aborted) throw new RemoteError('growth/closed', 'Growth service is stopping.', {})
    const notify = () => {
      try {
        listener()
      } catch (error) {
        this.ctx.logger.error(error)
      }
    }
    this.changes.on('changed', notify)
    return () => {
      this.changes.off('changed', notify)
    }
  }

  /**
   * Read pending immutable facts without acknowledging or redelivering them implicitly.
   * @returns a bounded batch in commit order, retaining original event identities.
   */
  pendingEvents(): Promise<T.GrowthDomainEvent[]> {
    return this.run(async () => {
      const rows = await this.database
        .getRepository(growthEventSchema)
        .find({ order: { sequence: 'ASC' }, take: this.config.eventBatchSize })
      return rows.map((row) => {
        const value = eventSchema.parse(JSON.parse(row.payload))
        if (
          value.id !== row.id ||
          value.id !== growthEventIdentity(value.commandId, value.collection, value.recordId, value.revision)
        )
          throw new Error('Growth event identity differs from its persisted fields.')
        return value
      })
    })
  }

  /**
   * Acknowledge facts only after their consumer has durably accepted them.
   * @param ids - Original identities from a successful pending batch.
   * @returns completion; repeated acknowledgement is harmless.
   */
  acknowledgeEvents(ids: readonly T.GrowthEventId[]): Promise<void> {
    return this.run(async () => {
      if (ids.length) await this.database.getRepository(growthEventSchema).delete({ id: In([...ids]) })
    })
  }

  /**
   * Read a bounded batch of due facts without implicitly acknowledging external delivery.
   * @returns original slot identities; unknown send outcomes retry these same ids.
   */
  pendingNotifications(): Promise<T.GrowthNotification[]> {
    return this.run(() =>
      this.database.transaction(manager => pendingGrowthNotifications(manager, this.config.eventBatchSize, this.config.timeZone)),
    )
  }

  /**
   * Acknowledge only facts a notification adapter durably accepted.
   * @param ids - Original pending identities; repetition is harmless and never removes slot deduplication.
   * @returns completion; user dismissal and in-app visibility remain separate.
   */
  acknowledgeNotifications(ids: readonly T.GrowthNotificationId[]): Promise<void> {
    return this.run(async () => {
      if (ids.length)
        await this.database.getRepository(growthNotificationSchema).update({ id: In([...ids]) }, { delivered: true })
    })
  }
}

export default TrueNorthGrowth
