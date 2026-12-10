/** Personal ledger, currency-separated budgets and reviewed bill imports. */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Identity of a personal income or expense entry. */
export type TransactionId = Branded<'TrueNorthExpenseTransactionId'>
/** Identity of a category budget. */
export type BudgetId = Branded<'TrueNorthExpenseBudgetId'>
/** Stable identity retained across retries of exactly one confirmed command. */
export type ExpenseCommandId = Branded<'TrueNorthExpenseCommandId'>
/** Identity of a server-owned bill preview. */
export type BillPreviewId = Branded<'TrueNorthExpenseBillPreviewId'>
/** Row identity within one uploaded bill. */
export type BillRowId = Branded<'TrueNorthExpenseBillRowId'>
/** Money received or spent. */
export type TransactionType = 'income' | 'expense'
/** Supported category-budget periods. */
export type BudgetPeriod = 'monthly' | 'yearly'

/** Versioned business record. */
export interface ExpenseRecord {
  createdAt: string
  updatedAt: string
  revision: number
}
/** Stored transaction, with unconfirmed currency represented explicitly. */
export interface ExpenseTransaction extends ExpenseRecord {
  id: TransactionId
  type: TransactionType
  amount: number
  currency: string | null
  description: string
  category: string
  tags: string[]
  transactionDateTime: string
  source: BillSource | null
}
/** Editable transaction values; omitted date resolves once during command execution. */
export interface TransactionInput {
  type: TransactionType
  amount: number
  currency?: string | null
  description: string
  category: string
  tags?: string[]
  transactionDateTime?: string
}
/** Budget values use mainland-China calendar dates and never convert currencies. */
export interface BudgetInput {
  category: string
  amount: number
  currency?: string | null
  period: BudgetPeriod
  startDate: string
  endDate?: string | null
}
/** Budget spending includes only matching category, currency and inclusive calendar window. */
export interface ExpenseBudget extends ExpenseRecord {
  id: BudgetId
  category: string
  amount: number
  currency: string | null
  period: BudgetPeriod
  startDate: string
  endDate: string | null
  spent: number
}
/** Totals in one currency; null retains amounts awaiting currency confirmation. */
export interface CurrencyTotal {
  currency: string | null
  income: number
  expense: number
  net: number
}
/** Ledger filters use mainland-China calendar days; explicit dates take precedence over a relative period. */
export interface ExpenseFilters {
  currency?: string | null
  type?: TransactionType
  categories?: string[]
  tags?: string[]
  from?: string
  to?: string
  period?: 'all' | 'daily' | 'weekly' | 'monthly' | 'yearly'
  query?: string
}
/** Consistent committed ledger and the limits required by the import form. */
export interface ExpenseSnapshot {
  transactions: ExpenseTransaction[]
  budgets: ExpenseBudget[]
  totals: CurrencyTotal[]
  statementMonth: string
  limits: { maxImportFileBytes: number; maxImportRows: number; maxCurrencyAssignmentRecords: number }
  options: { currencies: (string | null)[]; categories: { id: string; type: TransactionType }[]; tags: string[] }
}

/** Personal statement providers supported by the original bill parser. */
export type BillSource = 'alipay' | 'wechat'
/** Uploaded statement; parsing never writes transactions. */
export interface BillImportInput {
  source: BillSource
  fileName: string
  bytes: Uint8Array
}
/** Unary SDK upload follows the canonical base64 file-request format. */
export interface BillPreviewRequest {
  source: BillSource
  fileName: string
  data: string
}
/** Readiness of a parsed row. */
export type BillRowState = 'ready' | 'duplicate' | 'review' | 'invalid'
/** Machine-readable reason for a row requiring attention. */
export type BillRowReason = '' | 'invalidValue' | 'missingId' | 'unsuccessful' | 'special' | 'duplicate'
/** Server-owned parsed row, exposed as a detached preview value. */
export interface BillRow {
  rowId: BillRowId
  externalId: string
  importKey: string
  state: BillRowState
  reason: BillRowReason
  transaction: TransactionInput
  counterparty: string
  originalType: string
  status: string
}
/** Ephemeral preview with a declared expiry; committed identities remain durable separately. */
export interface BillPreview {
  previewId: BillPreviewId
  expiresAt: string
  rows: BillRow[]
}
/** Selection and explicitly reviewed classifications; amounts and dates remain server-owned. */
export interface BillSelection {
  previewId: BillPreviewId
  selectedRowIds: BillRowId[]
  overrides?: Record<string, { type?: TransactionType; category?: string }>
}
/** Exact record versions reviewed for a bulk currency assignment. */
export type CurrencyAssignment =
  | { kind: 'transaction'; records: { id: TransactionId; expectedRevision: number }[]; currency: string }
  | { kind: 'budget'; records: { id: BudgetId; expectedRevision: number }[]; currency: string }

