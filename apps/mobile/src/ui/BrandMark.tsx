/** Canonical True North folded-compass brand mark derived from desktop `app.svg`. */
import logoUrl from '../assets/true-north-logo.svg'

export interface BrandMarkProps {
  /** Rendered square size in CSS pixels. */
  size?: number
  /** Optional accessible label when used as a standalone image. */
  label?: string
  /** Optional class name for layout positioning. */
  className?: string
}

/**
 * Render the True North folded-compass brand mark.
 * @param props Size, accessibility label, and optional class name.
 * @returns Brand mark image element.
 */
export function BrandMark({ size = 48, label, className }: BrandMarkProps) {
  return (
    <img
      src={logoUrl}
      width={size}
      height={size}
      alt={label ?? ''}
      aria-hidden={label ? undefined : true}
      className={className ? `tnm-brand-mark ${className}` : 'tnm-brand-mark'}
      draggable={false}
    />
  )
}
