/** Typed adapters over `@w-sue/design-web-react` Select, DatePicker, TimePicker, and Dropdown split buttons. */
import type { ReactNode } from 'react'
import clsx from 'clsx'
import dayjs, { type Dayjs } from 'dayjs'
import { DatePicker, Dropdown, Select, TimePicker } from '@w-sue/design-web-react'
import { IconChevronDownOutlineRegular } from './icons/index.tsx'
import { useAccent } from './AccentSurface.tsx'
import css from './DesignControls.module.css'

function usePopupClass(): string {
  const accent = useAccent()
  return accent ? clsx('dsw-accent-popup', `dsw-popup-${accent}`) : ''
}

/** One selectable option rendered inside {@link DesignSelect}. */
export interface DesignSelectOption {
  /** Persisted option value (empty string represents an explicit "all" or unset choice). */
  readonly value: string
  /** Localized option text shown to the user. */
  readonly label: string
  /** Optional disabled state for individual options. */
  readonly disabled?: boolean | undefined
}

/** Props for the Sue Design-backed single-select dropdown. */
export interface DesignSelectProps {
  /** Currently selected option value. */
  readonly value: string
  /** Ordered selectable choices. */
  readonly options: readonly DesignSelectOption[]
  /** Called with the newly selected value (empty string when cleared). */
  readonly onChange: (value: string) => void
  /** Optional placeholder shown when no option matches the current value. */
  readonly placeholder?: string | undefined
  /** Disable user interaction. */
  readonly disabled?: boolean | undefined
  /** Show a clear button to reset the selection to empty string. */
  readonly allowClear?: boolean | undefined
  /** Allow typing to filter options by label. */
  readonly showSearch?: boolean | undefined
  /** Control height preset ('medium' = 32px, 'small' = 28px). */
  readonly size?: 'small' | 'medium' | undefined
  /** Optional element id for label association. */
  readonly id?: string | undefined
  /** Optional layout class applied to the root select element. */
  readonly className?: string | undefined
  /** Accessible name for the combobox input. */
  readonly 'aria-label'?: string | undefined
  /** Whether the dropdown popup matches the trigger width (defaults to false so long labels stay legible). */
  readonly popupMatchSelectWidth?: boolean | number | undefined
}

function optionalAttrs(
  id: string | undefined,
  placeholder: string | undefined,
  ariaLabel: string | undefined,
): { id?: string; placeholder?: string; 'aria-label'?: string } {
  const attrs: { id?: string; placeholder?: string; 'aria-label'?: string } = {}
  if (id !== undefined) attrs.id = id
  if (placeholder !== undefined) attrs.placeholder = placeholder
  if (ariaLabel !== undefined) attrs['aria-label'] = ariaLabel
  return attrs
}

/**
 * Render a themed `@w-sue/design-web-react` single-select dropdown with search and clear support.
 * @param props - Selection value, options, change handler, and accessibility attributes.
 * @returns Sue Design Select control.
 */
export function DesignSelect({
  value,
  options,
  onChange,
  placeholder,
  disabled = false,
  allowClear = false,
  showSearch = false,
  size = 'medium',
  id,
  className,
  'aria-label': ariaLabel,
  popupMatchSelectWidth = false,
}: DesignSelectProps): ReactNode {
  const popupClass = usePopupClass()
  const hasMatch = options.some(option => option.value === value)
  const selectOptions = options.map(option => ({
    value: option.value,
    label: option.label,
    disabled: Boolean(option.disabled),
  }))
  return (
    <Select<string | null>
      classNames={{ popup: { root: popupClass } }}
      {...optionalAttrs(id, placeholder, ariaLabel)}
      className={clsx(css.control, className)}
      size={size}
      value={hasMatch ? value : null}
      options={selectOptions}
      disabled={disabled}
      allowClear={allowClear}
      showSearch={showSearch ? { optionFilterProp: 'label' } : false}
      popupMatchSelectWidth={popupMatchSelectWidth}
      onChange={(next) => {
        onChange(next ?? '')
      }}
    />
  )
}

