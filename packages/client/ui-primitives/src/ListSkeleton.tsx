// ListSkeleton: pulsing list placeholder backed by the theme skeleton token.

import type { ReactNode } from 'react'
import clsx from 'clsx'
import css from './ListSkeleton.module.css'

/**
 * Render pulsing placeholder rows while a list resource loads.
 * @param props.label - localized accessible status name while loading.
 * @param props.rows - number of placeholder rows to display (default 3).
 * @param props.showIcon - show a leading square icon block in each row.
 * @param props.className - layout placement.
 * @returns an accessible busy container holding placeholder rows.
 */
export function ListSkeleton({ label, rows = 3, showIcon = false, className }: {
  label: string
  rows?: number
  showIcon?: boolean
  className?: string | undefined
}): ReactNode {
  return (
    <div className={clsx(css.list, className)} role="status" aria-label={label} aria-busy="true">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className={css.row}>
          {showIcon && <span className={css.icon} aria-hidden="true" />}
          <span className={css.lines} aria-hidden="true">
            <span className={css.linePrimary} />
            <span className={css.lineSecondary} />
          </span>
        </div>
      ))}
    </div>
  )
}