/** Mutations shared by native forms, AI confirmation and the business Workflow. */
export type ExpenseCommand =
  | { kind: 'createTransaction'; input: TransactionInput }
  | { kind: 'updateTransaction'; id: TransactionId; expectedRevision: number; input: Partial<TransactionInput> }
  | { kind: 'deleteTransaction'; id: TransactionId; expectedRevision: number }
  | { kind: 'createBudget'; input: BudgetInput }
  | { kind: 'updateBudget'; id: BudgetId; expectedRevision: number; input: Partial<BudgetInput> }
  | { kind: 'deleteBudget'; id: BudgetId; expectedRevision: number }
  | { kind: 'assignCurrency'; input: CurrencyAssignment }
  | { kind: 'importBill'; input: BillSelection }

/** Rejections guarantee that the business transaction and retry receipt did not commit. */
export type ExpenseRejectionCode =
  | 'invalidAmount'
  | 'invalidCurrency'
  | 'invalidType'
  | 'categoryRequired'
  | 'invalidDate'
  | 'invalidBudgetDates'
  | 'invalidSelection'
  | 'previewExpired'
  | 'reviewRequired'
  | 'invalidImportRow'
  | 'categoryMismatch'
  | 'idempotencyCollision'
/** No-write business decisions. */
export type ExpenseFailure =
  | { status: 'rejected'; code: ExpenseRejectionCode }
  | { status: 'notFound'; collection: 'transactions' | 'budgets'; id: TransactionId | BudgetId }
  | { status: 'conflict'; expectedRevision: number; actualRevision: number }
/** JSON outputs available to downstream Workflow nodes. */
export interface ExpenseOutput {
  id?: TransactionId | BudgetId
  name?: string
  affected?: number
  imported?: number
  skipped?: number
}
/** Business mutation and durable retry identity commit atomically. */
export interface ExpenseReceipt {
  status: 'applied' | 'noop'
  resource: { uri: string; revision: number }
  output: ExpenseOutput
}
/** A committed receipt or an explicit no-write decision. */
export type ExpenseCommandResult = ExpenseReceipt | ExpenseFailure
/** Bounded current transactions for business resource pickers. */
export interface ExpenseTransactionPage {
  items: ExpenseTransaction[]
  nextOffset: number | null
}

/** Stable transaction event identity retained until its consumer acknowledges it. */
export type ExpenseEventId = Branded<'TrueNorthExpenseEventId'>
/** Immutable transaction fact committed with the ledger mutation and command receipt. */
export interface ExpenseDomainEvent {
  id: ExpenseEventId
  commandId: ExpenseCommandId
  kind: 'transactionBooked' | 'transactionUpdated' | 'transactionDeleted'
  transactionId: TransactionId
  revision: number
  title: string
  occurredAt: string
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Invalid product database configuration. */
    'expense/configuration': Record<string, never>
    /** Unsupported fresh-ledger schema generation. */
    'expense/schema-version': Record<string, never>
    /** The ledger is stopping. */
    'expense/closed': Record<string, never>
    /** Missing stable command identity. */
    'expense/invalid-request': Record<string, never>
    /** Ledger failure; retry retains the exact command identity. */
    'expense/storage': Record<string, never>
    /** Invalid or unsupported bill, with a receiving-UI-owned reason label. */
    'expense/import': { reason: 'source' | 'size' | 'format' | 'header' | 'empty' | 'rows' | 'content' }
    /** Invalid ledger filter dates or currency. */
    'expense/filter': Record<string, never>
  }
}
