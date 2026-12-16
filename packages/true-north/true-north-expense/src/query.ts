/** One ledger filter implementation shared by native pages and model reads. */
import dayjs from 'dayjs'
import { calendarDate, ExpenseInputError } from './validation.ts'
import { normalizeCurrency } from './money.ts'
import { shanghaiDateKey } from './calendar.ts'
import type { ExpenseFilters, ExpenseTransaction } from './types.ts'

/**
 * Select committed transactions without combining or converting currencies.
 * @param rows - Committed ledger entries.
 * @param filter - User filter values.
 * @param now - Current instant used for relative calendar periods.
 * @returns matching records in their original stable order.
 */
export function filterTransactions(
  rows: ExpenseTransaction[],
  filter: ExpenseFilters,
  now = new Date(),
): ExpenseTransaction[] {
  const currency = filter.currency === undefined ? undefined : normalizeCurrency(filter.currency)
  const from = filter.from ? calendarDate(filter.from) : undefined
  const to = filter.to ? calendarDate(filter.to) : undefined
  if (from && to && from > to) throw new ExpenseInputError('invalidDate')
  const unit =
    filter.period === 'daily'
      ? 'day'
      : filter.period === 'weekly'
        ? 'week'
        : filter.period === 'monthly'
          ? 'month'
          : 'year'
  const current = dayjs(shanghaiDateKey(now))
  const start =
    from ?? (!to && filter.period && filter.period !== 'all' ? current.startOf(unit).format('YYYY-MM-DD') : undefined)
  const end =
    to ?? (!from && filter.period && filter.period !== 'all' ? current.endOf(unit).format('YYYY-MM-DD') : undefined)
  const query = filter.query?.trim().toLowerCase() ?? ''
  return rows.filter((row) => {
    const date = shanghaiDateKey(row.transactionDateTime)
    return (
      (filter.accountId === undefined || filter.accountId === (row.accountId ?? null)) &&
      (currency === undefined || currency === row.currency) &&
      (!filter.type || row.type === filter.type) &&
      (!start || date >= start) &&
      (!end || date <= end) &&
      (!filter.categories?.length || filter.categories.includes(row.category)) &&
      (!filter.tags?.length || filter.tags.some(tag => row.tags.includes(tag))) &&
      (!query || [row.description, row.category, ...row.tags].some(text => text.toLowerCase().includes(query)))
    )
  })
}
