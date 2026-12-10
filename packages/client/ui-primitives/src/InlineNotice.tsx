// InlineNotice: tinted in-page status and alert banner with a semantic leading icon.

import type { ReactNode } from 'react'
import clsx from 'clsx'
import {
  IconCheckCircleOutlineRegular,
  IconInfoOutlineRegular,
  IconWarningOutlineRegular,
  IconWarningTriangleOutlineRegular,
} from './icons/index.tsx'
import css from './InlineNotice.module.css'

/** Visual and semantic severity for an inline page notice. */
export type InlineNoticeTone = 'info' | 'warning' | 'danger' | 'success'

function toneIcon(tone: InlineNoticeTone): ReactNode {
  switch (tone) {
    case 'info': return <IconInfoOutlineRegular size={15} />
    case 'warning': return <IconWarningOutlineRegular size={15} />
    case 'danger': return <IconWarningTriangleOutlineRegular size={15} />
    case 'success': return <IconCheckCircleOutlineRegular size={15} />
  }
}

/**
 * Render an inline notice banner with semantic tinting, icon, and optional trailing action.
 * @param props.tone - semantic palette (default `'info'`).
 * @param props.role - ARIA live role; defaults to `'alert'` for warning/danger and `'status'` otherwise.
 * @param props.action - optional trailing recovery or acknowledgement control.
 * @param props.className - layout placement.
 * @param props.children - localized notice copy owned by the caller.
 * @returns the styled notice banner.
 */
export function InlineNotice({ tone = 'info', role, action, className, children }: {
  tone?: InlineNoticeTone
  role?: 'alert' | 'status'
  action?: ReactNode
  className?: string | undefined
  children: ReactNode
}): ReactNode {
  const effectiveRole = role ?? (tone === 'danger' || tone === 'warning' ? 'alert' : 'status')
  return (
    <div role={effectiveRole} data-tone={tone} className={clsx(css.notice, className)}>
      <span className={css.icon} aria-hidden="true">{toneIcon(tone)}</span>
      <div className={css.body}>{children}</div>
      {action != null && <div className={css.action}>{action}</div>}
    </div>
  )
}
