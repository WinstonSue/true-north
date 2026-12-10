/** Native personal ledger with atomic commands, budget windows and reviewed imports. */
import { createHash, randomUUID } from 'node:crypto'
import { EventEmitter, on } from 'node:events'
import { chmod, mkdir, open } from 'node:fs/promises'
import { dirname, isAbsolute } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { z as zod } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { Remote, RemoteError, remoteErrorOf, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { DataSource, In, type EntityManager } from 'typeorm'
import {
  budgetSchema,
  eventSchema,
  EXPENSE_EVENT_SCHEMA_SQL,
  EXPENSE_SCHEMA_SQL,
  receiptSchema,
  transactionSchema,
} from './database.ts'
import type { ReceiptRow, TransactionRow } from './database.ts'
import { budgetSpent, statementMonthOf } from './calendar.ts'
import { validateBudgetDates } from './calendar.ts'
import { currencyTotals, normalizeCurrency, validateAmount } from './money.ts'
import { ExpenseInputError, validateCategory } from './validation.ts'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { BillPreviews } from './bill-previews.ts'
import { parseBill } from './bill-parser.ts'
import { filterTransactions } from './query.ts'
import { categoryTypes } from './categories.ts'
import { decodeExpenseEvent, recordExpenseEvent } from './events.ts'
import type {} from '@deepseek-ai/dsh-true-north-notifications'
import { MonthNotificationDelivery } from './month-notifications.ts'
import type {
  BillPreviewRequest,
  BillPreview,
  BillSource,
  BudgetId,
  CurrencyAssignment,
  ExpenseCommand,
  ExpenseCommandId,
  ExpenseCommandResult,
  ExpenseDomainEvent,
  ExpenseEventId,
  ExpenseFailure,
  ExpenseFilters,
  ExpenseOutput,
  ExpenseReceipt,
  ExpenseSnapshot,
  ExpenseTransaction,
  ExpenseTransactionPage,
  TransactionId,
  TransactionInput,
} from './types.ts'

/** Fresh database and bounded statement-review settings. */
export interface Config {
  /** Absolute path to the fresh True North ledger SQLite file. */
  databasePath: string
  /** Maximum decoded statement file bytes. */
  maxImportFileBytes: number
  /** Maximum parsed bill rows per file. */
  maxImportRows: number
  /** Maximum record size passed to the CSV parser. */
  maxImportRecordSize: number
  /** Maximum retained statement previews per service instance. */
  maxPreviews: number
  /** Lifetime of a statement preview in milliseconds. */
  previewTtlMs: number
  /** Maximum records in one atomic currency assignment. */
  maxCurrencyAssignmentRecords: number
  /** Interval for checking whether Shanghai month selection has changed. */
  statementIntervalMs: number
  /** Delay coalescing committed ledger changes into the current statement refresh. */
  statementDebounceMs: number
  /** Delay before retrying an unchanged unconfirmed inbox delivery. */
  notificationRetryDelayMs: number
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Personal money records, budgets and explicitly reviewed imports. */
    trueNorthExpense: TrueNorthExpense
    /** Cordis-owned per-file serializer for domains sharing one SQLite database. */
    trueNorthSqliteLock: { serialize<T>(databasePath: string, work: () => Promise<T>): Promise<T> }
  }
}
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap { /** A monthly inbox presentation remains pending after delivery uncertainty. */ 'expense/notification-delivery': Record<string, never> }
}

function commandHash(command: ExpenseCommand): string {
  return createHash('sha256')
    .update(
      JSON.stringify(command, (_key, value: unknown) =>
        value && typeof value === 'object' && !Array.isArray(value)
          ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
          : value,
      ),
    )
    .digest('hex')
}

function receipt(row: ReceiptRow): ExpenseReceipt {
  return {
    status: 'noop',
    resource: { uri: row.uri, revision: row.revision },
    output: {
      ...(row.outputId === null ? {} : { id: row.outputId }),
      ...(row.name === null ? {} : { name: row.name }),
      ...(row.affected === null ? {} : { affected: row.affected }),
      ...(row.imported === null ? {} : { imported: row.imported }),
      ...(row.skipped === null ? {} : { skipped: row.skipped }),
    },
  }
}