/** Props shared by ISO-string date and time picker adapters. */
export interface DesignPickerProps {
  /** Current ISO string value or empty string when unset. */
  readonly value: string
  /** Called with the formatted ISO string or empty string when cleared. */
  readonly onChange: (value: string) => void
  /** Optional placeholder text. */
  readonly placeholder?: string | undefined
  /** Disable user interaction. */
  readonly disabled?: boolean | undefined
  /** Allow clearing the value back to empty string (defaults to true). */
  readonly allowClear?: boolean | undefined
  /** Control height preset ('medium' = 32px, 'small' = 28px). */
  readonly size?: 'small' | 'medium' | undefined
  /** Optional element id for label association. */
  readonly id?: string | undefined
  /** Optional layout class applied to the picker root. */
  readonly className?: string | undefined
  /** Accessible name for the picker input. */
  readonly 'aria-label'?: string | undefined
}

/** Props for {@link DesignDateTimePicker} with optional seconds precision. */
export interface DesignDateTimePickerProps extends DesignPickerProps {
  /** Include seconds in display and emitted ISO strings (YYYY-MM-DDTHH:mm:ss). */
  readonly showSeconds?: boolean | undefined
}

function parseIso(value: string): Dayjs | null {
  if (!value) return null
  const parsed = dayjs(value)
  return parsed.isValid() ? parsed : null
}

function parseClock(value: string): Dayjs | null {
  if (!value) return null
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value)
  if (!match) return null
  return dayjs().hour(Number(match[1])).minute(Number(match[2])).second(0).millisecond(0)
}

function formatPicked(next: Dayjs | null, format: string): string {
  return next !== null && next.isValid() ? next.format(format) : ''
}

/**
 * Render a themed `@w-sue/design-web-react` calendar date picker backed by `YYYY-MM-DD` strings.
 * @param props - Date string value, change callback, and accessibility metadata.
 * @returns Sue Design DatePicker control.
 */
export function DesignDatePicker({
  value,
  onChange,
  placeholder,
  disabled = false,
  allowClear = true,
  size = 'medium',
  id,
  className,
  'aria-label': ariaLabel,
}: DesignPickerProps): ReactNode {
  const popupClass = usePopupClass()
  return (
    <DatePicker
      classNames={{ popup: { root: popupClass } }}
      {...optionalAttrs(id, placeholder, ariaLabel)}
      className={clsx(css.control, className)}
      size={size}
      multiple={false}
      value={parseIso(value)}
      format="YYYY-MM-DD"
      disabled={disabled}
      allowClear={allowClear}
      onChange={(next) => {
        onChange(formatPicked(next, 'YYYY-MM-DD'))
      }}
    />
  )
}

/**
 * Render a themed `@w-sue/design-web-react` date-and-time picker backed by `YYYY-MM-DDTHH:mm[:ss]` strings.
 * @param props - Date-time ISO string value, optional seconds precision, and change callback.
 * @returns Sue Design DatePicker control with time selection enabled.
 */
export function DesignDateTimePicker({
  value,
  onChange,
  showSeconds = false,
  placeholder,
  disabled = false,
  allowClear = true,
  size = 'medium',
  id,
  className,
  'aria-label': ariaLabel,
}: DesignDateTimePickerProps): ReactNode {
  const popupClass = usePopupClass()
  const displayFormat = showSeconds ? 'YYYY-MM-DD HH:mm:ss' : 'YYYY-MM-DD HH:mm'
  const isoFormat = showSeconds ? 'YYYY-MM-DDTHH:mm:ss' : 'YYYY-MM-DDTHH:mm'
  return (
    <DatePicker
      classNames={{ popup: { root: popupClass } }}
      {...optionalAttrs(id, placeholder, ariaLabel)}
      className={clsx(css.control, className)}
      size={size}
      multiple={false}
      showTime={{ format: showSeconds ? 'HH:mm:ss' : 'HH:mm' }}
      needConfirm={false}
      value={parseIso(value)}
      format={displayFormat}
      disabled={disabled}
      allowClear={allowClear}
      onChange={(next) => {
        onChange(formatPicked(next, isoFormat))
      }}
    />
  )
}

