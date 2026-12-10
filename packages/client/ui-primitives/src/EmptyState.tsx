// EmptyState: centered empty-list placeholder aligned with DSH list pages.

import type { ReactNode } from 'react'
import clsx from 'clsx'
import css from './EmptyState.module.css'

/**
 * Render a centered empty state with optional icon, description, and recovery action.
 * @param props.icon - optional decorative icon rendered above the title.
 * @param props.title - localized primary empty-state message.
 * @param props.description - optional localized supporting explanation.
 * @param props.action - optional primary or outline action control.
 * @param props.compact - use tighter vertical padding for inline sections.
 * @param props.className - layout placement.
 * @returns the centered empty-state container.
 */
export function EmptyState({ icon, title, description, action, compact = false, className }: {
  icon?: ReactNode
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  compact?: boolean
  className?: string | undefined
}): ReactNode {
  return (
    <div className={clsx(css.empty, compact && css.compact, className)}>
      {icon != null && <div className={css.icon} aria-hidden="true">{icon}</div>}
      <p className={css.title}>{title}</p>
      {description != null && <p className={css.description}>{description}</p>}
      {action != null && <div className={css.action}>{action}</div>}
    </div>
  )
}
