/** Native personal ledger with atomic commands, budget windows and reviewed imports. */
import { assetBook, assetSql, journalSql, writeAsset } from './assets.ts'
import { createHash, randomUUID } from 'node:crypto'
import { EventEmitter, on } from 'node:events'
import { chmod, mkdir, open } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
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
import { spendingBreakdown, currencyDigits, currencyTotals, normalizeCurrency, validateAmount } from './money.ts'
import { ExpenseInputError, validateCategory } from './validation.ts'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { BillPreviews } from './bill-previews.ts'
import { resolveAccounts, commitAccounts } from './bill-accounts.ts'
import { activeRules, classifyBill } from './bill-rules.ts'
import { readRules, writeRules, rulesSql, checkRule, facts, restoreFacts } from './rule-store.ts'
import { parseBill } from './bill-parser.ts'
import { filterTransactions } from './query.ts'
import { categoryTypes } from './categories.ts'
import { decodeExpenseEvent, recordExpenseEvent } from './events.ts'
import type {} from '@deepseek-ai/dsh-true-north-notifications'
import { MonthNotificationDelivery } from './month-notifications.ts'
import type {
  BillPreviewRequest,
  BillRow,
  FundId,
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
  interface RemoteErrorDetailsMap {
    /** A monthly inbox presentation remains pending after delivery uncertainty. */ 'expense/notification-delivery': Record<
      string,
      never
    >
  }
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
    ...(row.refundOf ? { refundOf: row.refundOf } : {}),
    ...(row.accountId ? { accountId: row.accountId } : {}),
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

  /** Verify a private backup before upgrading existing ledgers. Reject newer generations. */
  async [Service.init](): Promise<void> {
    try {
      await this.withDbLock(async () => {
        await mkdir(dirname(this.config.databasePath), { recursive: true, mode: 0o700 })
        await open(this.config.databasePath, 'wx', 0o600)
          .then(h => h.close())
          .catch(() => undefined)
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
        if (version === 7) return
        if (
          version !== 0 &&
          version !== 1 &&
          version !== 2 &&
          version !== 3 &&
          version !== 4 &&
          version !== 5 &&
          version !== 6
        )
          throw new RemoteError('expense/schema-version', 'Expense database uses an unsupported schema version', {})
        if (version !== 0) {
          const file = this.config.databasePath + '.before-assets-' + randomUUID() + '.sqlite'
          await (await open(file, 'wx', 0o600)).close()
          await this.database.query('VACUUM INTO ?', [file])
          const backup = new DatabaseSync(file, { readOnly: true })
          try {
            if (backup.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok')
              throw new RemoteError('expense/storage', 'Ledger backup integrity check failed', {})
          } finally {
            backup.close()
          }
        }
        await this.database.transaction(async (manager) => {
          await manager.query(
            'CREATE TABLE IF NOT EXISTS true_north_domain_meta (domain TEXT PRIMARY KEY NOT NULL, version INTEGER NOT NULL)',
          )
          if (version === 0 || version === 1) {
            for (const sql of version === 0 ? EXPENSE_SCHEMA_SQL : EXPENSE_EVENT_SCHEMA_SQL) await manager.query(sql)
          }
          if (version < 3) for (const sql of assetSql) await manager.query(sql)
          if (version < 4) for (const sql of journalSql) await manager.query(sql)
          if (version < 5) for (const sql of rulesSql) await manager.query(sql)
          if (version < 6)
            await manager.query(
              "ALTER TABLE expense_fund ADD COLUMN credit INTEGER NOT NULL DEFAULT 0 CHECK(credit=0 OR (credit=1 AND kind='custom'))",
            )
          await manager.query(
            "ALTER TABLE expense_fund ADD COLUMN investment INTEGER NOT NULL DEFAULT 0 CHECK(investment=0 OR (investment=1 AND kind='custom' AND credit=0))",
          )
          await manager.query("INSERT OR REPLACE INTO true_north_domain_meta (domain, version) VALUES ('expense', 7)")
          if (!shared) await manager.query('PRAGMA user_version = 7')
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
        const delivery = new MonthNotificationDelivery(
          {
            now: () => new Date(),
            totals: month =>
              this.run(async () => {
                const start = new Date(`${month}-01T00:00:00+08:00`),
                  end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 1) - 8 * 3600000)
                const rows = await this.database
                  .getRepository(transactionSchema)
                  .createQueryBuilder('t')
                  .where('t.transactionDateTime >= :start AND t.transactionDateTime < :end', { start, end })
                  .getMany()
                return currencyTotals(rows.filter(r => r.transactionDateTime.getTime() <= Date.now()))
              }),
            upsert: input => inbox.upsert(input),
            report: (error) => {
              scope.logger.error(
                new RemoteError(
                  'expense/notification-delivery',
                  'The monthly statement could not reach the inbox; its unchanged delivery will retry.',
                  {},
                  { cause: error },
                ),
              )
            },
          },
          this.config.statementIntervalMs,
          this.config.statementDebounceMs,
          this.config.notificationRetryDelayMs,
        )
        const stop = this.observeChanges(() => {
          delivery.notify()
        })
        return async () => {
          stop()
          await delivery.close()
        }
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
      const now = Date.now()
      const allTransactions = transactionRows
        .filter(r => r.transactionDateTime.getTime() <= now)
        .map(transactionValue)
      const book = await assetBook(this.database.manager, transactionRows)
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
        rules: await readRules(this.database.manager),
        breakdown: spendingBreakdown(transactions),
        assets: {
          ...book,
          journal: allTransactions.filter(r => r.accountId),
          currentMonth: currencyTotals(filterTransactions(allTransactions, { period: 'monthly' })),
        },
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
          currencies: [...new Set([...allTransactions, ...budgetRows, ...book.funds].map(row => row.currency))].sort(
            (a, b) => (a ?? '').localeCompare(b ?? ''),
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
      if (!['alipay', 'wechat'].includes(input.source))
        throw new RemoteError('expense/import', 'Unsupported source', { reason: 'source' })
      const stored = await this.database.getRepository(transactionSchema).find()
      const known = new Map(stored.flatMap(r => (r.importKey ? [[r.importKey, transactionValue(r)] as const] : [])))
      const signatures = new Map<string, number>()
      for (const r of stored) {
        const key = [r.currency, r.amount, r.transactionDateTime.toISOString(), r.type].join('|')
        signatures.set(key, (signatures.get(key) ?? 0) + 1)
      }
      const settings = await readRules(this.database.manager)
      const candidate = input.trial ?? input.temporary
      if (candidate) {
        try {
          checkRule(candidate)
        } catch (error) {
          if (error instanceof ExpenseInputError)
            throw new RemoteError('expense/import', 'Invalid statement rule', { reason: 'content' }, { cause: error })
          throw error
        }
        settings.edits = settings.edits.filter(r => r.id !== candidate.id).concat(candidate)
      }
      let rows: BillRow[]
      if (input.history === 'scan') {
        rows = stored
          .filter((r): r is typeof r & { importKey: string } =>
            r.source === input.source && !!r.importKey && !r.refundOf)
          .map(r => ({
            rowId: brandString<BillRow['rowId']>(r.id),
            externalId: r.importKey.slice(input.source.length + 1),
            importKey: r.importKey,
            state: 'review',
            reason: 'missingEndpoint',
            counterparty: '',
            originalType: r.type,
            status: '',
            transaction: transactionValue(r),
            ...(r.accountId ? { accountId: r.accountId } : {}),
          }))
        const saved: { import_key: string; facts: string }[] = await this.database.query('SELECT * FROM expense_facts')
        const index = new Map(saved.map(f => [f.import_key, f.facts]))
        const enabled = activeRules(settings.edits)
        for (const row of rows) {
          const raw = index.get(row.importKey)
          if (raw) {
            restoreFacts(row, raw)
            delete row.accountId
            classifyBill(row, input.source, enabled)
          }
        }
      } else {
        if (!input.data.length || input.data.length > Math.ceil(this.config.maxImportFileBytes / 3) * 4)
          throw new RemoteError('expense/import', 'Bill upload exceeds the file limit', { reason: 'size' })
        const bytes = Buffer.from(input.data, 'base64')
        if (bytes.toString('base64') !== input.data)
          throw new RemoteError('expense/import', 'Invalid base64', { reason: 'content' })
        rows = await parseBill(
          { source: input.source, fileName: input.fileName, bytes },
          {
            maxFileBytes: this.config.maxImportFileBytes,
            ...(input.history ? { originalCurrencies: new Map([...known].map(([k, v]) => [k, v.currency])) } : {}),
            rules: settings.edits,
            currency: settings.currency,
            maxRows: this.config.maxImportRows,
            maxRecordSize: this.config.maxImportRecordSize,
          },
        )
      }
      if (input.history) {
        const linked = new Map<string, ExpenseTransaction[]>()
        for (const tx of known.values())
          if (tx.refundOf) {
            const group = linked.get(tx.refundOf) ?? []
            group.push(tx)
            linked.set(tx.refundOf, group)
          }
        rows = rows.filter((row) => {
          const old = known.get(row.importKey)
          if (!old || old.refundOf || row.state === 'invalid' || row.refundOf) return false
          const day = new Date(Date.parse(old.transactionDateTime) + 28800000).toISOString().slice(0, 10)
          if (
            (input.from && day < input.from) ||
            (input.to && day > input.to) ||
            (input.fund && input.fund !== old.accountId)
          )
            return false
          row.previous = old
          const refunds = linked.get(row.importKey)
          if (refunds) row.linkedRefunds = refunds
          if (!row.explicitCurrency) row.transaction.currency = old.currency

          if (
            row.transaction.amount !== old.amount ||
            row.transaction.transactionDateTime !== old.transactionDateTime
          ) {
            row.state = 'invalid'
            row.reason = 'invalidValue'
          }
          if (row.state !== 'ready' || row.internal) {
            row.transaction.type = old.type
            row.transaction.category = old.category
          }
          row.transaction.tags = [...new Set([...old.tags, ...(row.transaction.tags ?? [])])]
          return true
        })
      }
      if (rows.length > this.config.maxImportRows)
        throw new RemoteError('expense/import', 'Too many records', { reason: 'rows' })
      const book = await assetBook(this.database.manager, stored)
      const proposed = await resolveAccounts(
        this.database.manager,
        rows.some(r => r.transferIfOwned) ? { ...book, journal: stored.map(transactionValue) } : book,
        rows,
        input.source,
        known,
      )
      const selectedRule = input.rule
      if (selectedRule) rows = rows.filter(r => r.matched?.includes(selectedRule))
      for (const row of rows) {
        const tx = row.transaction
        const count = signatures.get([tx.currency, tx.amount, tx.transactionDateTime, tx.type].join('|')) ?? 0
        if (!row.destination && count > (row.previous ? 1 : 0)) row.similar = true
      }
      const previews = input.trial
        ? new BillPreviews({ maxPreviews: 1, previewTtlMs: this.config.previewTtlMs })
        : this.previews
      return previews.create(
        rows,
        input.history
          ? new Set()
          : await this.existingImportKeys(
            this.database.manager,
            rows.map(r => r.importKey),
          ),
        input.source,
        proposed,
        !!input.history,
        settings.revision,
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
          const affectsAccounts = ![
            'saveRules',
            'createBudget',
            'updateBudget',
            'deleteBudget',
            'assignCurrency',
            'openFund',
            'editFund',
            'reconcile',
          ].includes(command.kind)
          const balances = affectsAccounts ? await assetBook(manager) : undefined
          const decision = await this.applyCommand(manager, command, commandId)
          if (decision.status !== 'applied' && decision.status !== 'noop') return decision
          if (balances) {
            const original = new Map(balances.funds.map(f => [f.id, f]))
            const updated = await assetBook(manager)
            for (const fund of updated.funds) {
              const old = original.get(fund.id)
              if (old?.archived && fund.archived && old.balance !== fund.balance)
                throw new ExpenseInputError('archivedFund')
              if (fund.kind !== 'credit' && fund.balance < Math.min(old?.balance ?? 0, 0))
                throw new ExpenseInputError('insufficientFunds')
            }
          }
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
    refundOf: string | null = null,
  ): Promise<TransactionRow> {
    const currency = normalizeCurrency(input.currency)
    const amount = validateAmount(input.amount, currency)
    const category = validateCategory(input.category, input.type)
    const date = input.transactionDateTime === undefined ? new Date() : new Date(input.transactionDateTime)
    if (!Number.isFinite(date.getTime()) || date.getTime() > Date.now()) throw new ExpenseInputError('invalidDate')
    if (input.accountId != null) await this.checkFund(manager, input.accountId, currency)
    const row = await manager.getRepository(transactionSchema).save({
      accountId: input.accountId ?? null,
      id: brandString<TransactionId>(randomUUID()),
      type: input.type,
      amount,
      currency,
      description: input.description,
      category,
      tagsJson: JSON.stringify(input.tags ?? []),
      transactionDateTime: date,
      importKey,
      refundOf,
      source,
      revision: 1,
    })
    await recordExpenseEvent(manager, commandId, 'transactionBooked', row)
    return row
  }

  private async checkFund(manager: EntityManager, id: string, currency: string | null): Promise<void> {
    const rows: { id: string }[] = await manager.query(
      'SELECT id FROM expense_fund WHERE id=? AND currency=? AND archived=0',
      [id, currency],
    )
    if (!rows.length) throw new ExpenseInputError('invalidSelection')
  }

  private async existingImportKeys(manager: EntityManager, keys: string[]): Promise<Set<string>> {
    const result = new Set<string>()
    // 500 placeholders stay below SQLite's historical 999-variable protocol limit.
    for (let offset = 0; offset < keys.length; offset += 500) {
      const rows = await manager
        .getRepository(transactionSchema)
        .find({ where: { importKey: In(keys.slice(offset, offset + 500)) }, withDeleted: true })
      const batch = keys.slice(offset, offset + 500)
      const transfers: { key: string }[] = await manager.query(
        `SELECT import_key AS key FROM expense_move WHERE import_key IN (${batch.map(() => '?').join(',')})`,
        batch,
      )
      for (const move of transfers) result.add(move.key)
      const linked: { key: string }[] = await manager.query(
        `SELECT import_key AS key FROM expense_evidence WHERE import_key IN (${batch.map(() => '?').join(',')})`,
        batch,
      )
      for (const item of linked) result.add(item.key)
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
      if (
        'refundOf' in row &&
        (row.refundOf ||
          (row.importKey && (await manager.getRepository(transactionSchema).findOneBy({ refundOf: row.importKey }))))
      )
        throw new ExpenseInputError('reviewRequired')
      if ('accountId' in row && row.accountId && currency !== row.currency)
        throw new ExpenseInputError('invalidCurrency')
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
      case 'saveRules': {
        const { revision } = await readRules(manager)
        if (command.expectedRevision !== revision)
          return { status: 'conflict', expectedRevision: command.expectedRevision, actualRevision: revision }
        await writeRules(manager, command.input, revision + 1)
        return applied('tn://expense/rules/' + commandId, revision + 1, { affected: 1 })
      }
      case 'undoCorrections': {
        const items: {
          record: TransactionId
          revision: number
          fund: FundId | null
          currency: string | null
          prior: string | null
          movement: string | null
        }[] = await manager.query('SELECT * FROM expense_correction WHERE batch=? AND undone=0', [command.id])
        if (!items.length) throw new ExpenseInputError('invalidSelection')
        const repo = manager.getRepository(transactionSchema)
        const restoring = new Set(items.map(item => item.record))
        for (const item of items) {
          const tx = await repo.findOne({ where: { id: item.record }, withDeleted: true })
          if (!tx || tx.revision !== item.revision || !!tx.deletedAt !== !!item.movement)
            throw new ExpenseInputError('invalidSelection')
          if (item.fund) await this.checkFund(manager, item.fund, item.currency)
          if (tx.accountId) await this.checkFund(manager, tx.accountId, tx.currency)
          if (item.movement) {
            const archived = await manager.query<unknown[]>(
              'SELECT 1 FROM expense_move m JOIN expense_fund f ON f.id IN (m.origin,m.destination) WHERE m.id=? AND f.archived=1',
              [item.movement],
            )
            if (archived.length) throw new ExpenseInputError('archivedFund')
            const own = await manager.query<unknown[]>('SELECT 1 FROM expense_move WHERE id=? AND correction=?', [
              item.movement,
              command.id,
            ])
            if (!own.length) {
              await manager.query('DELETE FROM expense_evidence WHERE movement=? AND import_key=?', [
                item.movement,
                tx.importKey,
              ])
            } else {
              const linked = await manager.query<unknown[]>('SELECT 1 FROM expense_evidence WHERE movement=?', [item.movement])
              if (linked.length) throw new ExpenseInputError('reviewRequired')
              await manager.query('UPDATE expense_move SET undone=1, import_key=NULL WHERE id=? AND correction=?', [
                item.movement,
                command.id,
              ])
            }
          }
          if (item.prior) {
            if (tx.importKey && (await repo.findBy({ refundOf: tx.importKey })).some(r => !restoring.has(r.id)))
              throw new ExpenseInputError('reviewRequired')
            const prior = zod
              .object({ type: zod.enum(['income', 'expense']), category: zod.string(), tagsJson: zod.string() })
              .parse(JSON.parse(item.prior))
            Object.assign(tx, prior)
          }
          tx.deletedAt = null
          tx.accountId = item.fund
          tx.currency = item.currency
          tx.revision++
          await repo.save(tx)
          await recordExpenseEvent(manager, commandId, 'transactionUpdated', tx)
        }
        await manager.query('UPDATE expense_correction SET undone=1 WHERE batch=?', [command.id])
        return applied('tn://expense/corrections/' + commandId, 1, { affected: items.length })
      }
      case 'openFund':
      case 'editFund':
      case 'transfer':
      case 'undoMove':
      case 'reconcile': {
        const id = await writeAsset(manager, command, commandId)
        return applied(`tn://expense/assets/${id}`, 1, { affected: 1 })
      }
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
        if (row.refundOf || (row.importKey && (await repository.findOneBy({ refundOf: row.importKey }))))
          throw new ExpenseInputError('invalidSelection')
        if (
          input.accountId &&
          row.currency &&
          input.currency !== undefined &&
          normalizeCurrency(input.currency) !== row.currency
        )
          throw new ExpenseInputError('invalidCurrency')
        if (row.accountId) await this.checkFund(manager, row.accountId, row.currency)
        if (input.currency !== undefined) row.currency = normalizeCurrency(input.currency)
        if (input.accountId !== undefined) row.accountId = input.accountId
        if (row.accountId != null) await this.checkFund(manager, row.accountId, row.currency)
        row.amount = validateAmount(input.amount ?? row.amount, row.currency)
        if (input.category !== undefined) row.category = input.category
        if (input.type !== undefined) row.type = input.type
        row.category = validateCategory(row.category, row.type)
        if (input.description !== undefined) row.description = input.description
        if (input.tags !== undefined) row.tagsJson = JSON.stringify(input.tags)
        if (input.transactionDateTime !== undefined) {
          const date = new Date(input.transactionDateTime)
          if (!Number.isFinite(date.getTime()) || date.getTime() > Date.now())
            throw new ExpenseInputError('invalidDate')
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
        if (row.accountId) await this.checkFund(manager, row.accountId, row.currency)
        if (row.importKey && (await repository.findOneBy({ refundOf: row.importKey })))
          throw new ExpenseInputError('reviewRequired')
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
      case 'assignFund': {
        if (
          !command.records.length ||
          command.records.length > this.config.maxCurrencyAssignmentRecords ||
          new Set(command.records.map(r => r.id)).size !== command.records.length
        )
          throw new ExpenseInputError('invalidSelection')
        const repository = manager.getRepository(transactionSchema)
        for (const ref of command.records) {
          const row = await repository.findOneBy({ id: ref.id })
          if (!row) return { status: 'notFound', collection: 'transactions', id: ref.id }
          const stale = conflict(ref.expectedRevision, row.revision)
          if (stale) return stale
          if (row.refundOf || (row.importKey && (await repository.findOneBy({ refundOf: row.importKey }))))
            throw new ExpenseInputError('reviewRequired')
          if (row.accountId) await this.checkFund(manager, row.accountId, row.currency)
          if (command.accountId) await this.checkFund(manager, command.accountId, row.currency)
        }
        for (const ref of command.records) {
          await repository.update(ref.id, { accountId: command.accountId, revision: ref.expectedRevision + 1 })
          await recordExpenseEvent(
            manager,
            commandId,
            'transactionUpdated',
            await repository.findOneByOrFail({ id: ref.id }),
          )
        }
        return applied(`tn://expense/assignments/${commandId}`, 1, { affected: command.records.length })
      }
      case 'assignCurrency':
        return this.assignCurrency(manager, command.input, commandId)
      case 'importBill': {
        const selection = this.previews.select(command.input, (await readRules(manager)).revision)
        const seen = await this.existingImportKeys(
          manager,
          selection.rows.map(row => row.importKey),
        )
        let imported = 0
        const entries = selection.rows.filter(row => row.previous || !seen.has(row.importKey))
        await commitAccounts(manager, entries, selection.proposed, command.input.createFunds ?? [])
        const repo = manager.getRepository(transactionSchema)
        const at = new Date().toISOString()
        for (const row of entries.sort((a, b) => Number(!!a.refundOf) - Number(!!b.refundOf))) {
          if (row.direction !== undefined)
            await manager.query('INSERT OR REPLACE INTO expense_facts VALUES(?,?)', [row.importKey, facts(row)])
          const tx = row.transaction
          const account = row.accountId ?? null
          const destination = row.destination
          if (account) await this.checkFund(manager, account, tx.currency ?? null)
          if (destination && (!account || !tx.transactionDateTime)) throw new ExpenseInputError('invalidSelection')
          const link = command.input.overrides?.[row.rowId]?.link
          if (link && (!destination || !row.matchingMove)) throw new ExpenseInputError('invalidSelection')
          const movement = brandString<ExpenseCommandId>(randomUUID())
          if (row.previous) {
            const previous = await repo.findOneBy({ id: row.previous.id })
            if (!previous || previous.revision !== row.previous.revision || previous.importKey !== row.importKey)
              throw new ExpenseInputError('previewExpired')
            if (previous.accountId) await this.checkFund(manager, previous.accountId, previous.currency)
            if (
              !destination &&
              account === previous.accountId &&
              tx.currency === previous.currency &&
              tx.type === previous.type &&
              tx.category === previous.category &&
              JSON.stringify(tx.tags ?? []) === previous.tagsJson
            )
              throw new ExpenseInputError('reviewRequired')
            const refunds = await repo.findBy({ refundOf: row.importKey })
            const reviewed = new Map(row.linkedRefunds?.map(r => [r.id, r.revision]))
            if (refunds.length !== reviewed.size || refunds.some(r => reviewed.get(r.id) !== r.revision))
              throw new ExpenseInputError('previewExpired')
            if (refunds.length && (destination || tx.type !== 'expense' || tx.currency !== previous.currency))
              throw new ExpenseInputError('reviewRequired')
            for (const refund of refunds) {
              if (refund.accountId) await this.checkFund(manager, refund.accountId, refund.currency)
              await manager.query(
                'INSERT INTO expense_correction(batch,at,record,revision,fund,currency,movement,prior) VALUES(?,?,?,?,?,?,?,?)',
                [
                  commandId,
                  at,
                  refund.id,
                  refund.revision + 1,
                  refund.accountId,
                  refund.currency,
                  null,
                  JSON.stringify({ type: refund.type, category: refund.category, tagsJson: refund.tagsJson }),
                ],
              )
              refund.revision++
              refund.accountId = account
              refund.category = tx.category
              await repo.save(refund)
              await recordExpenseEvent(manager, commandId, 'transactionUpdated', refund)
            }
            await manager.query(
              'INSERT INTO expense_correction(batch,at,record,revision,fund,currency,movement,prior) VALUES(?,?,?,?,?,?,?,?)',
              [
                commandId,
                at,
                previous.id,
                previous.revision + 1,
                previous.accountId,
                previous.currency,
                destination ? (link ? row.matchingMove : movement) : null,
                JSON.stringify({ type: previous.type, category: previous.category, tagsJson: previous.tagsJson }),
              ],
            )
            previous.revision++
            if (destination) previous.deletedAt = new Date()
            else {
              previous.type = tx.type
              previous.category = tx.category
              previous.tagsJson = JSON.stringify(tx.tags ?? [])
              previous.accountId = account
              previous.currency = tx.currency ?? null
            }
            await repo.save(previous)
            await recordExpenseEvent(
              manager,
              commandId,
              destination ? 'transactionDeleted' : 'transactionUpdated',
              previous,
            )
          }
          if (destination && account && tx.transactionDateTime) {
            if (link) {
              if (!row.matchingMove) throw new ExpenseInputError('invalidSelection')
              const match = await manager.query<unknown[]>(
                'SELECT id FROM expense_move WHERE id=? AND origin=? AND destination=? AND amount=? AND undone=0',
                [row.matchingMove, account, destination, tx.amount],
              )
              if (!match.length) throw new ExpenseInputError('invalidSelection')
              await manager.query('INSERT INTO expense_evidence(import_key,movement) VALUES(?,?)', [
                row.importKey,
                row.matchingMove,
              ])
            } else {
              await writeAsset(
                manager,
                {
                  kind: 'transfer',
                  origin: account,
                  destination,
                  amount: tx.amount,
                  at: tx.transactionDateTime,
                  note: tx.description,
                },
                movement,
                row.previous ? null : row.importKey,
              )
              if (row.previous)
                await manager.query('UPDATE expense_move SET correction=? WHERE id=?', [commandId, movement])
            }
          } else if (!row.previous) {
            if (row.refundOf) {
              const original = await repo.findOneBy({ importKey: row.refundOf })
              if (
                !original ||
                original.type !== 'expense' ||
                original.refundOf ||
                original.transactionDateTime.toISOString() > String(tx.transactionDateTime) ||
                original.currency !== tx.currency ||
                original.category !== tx.category
              )
                throw new ExpenseInputError('reviewRequired')
              const refunds = await repo.findBy({ refundOf: row.refundOf })
              const factor = 10 ** currencyDigits(original.currency)
              if (
                refunds.reduce((n, r) => n + Math.round(r.amount * factor), Math.round(tx.amount * factor)) >
                Math.round(original.amount * factor)
              )
                throw new ExpenseInputError('invalidAmount')
              if (original.accountId && account && account !== original.accountId)
                throw new ExpenseInputError('invalidSelection')
              await this.createTransaction(
                manager,
                { ...tx, accountId: original.accountId ?? account },
                commandId,
                row.importKey,
                selection.source,
                row.refundOf,
              )
            } else
              await this.createTransaction(
                manager,
                { ...tx, accountId: account },
                commandId,
                row.importKey,
                selection.source,
              )
          }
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
