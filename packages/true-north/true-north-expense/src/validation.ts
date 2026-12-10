/** Typed input failures preserve the ledger's no-write decisions. */
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { ExpenseRejectionCode, TransactionType } from './types.ts'
import { categoryTypes } from './categories.ts'

/** Invalid editable ledger values; database transactions roll back before this reaches a caller. */
export class ExpenseInputError extends HarnessError {
  constructor(readonly reason: ExpenseRejectionCode) {
    super(`Invalid expense input: ${reason}`, 'EXPENSE_INVALID_INPUT')
  }
}

/**
 * Validate known category types while preserving user-defined categories.
 * @param category - Reviewed category identifier or custom name.
 * @param type - Income or expense classification of its owning record.
 * @returns trimmed category; mismatches reject before any record commits.
 */
export function validateCategory(category: string, type: TransactionType): string {
  const value = category.trim()
  if (!value) throw new ExpenseInputError('categoryRequired')
  if (Object.hasOwn(categoryTypes, value) && categoryTypes[value] !== type)
    throw new ExpenseInputError('categoryMismatch')
  return value
}

/**
 * Validate an exact mainland-China calendar date.
 * @param value - YYYY-MM-DD date without an implicit host timezone.
 * @returns the unchanged date when it exists in the Gregorian calendar.
 */
export function calendarDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ExpenseInputError('invalidDate')
  const time = new Date(`${value}T00:00:00+08:00`).getTime()
  if (!Number.isFinite(time) || new Date(time + 8 * 3600000).toISOString().slice(0, 10) !== value)
    throw new ExpenseInputError('invalidDate')
  return value
}
