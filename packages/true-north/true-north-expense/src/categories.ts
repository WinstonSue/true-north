/** Stable category identifiers retained from the personal ledger. */
import type { TransactionType } from './types.ts'

/** Income/expense categories used when reviewing imported statements. */
export const categoryTypes: Readonly<Record<string, TransactionType>> = {
  other_income: 'income',
  other_expense: 'expense',
  salary: 'income',
  investment: 'income',
  freelance: 'income',
  bonus: 'income',
  fees: 'expense',
  rent: 'expense',
  utilities: 'expense',
  groceries: 'expense',
  transportation: 'expense',
  entertainment: 'expense',
  healthcare: 'expense',
  shopping: 'expense',
  dining: 'expense',
  education: 'expense',
  travel: 'expense',
}