/**
 * Render a themed `@w-sue/design-web-react` 24-hour clock picker backed by `HH:mm` strings.
 * @param props - Clock string value (`HH:mm`), change callback, and accessibility metadata.
 * @returns Sue Design TimePicker control.
 */
export function DesignTimePicker({
  value,
  onChange,
  placeholder,
  disabled = false,
  allowClear = true,
  size = 'medium',
  id,
  className,
  'aria-label': ariaLabel,
}: DesignPickerProps): ReactNode {
  const popupClass = usePopupClass()
  return (
    <TimePicker
      classNames={{ popup: { root: popupClass } }}
      {...optionalAttrs(id, placeholder, ariaLabel)}
      className={clsx(css.control, className)}
      size={size}
      format="HH:mm"
      needConfirm={false}
      value={parseClock(value)}
      disabled={disabled}
      allowClear={allowClear}
      onChange={(next) => {
        onChange(formatPicked(next, 'HH:mm'))
      }}
    />
  )
}

/** One secondary action listed inside {@link SplitButton}'s dropdown menu. */
export interface SplitButtonItem {
  /** Stable unique menu key. */
  readonly key: string
  /** Localized menu item label. */
  readonly label: ReactNode
  /** Optional leading menu icon. */
  readonly icon?: ReactNode | undefined
  /** Disable this menu option. */
  readonly disabled?: boolean | undefined
  /** Invoked when the user selects this menu item. */
  readonly onSelect: () => void
}

/** Props for the primary split action button with a Sue Design dropdown menu. */
export interface SplitButtonProps {
  /** Label rendered on the primary action segment. */
  readonly label: ReactNode
  /** Optional leading icon rendered before the primary label. */
  readonly icon?: ReactNode | undefined
  /** Invoked when clicking the primary action segment. */
  readonly onClick: () => void
  /** Options shown when opening the trailing chevron dropdown menu. */
  readonly items: readonly SplitButtonItem[]
  /** Accessible name for the trailing dropdown trigger button. */
  readonly menuLabel: string
  /** Disable both segments. */
  readonly disabled?: boolean | undefined
  /** Optional layout class applied to the split container. */
  readonly className?: string | undefined
}

/**
 * Render a 32px primary split button pairing a direct action with a `@w-sue/design-web-react` Dropdown menu.
 * @param props - Primary action handler, dropdown menu items, and accessible trigger label.
 * @returns Unified primary split action control.
 */
export function SplitButton({
  label,
  icon,
  onClick,
  items,
  menuLabel,
  disabled = false,
  className,
}: SplitButtonProps): ReactNode {
  const popupClass = usePopupClass()
  const byKey = new Map(items.map(item => [item.key, item]))
  return (
    <span className={clsx(css.splitGroup, className)} data-disabled={disabled || undefined}>
      <button type="button" className={css.splitPrimary} disabled={disabled} onClick={onClick}>
        {icon != null && <span className={css.splitIcon}>{icon}</span>}
        {label}
      </button>
      <Dropdown
        classNames={{ root: popupClass }}
        trigger={['click']}
        placement="bottomRight"
        disabled={disabled}
        menu={{
          items: items.map(item => ({
            key: item.key,
            label: item.label,
            icon: item.icon ?? null,
            disabled: Boolean(item.disabled),
          })),
          onClick: ({ key }) => {
            byKey.get(key)?.onSelect()
          },
        }}
      >
        <button
          type="button"
          className={css.splitTrigger}
          disabled={disabled}
          aria-label={menuLabel}
          aria-haspopup="menu"
        >
          <IconChevronDownOutlineRegular size={12} />
        </button>
      </Dropdown>
    </span>
  )
}