function applied(uri: string, revision: number, output: ExpenseOutput): ExpenseReceipt {
  return { status: 'applied', resource: { uri, revision }, output }
}
function conflict(expectedRevision: number, actualRevision: number): ExpenseFailure | undefined {
  return expectedRevision === actualRevision ? undefined : { status: 'conflict', expectedRevision, actualRevision }
}
function transactionValue(row: TransactionRow): ExpenseTransaction {
  return {
    id: row.id,
    type: row.type,
    amount: row.amount,
    currency: row.currency,
    description: row.description,
    category: row.category,
    tags: zod.array(zod.string()).parse(JSON.parse(row.tagsJson)),
    transactionDateTime: row.transactionDateTime.toISOString(),
    revision: row.revision,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    source: row.source,
  }
}

/** Keep personal money writes and durable retry receipts inside one SQLite transaction. */
export class TrueNorthExpense extends TypertRemoteService {
  static Config: z<Config> = z.object({
    databasePath: z.string().required(),
    maxImportFileBytes: z
      .number()
      .min(1)
      .step(1)
      .default(20 * 1024 * 1024),
    maxImportRows: z.number().min(1).step(1).default(20000),
    maxImportRecordSize: z
      .number()
      .min(1)
      .step(1)
      .default(1024 * 1024),
    maxPreviews: z.number().min(1).step(1).default(5),
    previewTtlMs: z
      .number()
      .min(1)
      .step(1)
      .default(30 * 60 * 1000),
    maxCurrencyAssignmentRecords: z.number().min(1).step(1).default(10000),
    statementIntervalMs: z.number().min(1).step(1).default(3600000),
    statementDebounceMs: z.number().min(0).step(1).default(50),
    notificationRetryDelayMs: z.number().min(1).step(1).default(1000),
  })
  private readonly database: DataSource
  private readonly previews: BillPreviews
  private readonly changes = new EventEmitter()
  private readonly lifetime = new AbortController()
  private operations = Promise.resolve()

  /** @param ctx - Cordis owner of the database and observers. @param config - Fresh product storage and review limits. */
  constructor(
    ctx: Context,
    private readonly config: Config,
  ) {
    super(ctx, 'trueNorthExpense')
    if (!isAbsolute(config.databasePath))
      throw new RemoteError('expense/configuration', 'Expense database path must be absolute', {})
    this.changes.setMaxListeners(0)
    this.database = new DataSource({
      type: 'sqlite',
      database: config.databasePath,
      entities: [transactionSchema, budgetSchema, receiptSchema, eventSchema],
      synchronize: false,
    })
    this.previews = new BillPreviews(config)
    ctx.effect(() => async () => {
      this.lifetime.abort()
      await this.operations
      this.previews.clear()
      if (this.database.isInitialized) await this.database.destroy()
    })
  }

  private withDbLock<T>(work: () => Promise<T>): Promise<T> {
    const lock = this.ctx.get('trueNorthSqliteLock')
    return lock ? lock.serialize(this.config.databasePath, work) : work()
  }

