/** Small ledger-owned form fields shared by manual forms and suggestion review. */
import { useId } from 'react'
import { DesignSelect, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { categoryLabel } from './format.ts'
import css from './ExpensePage.module.css'

type Labels = PropsLocale<'trueNorthExpense'>

/**
 * Edit an explicit currency code without choosing one from language or location.
 * @param props - Current code, user-edit callback and localized labels.
 * @returns a labeled native input with common codes as optional suggestions.
 */
export function CurrencyField({ value, onChange, t }: { value: string; onChange: (value: string) => void } & Labels) {
  const id = useId()
  return (
    <label>
      {t('currency')}
      <Input
        value={value}
        maxLength={3}
        list={id}
        placeholder={t('chooseCurrency')}
        onChange={(event) => {
          onChange(event.target.value.toUpperCase())
        }}
      />
      <datalist id={id}>
        {['CNY', 'USD', 'EUR', 'GBP', 'HKD', 'JPY', 'SGD', 'AUD', 'CAD'].map(code => (
          <option key={code} value={code} />
        ))}
      </datalist>
      <span className={css.help}>{t('currencyHelp')}</span>
    </label>
  )
}

/**
 * Choose a default or previously stored category of the requested transaction type.
 * @param props - Category data, current value and localized labels.
 * @returns a labeled selector that preserves custom values.
 */
export function CategoryField({
  value,
  options,
  disabled,
  onChange,
  t,
}: { value: string; options: { id: string }[]; disabled?: boolean; onChange: (value: string) => void } & Labels) {
  const choices = [
    { value: '', label: t('categoryRequired') },
    ...(value && !options.some(option => option.id === value)
      ? [{ value, label: categoryLabel(value, t) }]
      : []),
    ...options.map(option => ({ value: option.id, label: categoryLabel(option.id, t) })),
  ]
  return (
    <label>
      {t('category')}
      <DesignSelect
        aria-label={t('category')}
        disabled={disabled}
        showSearch
        value={value}
        options={choices}
        onChange={onChange}
      />
    </label>
  )
}
