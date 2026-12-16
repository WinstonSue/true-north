/** Small ledger-owned form fields shared by manual forms and suggestion review. */
import { useState } from 'react'
import { DesignSelect, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { categoryLabel } from './format.ts'

type Labels = PropsLocale<'trueNorthExpense'>

/** Standard choices when preferences have not been customized. */
export const defaultCodes = ['CNY', 'USD', 'HKD', 'EUR', 'JPY', 'GBP', 'SGD', 'AUD', 'CAD', 'CHF']

/**
 * Present common currencies and keep uncommon codes editable.
 * @param props - Reviewed code, known currencies and localized labels.
 * @returns Currency selector with an explicit custom-code field.
 */
export function CurrencyField({
  value,
  onChange,
  t,
  disabled = false,
  common = defaultCodes,
  known = [],
}: {
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  common?: string[] | undefined
  known?: readonly (string | null)[]
} & Labels) {
  const codes = [...new Set([...common, ...known.filter((code): code is string => !!code)])]
  const [custom, chooseCustom] = useState(!!value && !codes.includes(value))
  const names = new Intl.DisplayNames([t('currencyLocale')], { type: 'currency' })
  return (
    <label>
      {t('currency')}
      <DesignSelect
        aria-label={t('currency')}
        showSearch
        disabled={disabled}
        value={custom ? 'custom' : value}
        options={[
          ...(!value ? [{ value: '', label: t('chooseCurrency') }] : []),
          ...codes.map(code => ({
            value: code,
            label: names.of(code) === code ? code : (names.of(code) ?? code) + ' (' + code + ')',
          })),
          { value: 'custom', label: t('customCurrency') },
        ]}
        onChange={(code) => {
          chooseCustom(code === 'custom')
          onChange(code === 'custom' ? '' : code)
        }}
      />
      {custom && (
        <Input
          disabled={disabled}
          aria-label={t('customCurrency')}
          placeholder={t('currencyHelp')}
          maxLength={3}
          value={value}
          onChange={(event) =>{  onChange(event.target.value.toUpperCase()) }}
        />
      )}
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
    ...(value && !options.some(option => option.id === value) ? [{ value, label: categoryLabel(value, t) }] : []),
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
