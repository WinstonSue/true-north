/** Mainland-China calendar windows for personal bill statements and budgets. */
import dayjs from 'dayjs'
import { currencyDigits } from './money.ts'
import { calendarDate, ExpenseInputError } from './validation.ts'
import type { BudgetInput } from './types.ts'

/**
 * Convert an instant to its mainland-China calendar date.
 * @param value - Date or timestamp; an exact date retains its calendar meaning.
 * @returns YYYY-MM-DD, or an empty string for an invalid instant.
 */
export function shanghaiDateKey(value: Date | string): string {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const time = new Date(value).getTime()
  return Number.isFinite(time) ? new Date(time + 8 * 3600000).toISOString().slice(0, 10) : ''
}

/**
 * Choose the latest statement month using the original month-end rule.
 * @param now - Current instant.
 * @returns current month on its last day, otherwise the previous month.
 */
export function statementMonthOf(now = new Date()): string {
  const date = dayjs(shanghaiDateKey(now))
  return date.format('YYYY-MM-DD') >= date.endOf('month').format('YYYY-MM-DD')
    ? date.format('YYYY-MM')
    : date.subtract(1, 'month').format('YYYY-MM')
}

/**
 * Validate inclusive budget dates and an explicit supported period.
 * @param input - Category-budget values.
 */
export function validateBudgetDates(input: Pick<BudgetInput, 'period' | 'startDate' | 'endDate'>): void {
  calendarDate(input.startDate)
  if (input.endDate) calendarDate(input.endDate)
  if (!['monthly', 'yearly'].includes(input.period) || (input.endDate && input.endDate < input.startDate))
    throw new ExpenseInputError('invalidBudgetDates')
}

/**
 * Sum expenses matching a budget's category, currency and inclusive date window.
 * @param budget - Validated budget window.
 * @param rows - Committed transactions.
 * @returns spending in the budget's own currency.
 */
export function budgetSpent(
  budget: {
    category: string
    currency: string | null
    startDate: string
    endDate: string | null
    period: 'monthly' | 'yearly'
  },
  rows: readonly {
    category: string
    currency: string | null
    type: 'income' | 'expense'
    amount: number
    refundOf?: string | null
    transactionDateTime: Date | string
  }[],
): number {
  const start = dayjs(budget.startDate)
  const end = budget.endDate
    ? dayjs(budget.endDate).add(1, 'day')
    : start.add(1, budget.period === 'monthly' ? 'month' : 'year')
  const startTime = new Date(`${budget.startDate}T00:00:00+08:00`).getTime()
  const endTime = new Date(`${end.format('YYYY-MM-DD')}T00:00:00+08:00`).getTime()
  const factor = 10 ** currencyDigits(budget.currency)
  let minor = 0n
  for (const row of rows) {
    const time = new Date(row.transactionDateTime).getTime()
    if (
      row.type === 'expense' &&
      row.category === budget.category &&
      row.currency === budget.currency &&
      time >= startTime &&
      time < endTime
    )
      minor += BigInt(Math.round(row.amount * factor)) * (row.refundOf ? -1n : 1n)
  }
  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) throw new ExpenseInputError('invalidAmount')
  return Number(minor) / factor
}
