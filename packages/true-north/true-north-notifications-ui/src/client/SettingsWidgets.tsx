/** Shared presentation helpers for Calendar/Notifications and Remote Access settings cards. */
import type { ReactNode } from 'react'
import {
  Button,
  IconCheckOutlineRegular,
  IconCopyOutlineRegular,
  useClipboardCopy,
  type ButtonTone,
  type ButtonVariant,
} from '@deepseek-ai/dsh-client-ui-primitives'
import css from './PhoneSettings.module.css'

/**
 * Format an ISO timestamp or epoch millisecond value for local display.
 * @param value - Timestamp string or epoch milliseconds.
 * @returns Localized date-time string, or the raw text when unparseable.
 */
export function formatSettingsTimestamp(value: string | number): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString()
}

/**
 * Format an eight-digit pairing code into two four-digit groups for visual scanning.
 * @param code - Ephemeral numeric pairing code.
 * @returns Grouped display string preserving the raw digits for other lengths.
 */
export function formatPairingCode(code: string): string {
  return /^\d{8}$/.test(code) ? `${code.slice(0, 4)} ${code.slice(4)}` : code
}

/**
 * Render a compact settings action button with consistent sizing and busy locking.
 * @param props - Localized label, click handler, busy state, and visual style.
 * @returns Styled small action button.
 */
export function SettingsActionButton({
  label,
  disabled,
  onClick,
  variant = 'outline',
  tone,
  icon,
}: {
  readonly label: string
  readonly disabled: boolean
  readonly onClick: () => void
  readonly variant?: ButtonVariant | undefined
  readonly tone?: ButtonTone | undefined
  readonly icon?: ReactNode
}) {
  return (
    <Button
      size="sm"
      variant={variant}
      tone={tone}
      icon={icon}
      disabled={disabled}
      onClick={onClick}
    >
      {label}
    </Button>
  )
}

/**
 * Render a labeled monospace field with an inline one-click copy button.
 * @param props - Field label, raw value to copy, optional formatted display text, and localized copy labels.
 * @returns Styled inset code box with transient clipboard confirmation.
 */
export function CopyableField({
  label,
  value,
  display,
  copyLabel,
  copiedLabel,
  prominent = false,
}: {
  readonly label: string
  readonly value: string
  readonly display?: string | undefined
  readonly copyLabel: string
  readonly copiedLabel: string
  readonly prominent?: boolean | undefined
}) {
  const { copied, onCopy } = useClipboardCopy(value)
  return (
    <div className={css.codeField}>
      <span className={css.fieldCaption}>{label}</span>
      <div className={css.codeBox}>
        <code className={prominent ? css.codeProminent : css.codeText}>{display ?? value}</code>
        <Button
          size="sm"
          variant="ghost"
          className={css.copyInlineButton}
          icon={copied ? <IconCheckOutlineRegular size={14} /> : <IconCopyOutlineRegular size={14} />}
          onClick={onCopy}
        >
          {copied ? copiedLabel : copyLabel}
        </Button>
      </div>
    </div>
  )
}
