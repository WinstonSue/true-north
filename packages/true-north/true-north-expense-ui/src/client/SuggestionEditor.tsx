/** Ledger-owned fields inside native business confirmation. */
import { useId } from 'react'
import { DesignDateTimePicker, DesignSelect, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-true-north-business-ui/client'
import type { BusinessFields } from '@deepseek-ai/dsh-true-north-business/types'
import { CurrencyField } from './Fields.tsx'
import { categoryLabel, localDateTime } from './format.ts'
import { en, type ExpenseLocaleKey } from './locales.ts'
import type {} from './resource.ts'
import css from './ExpensePage.module.css'

type Props = PropsRuntime<'business.suggestion.editor'> & PropsLocale<'trueNorthExpense'>
function text(input: BusinessFields, key: string): string {
  const value = input[key]
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

/**
 * Review an income or expense with explicit currency selection.
 * @param props - Native proposal, editable JSON fields and resource hook.
 * @returns fields with domain-specific no-write rejection guidance.
 */
export function TransactionSuggestionEditor({ proposal, input, disabled, onChange, t, useResource }: Props) {
  const categoriesId = useId()
  const snapshot = useResource<'true-north-expense'>('dsh-resource://true-north-expense/snapshot').value
  const change = (key: string, value: string | number | null): void => {
    onChange({ ...input, [key]: value })
  }
  const failure =
    proposal.phase === 'draft' && proposal.failure?.status === 'rejected' ? proposal.failure.code : undefined
  const failureKey =
    failure === 'currencyRequired'
      ? 'chooseCurrency'
      : failure && failure in en
        ? (failure as ExpenseLocaleKey)
        : undefined
  return (
    <div className={css.form}>
      {failureKey && (
        <p className={css.notice} role="alert">
          {t(failureKey)}
        </p>
      )}
      <fieldset disabled={disabled}>
        {!!snapshot?.assets?.funds.length && (
          <label>
            {t('fund')}
            <DesignSelect
              disabled={disabled}
              value={text(input, 'accountId')}
              options={[
                { value: '', label: t('unassigned') },
                ...snapshot.assets.funds
                  .filter(f => !f.archived && (!text(input, 'currency') || text(input, 'currency') === f.currency))
                  .map(f => ({ value: f.id, label: f.name + ' · ' + f.currency })),
              ]}
              onChange={(id) => {
                const fund = snapshot.assets?.funds.find(f => f.id === id)
                const next = { ...input }
                if (fund) {
                  next.accountId = fund.id
                  next.currency = fund.currency
                } else delete next.accountId
                onChange(next)
              }}
            />
          </label>
        )}
        <label>
          {t('descriptionLabel')}
          <Input
            value={text(input, 'title')}
            onChange={(event) => {
              change('title', event.target.value)
            }}
          />
        </label>
        <div className={css.pair}>
          <label>
            {t('type')}
            <DesignSelect
              aria-label={t('type')}
              disabled={disabled}
              value={text(input, 'transactionType')}
              options={[
                { value: 'expense', label: t('expense') },
                { value: 'income', label: t('income') },
              ]}
              onChange={(next) => {
                const transactionType = next === 'income' ? 'income' : 'expense'
                onChange({
                  ...input,
                  transactionType,
                  category: transactionType === 'income' ? 'other_income' : 'other_expense',
                })
              }}
            />
          </label>
          <label>
            {t('amount')}
            <Input
              type="number"
              min={0}
              step="any"
              value={text(input, 'amount')}
              onChange={(event) => {
                const { amount: _previous, ...rest } = input
                onChange(event.target.value ? { ...rest, amount: Number(event.target.value) } : rest)
              }}
            />
          </label>
        </div>
        <CurrencyField
          common={snapshot?.rules?.common}
          known={snapshot?.options.currencies ?? []}
          disabled={disabled || !!input.accountId}
          value={text(input, 'currency')}
          onChange={(value) => {
            change('currency', value || null)
          }}
          t={t}
        />
        <label>
          {t('category')}
          <Input
            value={text(input, 'category')}
            list={categoriesId}
            aria-describedby={`${categoriesId}-help`}
            onChange={(event) => {
              change('category', event.target.value)
            }}
          />
          <datalist id={categoriesId}>
            {snapshot?.options.categories
              .filter(row => row.type === input.transactionType)
              .map(row => (
                <option key={row.id} value={row.id}>
                  {categoryLabel(row.id, t)}
                </option>
              ))}
          </datalist>
        </label>
        <span id={`${categoriesId}-help`} className={css.help}>
          {t('customCategoryHelp')}
        </span>
        <label>
          {t('date')}
          <DesignDateTimePicker
            aria-label={t('date')}
            disabled={disabled}
            value={localDateTime(text(input, 'occurredAt'))}
            onChange={(next) => {
              const date = new Date(next)
              change('occurredAt', next && Number.isFinite(date.getTime()) ? date.toISOString() : '')
            }}
          />
        </label>
        <label>
          {t('tags')}
          <Input
            value={
              Array.isArray(input.tags) && input.tags.every(value => typeof value === 'string')
                ? input.tags.join(', ')
                : ''
            }
            onChange={(event) => {
              onChange({
                ...input,
                tags: event.target.value
                  .split(/[,，]/u)
                  .map(value => value.trim())
                  .filter(Boolean),
              })
            }}
          />
        </label>
        <label>
          {t('note')}
          <textarea
            value={text(input, 'note')}
            onChange={(event) => {
              change('note', event.target.value)
            }}
          />
        </label>
      </fieldset>
    </div>
  )
}
