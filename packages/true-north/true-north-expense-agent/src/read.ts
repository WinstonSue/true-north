/** Concise committed ledger records for native model queries. */
import { assertNever, type JsonValue } from '@deepseek-ai/dsh-util-values'
import type { ExpenseSnapshot } from '@deepseek-ai/dsh-true-north-expense/types'

/** Read-only ledger collections discoverable by the expense tool. */
export type Collection = 'transactions' | 'budgets' | 'totals' | 'categories'

/**
 * Select JSON ledger facts without attaching mutation capabilities.
 * @param snapshot - Consistent filtered snapshot owned by the ledger.
 * @param collection - Requested financial records or category options.
 * @returns stable records for complete-result byte pagination.
 */
export function expenseRecords(snapshot: ExpenseSnapshot, collection: Collection): { id: string; value: JsonValue }[] {
  switch (collection) {
    case 'transactions': return snapshot.transactions.map(row => ({ id: row.id, value: {
      id: row.id, revision: row.revision, type: row.type, ...(row.refundOf?{ refund:true }:{}), amount: row.amount, currency: row.currency,
      description: row.description, category: row.category, tags: row.tags, occurredAt: row.transactionDateTime,
    } }))
    case 'budgets': return snapshot.budgets.map(row => ({ id: row.id, value: {
      id: row.id, revision: row.revision, category: row.category, amount: row.amount, currency: row.currency,
      period: row.period, startDate: row.startDate, endDate: row.endDate, spent: row.spent,
    } }))
    case 'totals': return snapshot.totals.map(row => ({ id: row.currency ?? 'unconfirmed', value: { ...row } }))
    case 'categories': return snapshot.options.categories.map(row => ({ id: row.id, value: { ...row } }))
    default: return assertNever(collection)
  }
}