  /** Initialize only the fresh schema; unsupported generations stop startup. */
  async [Service.init](): Promise<void> {
    try {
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
        const rows: { user_version: number }[] = await this.database.query('PRAGMA user_version')
        let version = rows[0]?.user_version
        const metaTables: { name: string }[] = await this.database.query(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'true_north_domain_meta'",
        )
        if (metaTables.length) {
          const metaRows: { domain: string; version: number }[] = await this.database.query(
            'SELECT domain, version FROM true_north_domain_meta',
          )
          shared = metaRows.some(row => row.domain !== 'expense')
          if (shared) version = metaRows.find(row => row.domain === 'expense')?.version ?? 0
        }
        if (version === 2) return
        if (version !== 0 && version !== 1)
          throw new RemoteError('expense/schema-version', 'Expense database uses an unsupported schema version', {})
        await this.database.transaction(async (manager) => {
          await manager.query(
            'CREATE TABLE IF NOT EXISTS true_north_domain_meta (domain TEXT PRIMARY KEY NOT NULL, version INTEGER NOT NULL)',
          )
          for (const sql of version === 0 ? EXPENSE_SCHEMA_SQL : EXPENSE_EVENT_SCHEMA_SQL) await manager.query(sql)
          await manager.query("INSERT OR REPLACE INTO true_north_domain_meta (domain, version) VALUES ('expense', 2)")
          if (!shared) await manager.query('PRAGMA user_version = 2')
        })
      })
      this.startMonthNotifications()
    } catch (error) {
      if (remoteErrorOf(error)) throw error
      throw new RemoteError('expense/storage', 'Expense storage could not be opened', {}, { cause: error })
    }
  }

  private startMonthNotifications(): void {
    this.ctx.inject(['trueNorthNotifications'], (scope) => {
      const inbox = scope.trueNorthNotifications
      scope.effect(() => {
        const delivery = new MonthNotificationDelivery({ now: () => new Date(),
          totals: month => this.run(async () => {
            const start = new Date(`${month}-01T00:00:00+08:00`), end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 1) - 8 * 3600000)
            const rows = await this.database.getRepository(transactionSchema).createQueryBuilder('t').where('t.transactionDateTime >= :start AND t.transactionDateTime < :end', { start, end }).getMany()
            return currencyTotals(rows)
          }), upsert: input => inbox.upsert(input),
          report: (error) => { scope.logger.error(new RemoteError('expense/notification-delivery', 'The monthly statement could not reach the inbox; its unchanged delivery will retry.', {}, { cause: error })) },
        }, this.config.statementIntervalMs, this.config.statementDebounceMs, this.config.notificationRetryDelayMs)
        const stop = this.observeChanges(() => { delivery.notify() })
        return async () => { stop(); await delivery.close() }
      }, 'Expense monthly inbox delivery')
    })
  }

  private run<T>(work: () => Promise<T>): Promise<T> {
    if (this.lifetime.signal.aborted)
      return Promise.reject(new RemoteError('expense/closed', 'Expense service is stopping', {}))
    const result = this.operations.then(async () => {
      try {
        return await this.withDbLock(work)
      } catch (error) {
        if (remoteErrorOf(error)) throw error
        throw new RemoteError(
          'expense/storage',
          'Expense operation failed; retain the same command identity when retrying',
          {},
          { cause: error },
        )
      }
    })
    this.operations = result.then(
      () => {},
      () => {},
    )
    return result
  }

  /**
   * Observe committed ledger changes without reading or mirroring business records.
   * @param listener - Coalescing wake-up callback; it must not throw or perform synchronous business work.
   * @returns a disposer; the consumer removes observation before releasing its delivery worker.
   */
  observeChanges(listener: () => void): () => void {
    if (this.lifetime.signal.aborted) throw new RemoteError('expense/closed', 'Expense service is stopping', {})
    this.changes.on('changed', listener)
    return () => {
      this.changes.off('changed', listener)
    }
  }

  /**
   * Read a bounded, ordered batch of transaction facts awaiting delivery.
   * @param limit - Positive maximum batch size from the delivery consumer's validated configuration.
   * @returns detached facts; invalid stored rows stop delivery with a storage failure.
   */
  pendingEvents(limit: number): Promise<ExpenseDomainEvent[]> {
    return this.run(async () =>
      (await this.database.getRepository(eventSchema).find({ order: { sequence: 'ASC' }, take: limit })).map(
        decodeExpenseEvent,
      ),
    )
  }

  /**
   * Remove a fact only after its durable consumer accepted the same identity.
   * @param id - Successfully delivered event identity.
   * @returns whether an outstanding fact was removed; repeated acknowledgements have no effect.
   */
  acknowledgeEvent(id: ExpenseEventId): Promise<boolean> {
    return this.run(async () => (await this.database.getRepository(eventSchema).delete({ id })).affected === 1)
  }

  /**
   * Read committed transactions and currency-separated budget spending.
   * @param filter - Optional ledger filters; budget spending still uses the complete matching budget window.
   * @returns one consistent ledger view, excluding soft-deleted entries.
   */
  @Remote
  async snapshot(filter: ExpenseFilters): Promise<ExpenseSnapshot> {
    return this.run(async () => {
      const transactionRows = await this.database
        .getRepository(transactionSchema)
        .find({ order: { transactionDateTime: 'DESC', id: 'ASC' } })
      const budgetRows = await this.database
        .getRepository(budgetSchema)
        .find({ order: { createdAt: 'DESC', id: 'ASC' } })
      const allTransactions = transactionRows.map(transactionValue)
      let transactions: ExpenseTransaction[]
      let currency: string | null | undefined
      try {
        transactions = filterTransactions(allTransactions, filter)
        currency = filter.currency === undefined ? undefined : normalizeCurrency(filter.currency)
      } catch (error) {
        if (error instanceof ExpenseInputError)
          throw new RemoteError('expense/filter', 'Review the ledger filter dates and currency', {}, { cause: error })
        throw error
      }
      const categories = new Map(Object.entries(categoryTypes).map(([id, type]) => [`${type}:${id}`, { id, type }]))
      for (const row of allTransactions)
        categories.set(`${row.type}:${row.category}`, { id: row.category, type: row.type })
      for (const row of budgetRows) categories.set(`expense:${row.category}`, { id: row.category, type: 'expense' })
      return {
        transactions,
        totals: currencyTotals(transactions),
        statementMonth: statementMonthOf(),
        budgets: budgetRows
          .filter(row => currency === undefined || currency === row.currency)
          .map(({ deletedAt: _deleted, ...row }) => ({
            ...row,
            createdAt: row.createdAt.toISOString(),
            updatedAt: row.updatedAt.toISOString(),
            spent: budgetSpent(row, allTransactions),
          })),
        limits: {
          maxImportFileBytes: this.config.maxImportFileBytes,
          maxImportRows: this.config.maxImportRows,
          maxCurrencyAssignmentRecords: this.config.maxCurrencyAssignmentRecords,
        },
        options: {
          categories: [...categories.values()],
          currencies: [...new Set([...allTransactions, ...budgetRows].map(row => row.currency))].sort((a, b) =>
            (a ?? '').localeCompare(b ?? ''),
          ),
          tags: [...new Set(allTransactions.flatMap(row => row.tags))].sort(),
        },
      }
    })
  }

  /**
   * Observe the initial ledger followed by committed changes.
   * @param filter - Ledger filters retained for this observation.
   * @param signal - Caller-owned observation lifetime.
   * @returns committed snapshots until cancellation or plugin unload.
   */
  @Remote({ mode: 'stream' })
  async *watch(filter: ExpenseFilters, signal: AbortSignal): AsyncIterable<ExpenseSnapshot> {
    const combined = AbortSignal.any([signal, this.lifetime.signal])
    const changes = on(this.changes, 'changed', { signal: combined })
    try {
      yield await this.snapshot(filter)
      for await (const [] of changes) yield await this.snapshot(filter)
    } catch (error) {
      if (!combined.aborted) throw error
    } finally {
      await changes.return?.()
    }
  }

  /**
   * Parse a statement without writing money records.
   * @param input - Explicit source, filename and canonical base64 file data.
   * @returns detached rows, duplicate decisions and expiry for explicit user review.
   */
  @Remote
  async previewBill(input: BillPreviewRequest): Promise<BillPreview> {
    return this.run(async () => {
      if (!input.data.length || input.data.length > Math.ceil(this.config.maxImportFileBytes / 3) * 4)
        throw new RemoteError('expense/import', 'Bill upload exceeds the file limit', { reason: 'size' })
      const bytes = Buffer.from(input.data, 'base64')
      if (bytes.toString('base64') !== input.data)
        throw new RemoteError('expense/import', 'Bill upload is not canonical base64', { reason: 'content' })
      const rows = await parseBill(
        { source: input.source, fileName: input.fileName, bytes },
        {
          maxFileBytes: this.config.maxImportFileBytes,
          maxRows: this.config.maxImportRows,
          maxRecordSize: this.config.maxImportRecordSize,
        },
      )
      return this.previews.create(
        rows,
        await this.existingImportKeys(
          this.database.manager,
          rows.map(row => row.importKey),
        ),
        input.source,
      )
    })
  }

  /**
   * Apply an explicitly confirmed ledger change atomically with its retry receipt.
   * @param command - Exact reviewed transaction, budget, currency or import selection.
   * @param commandId - Stable nonempty identity reused for retries of the same input.
   * @returns committed receipt, idempotent replay or no-write business decision.
   */
  @Remote
  async execute(command: ExpenseCommand, commandId: ExpenseCommandId): Promise<ExpenseCommandResult> {
    if (!commandId.trim()) throw new RemoteError('expense/invalid-request', 'A command identity is required', {})
    return this.run(async () => {
      let result: ExpenseCommandResult
      try {
        const inputHash = commandHash(command)
        result = await this.database.transaction(async (manager) => {
          const repository = manager.getRepository(receiptSchema)
          const existing = await repository.findOneBy({ id: commandId })
          if (existing)
            return existing.inputHash === inputHash
              ? receipt(existing)
              : ({ status: 'rejected', code: 'idempotencyCollision' } as const)
          const decision = await this.applyCommand(manager, command, commandId)
          if (decision.status !== 'applied' && decision.status !== 'noop') return decision
          await repository.save({
            id: commandId,
            inputHash,
            uri: decision.resource.uri,
            revision: decision.resource.revision,
            outputId: decision.output.id ?? null,
            name: decision.output.name ?? null,
            affected: decision.output.affected ?? null,
            imported: decision.output.imported ?? null,
            skipped: decision.output.skipped ?? null,
          })
          return decision
        })
      } catch (error) {
        if (error instanceof ExpenseInputError) return { status: 'rejected', code: error.reason }
        throw error
      }
      if (result.status === 'applied') this.changes.emit('changed')
      return result
    })
  }

  /**
   * Search current transactions without loading the complete ledger.
   * @param text - Literal description, category, currency or identity text; empty text reads the first page.
   * @param offset - Nonnegative offset owned by the resource consumer.
   * @param limit - Positive page bound supplied by validated consumer configuration.
   * @returns a bounded page in stable date/identity order, excluding deleted records.
   */
  searchTransactions(text: string, offset: number, limit: number): Promise<ExpenseTransactionPage> {
    return this.run(async () => {
      const query = this.database
        .getRepository(transactionSchema)
        .createQueryBuilder('record')
        .orderBy('record.transactionDateTime', 'DESC')
        .addOrderBy('record.id', 'ASC')
        .skip(offset)
        .take(limit + 1)
      if (text.trim())
        query.where(
          'instr(lower(record.description), lower(:text)) > 0 OR instr(lower(record.category), lower(:text)) > 0 OR instr(lower(record.currency), lower(:text)) > 0 OR instr(record.id, :text) > 0',
          { text: text.trim() },
        )
      const rows = await query.getMany()
      return {
        items: rows.slice(0, limit).map(transactionValue),
        nextOffset: rows.length > limit ? offset + limit : null,
      }
    })
  }

  /**
   * Resolve one current transaction without scanning other records.
   * @param id - Selected business transaction identity.
   * @returns detached current fields, or null after deletion.
   */
  transaction(id: TransactionId): Promise<ExpenseTransaction | null> {
    return this.run(async () => {
      const row = await this.database.getRepository(transactionSchema).findOneBy({ id })
      return row ? transactionValue(row) : null
    })
  }

  private async createTransaction(
    manager: EntityManager,
    input: TransactionInput,
    commandId: ExpenseCommandId,
    importKey: string | null = null,
    source: BillSource | null = null,
  ): Promise<TransactionRow> {
    const currency = normalizeCurrency(input.currency)
    const amount = validateAmount(input.amount, currency)
    const category = validateCategory(input.category, input.type)
    const date = input.transactionDateTime === undefined ? new Date() : new Date(input.transactionDateTime)
    if (!Number.isFinite(date.getTime())) throw new ExpenseInputError('invalidDate')
    const row = await manager.getRepository(transactionSchema).save({
      id: brandString<TransactionId>(randomUUID()),
      type: input.type,
      amount,
      currency,
      description: input.description,
      category,
      tagsJson: JSON.stringify(input.tags ?? []),
      transactionDateTime: date,
      importKey,
      source,
      revision: 1,
    })
    await recordExpenseEvent(manager, commandId, 'transactionBooked', row)
    return row
  }

  private async existingImportKeys(manager: EntityManager, keys: string[]): Promise<Set<string>> {
    const result = new Set<string>()
    // 500 placeholders stay below SQLite's historical 999-variable protocol limit.
    for (let offset = 0; offset < keys.length; offset += 500) {
      const rows = await manager
        .getRepository(transactionSchema)
        .find({ where: { importKey: In(keys.slice(offset, offset + 500)) }, withDeleted: true })
      for (const row of rows) if (row.importKey) result.add(row.importKey)
    }
    return result
  }

  private async assignCurrency(
    manager: EntityManager,
    input: CurrencyAssignment,
    commandId: ExpenseCommandId,
  ): Promise<ExpenseCommandResult> {
    const currency = normalizeCurrency(input.currency)
    if (
      !currency ||
      !input.records.length ||
      input.records.length > this.config.maxCurrencyAssignmentRecords ||
      new Set(input.records.map(row => row.id)).size !== input.records.length
    )
      throw new ExpenseInputError('invalidSelection')
    for (const ref of input.records) {
      const row =
        input.kind === 'transaction'
          ? await manager.getRepository(transactionSchema).findOneBy({ id: brandString<TransactionId>(ref.id) })
          : await manager.getRepository(budgetSchema).findOneBy({ id: brandString<BudgetId>(ref.id) })
      if (!row)
        return { status: 'notFound', collection: input.kind === 'transaction' ? 'transactions' : 'budgets', id: ref.id }
      const stale = conflict(ref.expectedRevision, row.revision)
      if (stale) return stale
      validateAmount(row.amount, currency)
    }
    for (const ref of input.records) {
      if (input.kind === 'transaction') {
        const repository = manager.getRepository(transactionSchema)
        await repository.update(ref.id, { currency, revision: ref.expectedRevision + 1 })
        const row = await repository.findOneByOrFail({ id: brandString<TransactionId>(ref.id) })
        await recordExpenseEvent(manager, commandId, 'transactionUpdated', row)
      } else await manager.getRepository(budgetSchema).update(ref.id, { currency, revision: ref.expectedRevision + 1 })
    }
    return applied(`tn://expense/currency/${commandId}`, 1, { affected: input.records.length })
  }

  private async applyCommand(
    manager: EntityManager,
    command: ExpenseCommand,
    commandId: ExpenseCommandId,
  ): Promise<ExpenseCommandResult> {
    switch (command.kind) {
      case 'createTransaction': {
        const row = await this.createTransaction(manager, command.input, commandId)
        return applied(`tn://expense/transactions/${row.id}`, row.revision, {
          id: row.id,
          name: row.description || row.category,
        })
      }
      case 'updateTransaction': {
        const repository = manager.getRepository(transactionSchema)
        const row = await repository.findOneBy({ id: command.id })
        if (!row) return { status: 'notFound', collection: 'transactions', id: command.id }
        const stale = conflict(command.expectedRevision, row.revision)
        if (stale) return stale
        const input = command.input
        if (input.currency !== undefined) row.currency = normalizeCurrency(input.currency)
        row.amount = validateAmount(input.amount ?? row.amount, row.currency)
        if (input.category !== undefined) row.category = input.category
        if (input.type !== undefined) row.type = input.type
        row.category = validateCategory(row.category, row.type)
        if (input.description !== undefined) row.description = input.description
        if (input.tags !== undefined) row.tagsJson = JSON.stringify(input.tags)
        if (input.transactionDateTime !== undefined) {
          const date = new Date(input.transactionDateTime)
          if (!Number.isFinite(date.getTime())) throw new ExpenseInputError('invalidDate')
          row.transactionDateTime = date
        }
        row.revision++
        await repository.save(row)
        await recordExpenseEvent(manager, commandId, 'transactionUpdated', row)
        return applied(`tn://expense/transactions/${row.id}`, row.revision, {
          id: row.id,
          name: row.description || row.category,
        })
      }
      case 'deleteTransaction': {
        const repository = manager.getRepository(transactionSchema)
        const row = await repository.findOne({ where: { id: command.id }, withDeleted: true })
        if (!row) return { status: 'notFound', collection: 'transactions', id: command.id }
        if (row.deletedAt)
          return {
            status: 'noop',
            resource: { uri: `tn://expense/transactions/${row.id}`, revision: row.revision },
            output: { id: row.id },
          }
        const stale = conflict(command.expectedRevision, row.revision)
        if (stale) return stale
        row.revision++
        await repository.save(row)
        await repository.softDelete(row.id)
        await recordExpenseEvent(manager, commandId, 'transactionDeleted', row)
        return applied(`tn://expense/transactions/${row.id}`, row.revision, { id: row.id })
      }
      case 'createBudget': {
        const input = command.input
        const category = validateCategory(input.category, 'expense')
        validateBudgetDates(input)
        const currency = normalizeCurrency(input.currency)
        const row = await manager.getRepository(budgetSchema).save({
          id: brandString<BudgetId>(randomUUID()),
          category,
          amount: validateAmount(input.amount, currency),
          currency,
          period: input.period,
          startDate: input.startDate,
          endDate: input.endDate || null,
          revision: 1,
        })
        return applied(`tn://expense/budgets/${row.id}`, row.revision, { id: row.id, name: row.category })
      }
      case 'updateBudget': {
        const repository = manager.getRepository(budgetSchema)
        const row = await repository.findOneBy({ id: command.id })
        if (!row) return { status: 'notFound', collection: 'budgets', id: command.id }
        const stale = conflict(command.expectedRevision, row.revision)
        if (stale) return stale
        const input = command.input
        if (input.currency !== undefined) row.currency = normalizeCurrency(input.currency)
        row.amount = validateAmount(input.amount ?? row.amount, row.currency)
        if (input.category !== undefined) {
          if (!input.category.trim()) throw new ExpenseInputError('categoryRequired')
          row.category = input.category.trim()
        }
        if (input.period !== undefined) row.period = input.period
        if (input.startDate !== undefined) row.startDate = input.startDate
        if (input.endDate !== undefined) row.endDate = input.endDate || null
        row.category = validateCategory(row.category, 'expense')
        validateBudgetDates(row)
        row.revision++
        await repository.save(row)
        return applied(`tn://expense/budgets/${row.id}`, row.revision, { id: row.id, name: row.category })
      }
      case 'deleteBudget': {
        const repository = manager.getRepository(budgetSchema)
        const row = await repository.findOne({ where: { id: command.id }, withDeleted: true })
        if (!row) return { status: 'notFound', collection: 'budgets', id: command.id }
        if (row.deletedAt)
          return {
            status: 'noop',
            resource: { uri: `tn://expense/budgets/${row.id}`, revision: row.revision },
            output: { id: row.id },
          }
        const stale = conflict(command.expectedRevision, row.revision)
        if (stale) return stale
        row.revision++
        await repository.save(row)
        await repository.softDelete(row.id)
        return applied(`tn://expense/budgets/${row.id}`, row.revision, { id: row.id })
      }
      case 'assignCurrency':
        return this.assignCurrency(manager, command.input, commandId)
      case 'importBill': {
        const selection = this.previews.select(command.input)
        const seen = await this.existingImportKeys(
          manager,
          selection.rows.map(row => row.importKey),
        )
        let imported = 0
        for (const row of selection.rows) {
          if (seen.has(row.importKey)) continue
          await this.createTransaction(manager, row.transaction, commandId, row.importKey, selection.source)
          seen.add(row.importKey)
          imported++
        }
        return applied(`tn://expense/imports/${commandId}`, 1, {
          imported,
          skipped: selection.rows.length - imported + selection.duplicateCount,
        })
      }
      default:
        return assertNever(command)
    }
  }
}

export default TrueNorthExpense
