// Button: token-styled button atom. Variants map to the --dsw-alias-button-*
// fill families; no framework imports, all behavior via props.

import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import clsx from 'clsx'
import css from './Button.module.css'

/** Visual variant, each backed by its --dsw-alias-button-* token family. */
export type ButtonVariant = 'primary' | 'soft' | 'ghost' | 'outline' | 'toolbar'

/** Optional semantic emphasis layered onto a button variant. */
export type ButtonTone = 'danger'

type ButtonProps = {
  variant?: ButtonVariant
  tone?: ButtonTone | undefined
  size?: 'md' | 'sm'
  icon?: ReactNode
  className?: string | undefined
  children?: ReactNode
} & ButtonHTMLAttributes<HTMLButtonElement>

/**
 * Render a button.
 * @param props.variant - visual family (default 'ghost'); soft highlights a local action; outlined buttons use a DPR-aware inset stroke.
 * @param props.tone - optional semantic emphasis; 'danger' styles destructive actions.
 * @param props.size - 'md' 36px control with 12px corners or 'sm' 28px control with 8px corners.
 * @param props.icon - optional leading 16px icon node.
 * @param ref - native button for focus management and overlay anchors.
 * @returns the button element; native button attributes pass through.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({
  variant = 'ghost', tone, size = 'md', icon, className, children, ...rest
}, ref) {
  return (
    <button
      ref={ref}
      type="button"
      className={clsx(css.button, css[variant], css[size], tone !== undefined && css[tone], className)}
      {...rest}
    >
      {icon != null && <span className={css.icon}>{icon}</span>}
      {children}
    </button>
  )
})
