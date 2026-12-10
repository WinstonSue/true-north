# Personal ledger

English | [中文](true-north-expense.zh.md)

Transaction, budget, import and receipt types. The [package reference](../../packages/true-north/true-north-expense/README.md) owns currency rules and transactional command semantics.

Declarations retain their original JSDoc; [`verify-type-equiv`](../development.md#documenting-types-verbatim-ts-type-equiv) checks them against source.

- [Types](#types)
- [Cordis API](#cordis-surface)

<a id="types"></a>
## Types

### `TransactionId`

```ts type-equiv
/** Identity of a personal income or expense entry. */
type TransactionId = Branded<'TrueNorthExpenseTransactionId'>
```

### `BudgetId`

```ts type-equiv
/** Identity of a category budget. */
type BudgetId = Branded<'TrueNorthExpenseBudgetId'>
```

### `ExpenseCommandId`

```ts type-equiv
/** Stable identity retained across retries of exactly one confirmed command. */
type ExpenseCommandId = Branded<'TrueNorthExpenseCommandId'>
```

### `BillPreviewId`

```ts type-equiv
/** Identity of a server-owned bill preview. */
type BillPreviewId = Branded<'TrueNorthExpenseBillPreviewId'>
```

### `BillRowId`

```ts type-equiv
/** Row identity within one uploaded bill. */
type BillRowId = Branded<'TrueNorthExpenseBillRowId'>
```

### `TransactionType`

```ts type-equiv
/** Money received or spent. */
type TransactionType = 'income' | 'expense'
```

### `BudgetPeriod`

```ts type-equiv
/** Supported category-budget periods. */
type BudgetPeriod = 'monthly' | 'yearly'
```

### `ExpenseRecord`

```ts type-equiv
/** Versioned business record. */
interface ExpenseRecord {
  createdAt: string
  updatedAt: string
  revision: number
}
```

### `ExpenseTransaction`

```ts type-equiv
/** Stored transaction, with unconfirmed currency represented explicitly. */
interface ExpenseTransaction extends ExpenseRecord {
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
```

### `TransactionInput`

```ts type-equiv
/** Editable transaction values; omitted date resolves once during command execution. */
interface TransactionInput {
  type: TransactionType
  amount: number
  currency?: string | null
  description: string
  category: string
  tags?: string[]
  transactionDateTime?: string
}
```

### `BudgetInput`

```ts type-equiv
/** Budget values use mainland-China calendar dates and never convert currencies. */
interface BudgetInput {
  category: string
  amount: number
  currency?: string | null
  period: BudgetPeriod
  startDate: string
  endDate?: string | null
}
```

### `ExpenseBudget`

```ts type-equiv
/** Budget spending includes only matching category, currency and inclusive calendar window. */
interface ExpenseBudget extends ExpenseRecord {
  id: BudgetId
  category: string
  amount: number
  currency: string | null
  period: BudgetPeriod
  startDate: string
  endDate: string | null
  spent: number
}
```

### `CurrencyTotal`

```ts type-equiv
/** Totals in one currency; null retains amounts awaiting currency confirmation. */
interface CurrencyTotal {
  currency: string | null
  income: number
  expense: number
  net: number
}
```

### `ExpenseFilters`

```ts type-equiv
/** Ledger filters use mainland-China calendar days; explicit dates take precedence over a relative period. */
interface ExpenseFilters {
  currency?: string | null
  type?: TransactionType
  categories?: string[]
  tags?: string[]
  from?: string
  to?: string
  period?: 'all' | 'daily' | 'weekly' | 'monthly' | 'yearly'
  query?: string
}
```

### `ExpenseSnapshot`

```ts type-equiv
/** Consistent committed ledger and the limits required by the import form. */
interface ExpenseSnapshot {
  transactions: ExpenseTransaction[]
  budgets: ExpenseBudget[]
  totals: CurrencyTotal[]
  statementMonth: string
  limits: { maxImportFileBytes: number; maxImportRows: number; maxCurrencyAssignmentRecords: number }
  options: { currencies: (string | null)[]; categories: { id: string; type: TransactionType }[]; tags: string[] }
}
```

### `BillSource`

```ts type-equiv
/** Personal statement providers supported by the original bill parser. */
type BillSource = 'alipay' | 'wechat'
```

### `BillImportInput`

```ts type-equiv
/** Uploaded statement; parsing never writes transactions. */
interface BillImportInput {
  source: BillSource
  fileName: string
  bytes: Uint8Array
}
```

### `BillPreviewRequest`

```ts type-equiv
/** Unary SDK upload follows the canonical base64 file-request format. */
interface BillPreviewRequest {
  source: BillSource
  fileName: string
  data: string
}
```

### `BillRowState`

```ts type-equiv
/** Readiness of a parsed row. */
type BillRowState = 'ready' | 'duplicate' | 'review' | 'invalid'
```

### `BillRowReason`

```ts type-equiv
/** Machine-readable reason for a row requiring attention. */
type BillRowReason = '' | 'invalidValue' | 'missingId' | 'unsuccessful' | 'special' | 'duplicate'
```

### `BillRow`

```ts type-equiv
/** Server-owned parsed row, exposed as a detached preview value. */
interface BillRow {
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
```

### `BillPreview`

```ts type-equiv
/** Ephemeral preview with a declared expiry; committed identities remain durable separately. */
interface BillPreview {
  previewId: BillPreviewId
  expiresAt: string
  rows: BillRow[]
}
```

### `BillSelection`

```ts type-equiv
/** Selection and explicitly reviewed classifications; amounts and dates remain server-owned. */
interface BillSelection {
  previewId: BillPreviewId
  selectedRowIds: BillRowId[]
  overrides?: Record<string, { type?: TransactionType; category?: string }>
}
```

### `CurrencyAssignment`

```ts type-equiv
/** Exact record versions reviewed for a bulk currency assignment. */
type CurrencyAssignment =
  | { kind: 'transaction'; records: { id: TransactionId; expectedRevision: number }[]; currency: string }
  | { kind: 'budget'; records: { id: BudgetId; expectedRevision: number }[]; currency: string }
```

### `ExpenseCommand`

```ts type-equiv
/** Mutations shared by native forms, AI confirmation and the business Workflow. */
type ExpenseCommand =
  | { kind: 'createTransaction'; input: TransactionInput }
  | { kind: 'updateTransaction'; id: TransactionId; expectedRevision: number; input: Partial<TransactionInput> }
  | { kind: 'deleteTransaction'; id: TransactionId; expectedRevision: number }
  | { kind: 'createBudget'; input: BudgetInput }
  | { kind: 'updateBudget'; id: BudgetId; expectedRevision: number; input: Partial<BudgetInput> }
  | { kind: 'deleteBudget'; id: BudgetId; expectedRevision: number }
  | { kind: 'assignCurrency'; input: CurrencyAssignment }
  | { kind: 'importBill'; input: BillSelection }
```

### `ExpenseRejectionCode`

```ts type-equiv
/** Rejections guarantee that the business transaction and retry receipt did not commit. */
type ExpenseRejectionCode =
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
```

### `ExpenseFailure`

```ts type-equiv
/** No-write business decisions. */
type ExpenseFailure =
  | { status: 'rejected'; code: ExpenseRejectionCode }
  | { status: 'notFound'; collection: 'transactions' | 'budgets'; id: TransactionId | BudgetId }
  | { status: 'conflict'; expectedRevision: number; actualRevision: number }
```

### `ExpenseOutput`

```ts type-equiv
/** JSON outputs available to downstream Workflow nodes. */
interface ExpenseOutput {
  id?: TransactionId | BudgetId
  name?: string
  affected?: number
  imported?: number
  skipped?: number
}
```

### `ExpenseReceipt`

```ts type-equiv
/** Business mutation and durable retry identity commit atomically. */
interface ExpenseReceipt {
  status: 'applied' | 'noop'
  resource: { uri: string; revision: number }
  output: ExpenseOutput
}
```

### `ExpenseCommandResult`

```ts type-equiv
/** A committed receipt or an explicit no-write decision. */
type ExpenseCommandResult = ExpenseReceipt | ExpenseFailure
```

### `ExpenseTransactionPage`

```ts type-equiv
/** Bounded current transactions for business resource pickers. */
interface ExpenseTransactionPage {
  items: ExpenseTransaction[]
  nextOffset: number | null
}
```

### `ExpenseEventId`

```ts type-equiv
/** Stable transaction event identity retained until its consumer acknowledges it. */
type ExpenseEventId = Branded<'TrueNorthExpenseEventId'>
```

### `ExpenseDomainEvent`

```ts type-equiv
/** Immutable transaction fact committed with the ledger mutation and command receipt. */
interface ExpenseDomainEvent {
  id: ExpenseEventId
  commandId: ExpenseCommandId
  kind: 'transactionBooked' | 'transactionUpdated' | 'transactionDeleted'
  transactionId: TransactionId
  revision: number
  title: string
  occurredAt: string
}
```

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxtruenorthexpense--truenorthexpense"></a>

### `ctx.trueNorthExpense` — `TrueNorthExpense`

Keep personal money writes and durable retry receipts inside one SQLite transaction.

```ts cordis-catalog
/**
 * Observe committed ledger changes without reading or mirroring business records.
 * @param listener - Coalescing wake-up callback; it must not throw or perform synchronous business work.
 * @returns a disposer; the consumer removes observation before releasing its delivery worker.
 */
observeChanges(listener: () => void): () => void

/**
 * Read a bounded, ordered batch of transaction facts awaiting delivery.
 * @param limit - Positive maximum batch size from the delivery consumer's validated configuration.
 * @returns detached facts; invalid stored rows stop delivery with a storage failure.
 */
pendingEvents(limit: number): Promise<ExpenseDomainEvent[]>

/**
 * Remove a fact only after its durable consumer accepted the same identity.
 * @param id - Successfully delivered event identity.
 * @returns whether an outstanding fact was removed; repeated acknowledgements have no effect.
 */
acknowledgeEvent(id: ExpenseEventId): Promise<boolean>

/**
 * Read committed transactions and currency-separated budget spending.
 * @param filter - Optional ledger filters; budget spending still uses the complete matching budget window.
 * @returns one consistent ledger view, excluding soft-deleted entries.
 */
@Remote async snapshot(filter: ExpenseFilters): Promise<ExpenseSnapshot>

/**
 * Observe the initial ledger followed by committed changes.
 * @param filter - Ledger filters retained for this observation.
 * @param signal - Caller-owned observation lifetime.
 * @returns committed snapshots until cancellation or plugin unload.
 */
@Remote({ mode: 'stream' }) async *watch(filter: ExpenseFilters, signal: AbortSignal): AsyncIterable<ExpenseSnapshot>

/**
 * Parse a statement without writing money records.
 * @param input - Explicit source, filename and canonical base64 file data.
 * @returns detached rows, duplicate decisions and expiry for explicit user review.
 */
@Remote async previewBill(input: BillPreviewRequest): Promise<BillPreview>

/**
 * Apply an explicitly confirmed ledger change atomically with its retry receipt.
 * @param command - Exact reviewed transaction, budget, currency or import selection.
 * @param commandId - Stable nonempty identity reused for retries of the same input.
 * @returns committed receipt, idempotent replay or no-write business decision.
 */
@Remote async execute(command: ExpenseCommand, commandId: ExpenseCommandId): Promise<ExpenseCommandResult>

/**
 * Search current transactions without loading the complete ledger.
 * @param text - Literal description, category, currency or identity text; empty text reads the first page.
 * @param offset - Nonnegative offset owned by the resource consumer.
 * @param limit - Positive page bound supplied by validated consumer configuration.
 * @returns a bounded page in stable date/identity order, excluding deleted records.
 */
searchTransactions(text: string, offset: number, limit: number): Promise<ExpenseTransactionPage>

/**
 * Resolve one current transaction without scanning other records.
 * @param id - Selected business transaction identity.
 * @returns detached current fields, or null after deletion.
 */
transaction(id: TransactionId): Promise<ExpenseTransaction | null>
```

Source: [`packages/true-north/true-north-expense/src/index.ts`](../../packages/true-north/true-north-expense/src/index.ts)
<!-- END GENERATED cordis-surface -->
