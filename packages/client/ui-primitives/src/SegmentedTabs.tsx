import type { KeyboardEvent, ReactNode } from 'react'
import clsx from 'clsx'
import { Pill } from './Pill.tsx'
import css from './SegmentedTabs.module.css'

/** A tab links its localized label to a caller-owned panel. */
export interface SegmentedTab<Value extends string = string> {
  value: Value
  label: ReactNode
  id: string
  panelId: string
}

/** A navigation segment links its localized label to a caller-owned destination. */
export interface SegmentedNavItem<Value extends string = string> {
  value: Value
  label: ReactNode
}

function nextSegmentIndex(key: string, index: number, length: number): number | null {
  switch (key) {
    case 'ArrowLeft': return (index + length - 1) % length
    case 'ArrowRight': return (index + 1) % length
    case 'Home': return 0
    case 'End': return length - 1
    default: return null
  }
}

function indicatorStyle(selectedIndex: number, count: number) {
  return {
    width: `calc((100% - 2 * var(--segmented-tabs-inset)) / ${count})`,
    transform: `translateX(${selectedIndex * 100}%)`,
  }
}

function handleSegmentKeyDown<Value extends string>(
  event: KeyboardEvent<HTMLButtonElement>,
  index: number,
  items: readonly { value: Value }[],
  selector: string,
  onChange: (value: Value) => void,
) {
  const next = nextSegmentIndex(event.key, index, items.length)
  if (next === null) return
  event.preventDefault()
  event.stopPropagation()
  const container = event.currentTarget.parentElement
  const nextItem = items[next]
  /* v8 ignore next -- the event comes from a mounted direct child and next is bounded by non-empty items. */
  if (container === null || nextItem === undefined) return
  container.querySelectorAll<HTMLButtonElement>(selector).item(next).focus()
  onChange(nextItem.value)
}

/**
 * Render equal-width, controlled tabs with a sliding selection indicator.
 * @param props.items - non-empty ordered tabs with unique values and DOM ids.
 * @param props.value - selected value, which must belong to items.
 * @param props.onChange - selection requested by click, Left/Right, or Home/End.
 * Keyboard selection also moves focus; only the selected tab is a tab stop.
 * @param props.label - localized accessible name for the tab list.
 * @param props.className - layout placement; panels remain caller-owned.
 * @param props.size - `sm` draws 30px tabs with a 2px inset (34px tall); the default `md` draws 34px tabs with a 4px inset (42px tall).
 * @returns the tab list, without its panels.
 */
export function SegmentedTabs<Value extends string>({ items, value, onChange, label, className, size = 'md' }: {
  items: readonly [SegmentedTab<Value>, ...SegmentedTab<Value>[]]
  value: Value
  onChange: (value: Value) => void
  label: string
  className?: string | undefined
  size?: 'sm' | 'md' | undefined
}): ReactNode {
  const selectedIndex = items.findIndex(item => item.value === value)

  return (
    <div
      role="tablist"
      data-size={size}
      aria-label={label}
      className={clsx(css.tabs, className)}
      style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
    >
      <span className={css.indicator} aria-hidden="true" style={indicatorStyle(selectedIndex, items.length)} />
      {items.map((item, index) => (
        <Pill
          key={item.value}
          id={item.id}
          role="tab"
          className={css.tab}
          aria-selected={value === item.value}
          aria-controls={item.panelId}
          tabIndex={value === item.value ? 0 : -1}
          onClick={() => { onChange(item.value) }}
          onKeyDown={(event) => { handleSegmentKeyDown(event, index, items, '[role="tab"]', onChange) }}
        >
          <span className={css.tabLabel}>{item.label}</span>
        </Pill>
      ))}
    </div>
  )
}

/**
 * Render equal-width segmented navigation buttons with a sliding current-page indicator.
 * @param props.items - non-empty ordered destinations with unique values.
 * @param props.value - current destination value, which must belong to items.
 * @param props.onChange - destination requested by click, Left/Right, or Home/End.
 * @param props.label - localized accessible name for the navigation landmark.
 * @param props.className - layout placement.
 * @param props.size - `sm` draws 30px segments (34px tall); the default `md` draws 34px segments (42px tall).
 * @returns the navigation landmark containing one button per destination.
 */
export function SegmentedNav<Value extends string>({ items, value, onChange, label, className, size = 'md' }: {
  items: readonly [SegmentedNavItem<Value>, ...SegmentedNavItem<Value>[]]
  value: Value
  onChange: (value: Value) => void
  label: string
  className?: string | undefined
  size?: 'sm' | 'md' | undefined
}): ReactNode {
  const selectedIndex = Math.max(0, items.findIndex(item => item.value === value))

  return (
    <nav
      data-size={size}
      aria-label={label}
      className={clsx(css.tabs, className)}
      style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
    >
      <span className={css.indicator} aria-hidden="true" style={indicatorStyle(selectedIndex, items.length)} />
      {items.map((item, index) => (
        <Pill
          key={item.value}
          className={css.tab}
          aria-current={value === item.value ? 'page' : undefined}
          onClick={() => { onChange(item.value) }}
          onKeyDown={(event) => { handleSegmentKeyDown(event, index, items, 'button', onChange) }}
        >
          <span className={css.tabLabel}>{item.label}</span>
        </Pill>
      ))}
    </nav>
  )
}
