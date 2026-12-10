/** Presentation-only ledger formatting; monetary aggregation remains in the Host service. */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { en, type ExpenseLocaleKey } from './locales.ts'

/**
 * Resolve default category copy while preserving user-owned category names.
 * @param id - Stored category identifier.
 * @param t - Ledger translator.
 * @returns localized default label or the custom category name.
 */
export function categoryLabel(id: string, t: PropsLocale<'trueNorthExpense'>['t']): string {
  const key = `category.${id}`
  return Object.hasOwn(en, key) ? t(key as ExpenseLocaleKey) : id
}

/**
 * Format one amount without conversion; an unknown currency remains a plain two-digit amount.
 * @param amount - Committed amount.
 * @param currency - Explicit currency or null.
 * @param locale - Active application locale.
 * @returns locale-aware money text without inferring a currency.
 */
export function money(amount: number, currency: string | null, locale: string): string {
  return currency ? new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'code' }).format(amount) : amount.toFixed(2)
}

/**
 * Fill a native datetime-local field from an existing instant.
 * @param instant - Stored ISO instant, or current time for a new entry.
 * @returns local calendar time without discarding the user's timezone offset.
 */
export function localDateTime(instant = new Date().toISOString()): string {
  const date = new Date(instant)
  if (!Number.isFinite(date.getTime())) return ''
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
