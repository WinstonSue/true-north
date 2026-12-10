// Select: native dropdown control matching Input height, radius, and token palette.

import { forwardRef, type SelectHTMLAttributes } from 'react'
import clsx from 'clsx'
import { IconChevronDownOutlineRegular } from './icons/index.tsx'
import css from './Select.module.css'

/**
 * Render a styled native select control matching the shared Input geometry.
 * @param props.className - layout placement applied to the wrapper.
 * @param ref - the native select element, cleared on unmount.
 * @returns wrapper span containing the native select and trailing chevron.
 */
export const Select = forwardRef<HTMLSelectElement, {
  className?: string | undefined
} & SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, disabled, children, ...rest }, ref) {
  return (
    <span className={clsx(css.wrap, className)} data-disabled={disabled || undefined}>
      <select ref={ref} className={css.select} disabled={disabled} {...rest}>
        {children}
      </select>
      <span className={css.chevron} aria-hidden="true">
        <IconChevronDownOutlineRegular size={13} />
      </span>
    </span>
  )
})
