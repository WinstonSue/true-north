/** Fresh personal-ledger schema with soft-delete identities and atomic command receipts. */
import { EntitySchema } from 'typeorm'
import type {
  FundId,
  BillSource,
  BudgetId,
  BudgetPeriod,
  ExpenseCommandId,
  ExpenseDomainEvent,
  TransactionId,
  TransactionType,
} from './types.ts'

interface RecordRow {
  createdAt: Date
  updatedAt: Date
  deletedAt: Date | null
  revision: number
}
/** Scalar transaction fields; tag JSON is validated when read. */
export interface TransactionRow extends RecordRow {
  id: TransactionId
  type: TransactionType
  amount: number
  currency: string | null
  description: string
  category: string
  tagsJson: string
  transactionDateTime: Date
  accountId: FundId | null
  refundOf: string | null
  importKey: string | null
  source: BillSource | null
}
/** Persisted budget without derived spending. */
export interface BudgetRow extends RecordRow {
  id: BudgetId
  category: string
  amount: number
  currency: string | null
  period: BudgetPeriod
  startDate: string
  endDate: string | null
}
/** Scalar command receipt retained across restarts. */
export interface ReceiptRow {
  id: ExpenseCommandId
  inputHash: string
  uri: string
  revision: number
  outputId: TransactionId | BudgetId | null
  name: string | null
  affected: number | null
  imported: number | null
  skipped: number | null
}

/** Sequence orders pending facts independently of their stable event identity. */
export interface ExpenseEventRow extends ExpenseDomainEvent {
  sequence: number
}

/** Transaction facts remain immutable until acknowledged by the domain adapter. */
export const eventSchema = new EntitySchema<ExpenseEventRow>({
  name: 'TrueNorthExpenseEvent',
  tableName: 'expense_event',
  columns: {
    sequence: { type: 'int', primary: true, generated: 'increment' },
    id: { type: 'varchar', unique: true },
    commandId: { name: 'command_id', type: 'varchar' },
    kind: { type: 'varchar' },
    transactionId: { name: 'transaction_id', type: 'varchar' },
    revision: { type: 'int' },
    title: { type: 'text' },
    occurredAt: { name: 'occurred_at', type: 'varchar' },
  },
})

/** Schema generation two adds a durable transaction-event outbox without rewriting ledger records. */
export const EXPENSE_EVENT_SCHEMA_SQL = [
  `CREATE TABLE expense_event (sequence integer PRIMARY KEY AUTOINCREMENT NOT NULL, id varchar NOT NULL UNIQUE,
    command_id varchar NOT NULL, kind varchar NOT NULL CHECK(kind IN ('transactionBooked','transactionUpdated','transactionDeleted')),
    transaction_id varchar NOT NULL, revision int NOT NULL CHECK(revision > 0), title text NOT NULL, occurred_at varchar NOT NULL)`,
  'CREATE TRIGGER expense_event_immutable BEFORE UPDATE ON expense_event BEGIN SELECT RAISE(ABORT, \'Expense events are immutable\'); END',
] as const

const recordColumns = {
  id: { type: 'varchar', primary: true },
  createdAt: { name: 'created_at', type: 'datetime', createDate: true },
  updatedAt: { name: 'updated_at', type: 'datetime', updateDate: true },
  deletedAt: { name: 'deleted_at', type: 'datetime', nullable: true, deleteDate: true },
  revision: { type: 'int', default: 1 },
} as const

/** Soft-deleted imported entries retain their unique provider identity. */
export const transactionSchema = new EntitySchema<TransactionRow>({
  name: 'TrueNorthExpenseTransaction',
  tableName: 'expense_transaction',
  columns: {
    ...recordColumns,
    type: { type: 'varchar' },
    amount: { type: 'real' },
    currency: { type: 'varchar', nullable: true },
    description: { type: 'text' },
    category: { type: 'varchar' },
    tagsJson: { name: 'tags_json', type: 'text' },
    transactionDateTime: { name: 'transaction_datetime', type: 'datetime' },
    accountId: { name: 'fund_id', type: 'varchar', nullable: true },
    refundOf: { name: 'refund_of', type: 'text', nullable: true },
    importKey: { name: 'import_key', type: 'varchar', nullable: true },
    source: { type: 'varchar', nullable: true },
  },
})
/** Currency-separated category budgets. */
export const budgetSchema = new EntitySchema<BudgetRow>({
  name: 'TrueNorthExpenseBudget',
  tableName: 'expense_budget',
  columns: {
    ...recordColumns,
    category: { type: 'varchar' },
    amount: { type: 'real' },
    currency: { type: 'varchar', nullable: true },
    period: { type: 'varchar' },
    startDate: { name: 'start_date', type: 'varchar' },
    endDate: { name: 'end_date', type: 'varchar', nullable: true },
  },
})
/** Commit receipts without open-ended persisted JSON. */
export const receiptSchema = new EntitySchema<ReceiptRow>({
  name: 'TrueNorthExpenseReceipt',
  tableName: 'expense_receipt',
  columns: {
    id: { type: 'varchar', primary: true },
    inputHash: { name: 'input_hash', type: 'varchar' },
    uri: { type: 'varchar' },
    revision: { type: 'int' },
    outputId: { name: 'output_id', type: 'varchar', nullable: true },
    name: { type: 'varchar', nullable: true },
    affected: { type: 'int', nullable: true },
    imported: { type: 'int', nullable: true },
    skipped: { type: 'int', nullable: true },
  },
})

/** Initial schema installed atomically for an empty product database. */
export const EXPENSE_SCHEMA_SQL = [
  `CREATE TABLE expense_transaction (id varchar PRIMARY KEY NOT NULL, type varchar NOT NULL CHECK(type IN ('income','expense')),
    amount real NOT NULL CHECK(amount > 0), currency varchar, description text NOT NULL, category varchar NOT NULL, tags_json text NOT NULL,
    transaction_datetime datetime NOT NULL, import_key varchar, source varchar, revision int NOT NULL DEFAULT 1,
    deleted_at datetime, created_at datetime NOT NULL DEFAULT (datetime('now')), updated_at datetime NOT NULL DEFAULT (datetime('now')))`,
  'CREATE UNIQUE INDEX expense_import_identity ON expense_transaction(import_key) WHERE import_key IS NOT NULL',
  `CREATE TABLE expense_budget (id varchar PRIMARY KEY NOT NULL, category varchar NOT NULL, amount real NOT NULL CHECK(amount > 0), currency varchar,
    period varchar NOT NULL CHECK(period IN ('monthly','yearly')), start_date varchar NOT NULL, end_date varchar, revision int NOT NULL DEFAULT 1,
    deleted_at datetime, created_at datetime NOT NULL DEFAULT (datetime('now')), updated_at datetime NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE expense_receipt (id varchar PRIMARY KEY NOT NULL, input_hash varchar NOT NULL, uri varchar NOT NULL, revision int NOT NULL,
    output_id varchar, name varchar, affected int, imported int, skipped int)`,
  ...EXPENSE_EVENT_SCHEMA_SQL,
] as const
