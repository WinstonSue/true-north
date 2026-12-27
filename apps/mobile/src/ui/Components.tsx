/** Independent mobile UI primitives built strictly for touch-first iOS ergonomics. */
import { useEffect, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { useMobileApp } from '../runtime/app-controller.tsx'
import { IconBack, IconClose, IconSearch } from './Icons.tsx'

export interface TopBarProps {
  readonly title: string
  readonly subtitle?: string | undefined
  readonly onBack?: (() => void) | undefined
  readonly left?: ReactNode | undefined
  readonly right?: ReactNode | undefined
}

export function TopBar({ title, subtitle, onBack, left, right }: TopBarProps) {
  const { t } = useMobileApp()
  const hasLeft = Boolean(onBack || left)
  return (
    <header className="tnm-topbar">
      {hasLeft ? (
        <div className="tnm-topbar-left">
          {onBack ? (
            <button type="button" className="tnm-icon-btn" onClick={onBack} aria-label={t('back')}>
              <IconBack size={22} />
            </button>
          ) : left}
        </div>
      ) : null}
      <div className="tnm-topbar-title-wrap">
        <h1 className="tnm-topbar-title">{title}</h1>
        {subtitle ? <span className="tnm-topbar-subtitle">{subtitle}</span> : null}
      </div>
      {right ? <div className="tnm-topbar-right">{right}</div> : null}
    </header>
  )
}

export interface BottomSheetProps {
  readonly open: boolean
  readonly title: string
  readonly onClose: () => void
  readonly footer?: ReactNode | undefined
  readonly children: ReactNode
}

export function BottomSheet({ open, title, onClose, footer, children }: BottomSheetProps) {
  const { t } = useMobileApp()
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey) }
  }, [open, onClose])

  if (!open) return null
  return (
    <div
      className="tnm-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="tnm-sheet">
        <div className="tnm-sheet-handle" />
        <div className="tnm-sheet-header">
          <h2 className="tnm-sheet-title">{title}</h2>
          <button type="button" className="tnm-icon-btn" onClick={onClose} aria-label={t('close')}>
            <IconClose size={20} />
          </button>
        </div>
        <div className="tnm-sheet-body">{children}</div>
        {footer ? <div className="tnm-sheet-footer">{footer}</div> : null}
      </div>
    </div>
  )
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: 'primary' | 'secondary' | 'outline' | 'soft' | 'ghost' | 'danger'
  readonly size?: 'md' | 'sm'
  readonly block?: boolean
}

export function Button({
  variant = 'secondary',
  size = 'md',
  block = false,
  className = '',
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`tnm-btn ${className}`.trim()}
      data-variant={variant}
      data-size={size}
      data-block={block ? 'true' : undefined}
      {...rest}
    />
  )
}

export interface BadgeProps {
  readonly tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info'
  readonly children: ReactNode
}

export function Badge({ tone = 'neutral', children }: BadgeProps) {
  return (
    <span className="tnm-badge" data-tone={tone === 'neutral' ? undefined : tone}>
      {children}
    </span>
  )
}

export interface SegmentedOption<T extends string> {
  readonly value: T
  readonly label: string
  readonly icon?: ReactNode
  readonly count?: number
}

export interface SegmentedControlProps<T extends string> {
  readonly value: T
  readonly options: readonly SegmentedOption<T>[]
  readonly onChange: (value: T) => void
}

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
}: SegmentedControlProps<T>) {
  return (
    <div className="tnm-segmented" role="group">
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          className="tnm-segmented-item"
          aria-pressed={option.value === value}
          onClick={() => { onChange(option.value) }}
        >
          {option.icon ?? null}
          <span>
            {option.label}
            {option.count !== undefined && option.count > 0 ? ` (${String(option.count)})` : ''}
          </span>
        </button>
      ))}
    </div>
  )
}

export interface SearchInputProps {
  readonly value: string
  readonly placeholder: string
  readonly onChange: (value: string) => void
}

export function SearchInput({ value, placeholder, onChange }: SearchInputProps) {
  const { t } = useMobileApp()
  return (
    <div className="tnm-search">
      <IconSearch size={16} />
      <input
        type="search"
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(event) => { onChange(event.target.value) }}
      />
      {value ? (
        <button
          type="button"
          className="tnm-icon-btn"
          style={{ width: 28, height: 28 }}
          aria-label={t('close')}
          onClick={() => { onChange('') }}
        >
          <IconClose size={15} />
        </button>
      ) : null}
    </div>
  )
}

export function EmptyState({
  icon,
  title,
  hint,
  action,
}: {
  readonly icon?: ReactNode
  readonly title: string
  readonly hint?: string
  readonly action?: ReactNode
}) {
  return (
    <div className="tnm-empty">
      {icon ? <div className="tnm-empty-icon">{icon}</div> : null}
      <p className="tnm-title-md">{title}</p>
      {hint ? <p className="tnm-subtitle">{hint}</p> : null}
      {action ? <div style={{ marginTop: 8 }}>{action}</div> : null}
    </div>
  )
}

export function SkeletonList({ count = 4 }: { readonly count?: number }) {
  return (
    <div className="tnm-stack" aria-busy="true">
      {Array.from({ length: count }, (_, idx) => (
        <div key={idx} className="tnm-skeleton" />
      ))}
    </div>
  )
}

export function ErrorBanner({
  message,
  onRetry,
}: {
  readonly message: string
  readonly onRetry?: () => void
}) {
  const { t } = useMobileApp()
  return (
    <div className="tnm-error-box" role="alert">
      <span>{message}</span>
      {onRetry ? (
        <Button size="sm" variant="secondary" onClick={onRetry}>
          {t('retry')}
        </Button>
      ) : null}
    </div>
  )
}

export function ToastHost() {
  const { toasts } = useMobileApp()
  if (toasts.length === 0) return null
  return (
    <div className="tnm-toast-host" role="status" aria-live="polite">
      {toasts.map(item => (
        <div
          key={item.id}
          className="tnm-toast"
          data-tone={item.tone === 'default' ? undefined : item.tone}
        >
          <span className="tnm-toast-dot" aria-hidden="true" />
          <span>{item.message}</span>
        </div>
      ))}
    </div>
  )
}
