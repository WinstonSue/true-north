/** Currency-separated totals and the original currency precision rules. */
import { ExpenseInputError } from './validation.ts'
import { shanghaiDateKey } from './calendar.ts'
import type { CurrencyTotal, ExpenseSnapshot, ExpenseTransaction } from './types.ts'

/**
 * Normalize an explicitly chosen three-letter currency; absence remains unknown.
 * @param value - Optional user-supplied currency code.
 * @returns uppercase code or null without guessing a currency.
 */
export function normalizeCurrency(value?: string | null): string | null {
  if (value == null || value === '') return null
  const currency = value.trim().toUpperCase()
  if (!/^[A-Z]{3}$/.test(currency)) throw new ExpenseInputError('invalidCurrency')
  return currency
}

/**
 * Resolve the runtime's ISO currency precision, with two digits for unconfirmed amounts.
 * @param currency - Normalized currency code or absence.
 * @returns fractional decimal digits used for amount validation and totals.
 */
export function currencyDigits(currency?: string | null): number {
  return currency
    ? (new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2)
    : 2
}

/**
 * Validate positive, finite and exactly representable minor-unit amounts.
 * @param amount - Entered amount.
 * @param currency - Currency whose precision applies.
 * @returns normalized amount without additional fractional digits.
 */
export function validateAmount(amount: number, currency?: string | null): number {
  const factor = 10 ** currencyDigits(currency)
  const minor = Math.round(amount * factor)
  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    !Number.isSafeInteger(minor) ||
    Math.abs(amount * factor - minor) > 0.00001
  )
    throw new ExpenseInputError('invalidAmount')
  return minor / factor
}

/**
 * Aggregate money by currency without floating-point addition or exchange conversion.
 * @param rows - Committed, amount-validated transactions.
 * @returns distinct income, expense and net totals for each currency.
 */
export function currencyTotals(
  rows: readonly { currency: string | null; type: 'income' | 'expense'; amount: number; refundOf?: string | null }[],
): CurrencyTotal[] {
  const groups = new Map<string, { income: bigint; expense: bigint; factor: number }>()
  for (const row of rows) {
    const code = row.currency ?? ''
    const group = groups.get(code) ?? { income: 0n, expense: 0n, factor: 10 ** currencyDigits(code) }
    group[row.type] += BigInt(Math.round(row.amount * group.factor)) * (row.refundOf ? -1n : 1n)
    groups.set(code, group)
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([code, group]) => {
      if (group.income > BigInt(Number.MAX_SAFE_INTEGER) || group.expense > BigInt(Number.MAX_SAFE_INTEGER))
        throw new ExpenseInputError('invalidAmount')
      return {
        currency: code || null,
        income: Number(group.income) / group.factor,
        expense: Number(group.expense) / group.factor,
        net: Number(group.income - group.expense) / group.factor,
      }
    })
}

/**
 * Group the active selection by month and expense category, preserving currency precision.
 * @param rows - Transactions matching the active ledger filters.
 * @returns Chronological totals and expense distribution.
 */
export function spendingBreakdown(rows: ExpenseTransaction[]): NonNullable<ExpenseSnapshot['breakdown']> {
  const months = new Map<string, ExpenseTransaction[]>()
  const categories = new Map<string, ExpenseTransaction[]>()
  function add(group: Map<string, ExpenseTransaction[]>, key: string, row: ExpenseTransaction): void {
    const values = group.get(key)
    if (values) values.push(row)
    else group.set(key, [row])
  }
  for (const row of rows) {
    add(months, shanghaiDateKey(row.transactionDateTime).slice(0, 7), row)
    if (row.type === 'expense') add(categories, row.category, row)
  }
  return {
    months: [...months.keys()]
      .sort()
      .reverse()
      .flatMap(month => currencyTotals(months.get(month) ?? []).map(total => ({ month, total }))),
    categories: [...categories].flatMap(([category, entries]) =>
      currencyTotals(entries).map(total => ({ category, total })),
    ),
  }
}
