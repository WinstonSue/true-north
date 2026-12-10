// Textarea: multi-line native text input matching Input tokens and scrollbar styling.

import { forwardRef, type TextareaHTMLAttributes } from 'react'
import clsx from 'clsx'
import css from './Textarea.module.css'

/**
 * Render a multi-line native textarea styled with shared Input tokens.
 * @param props.className - layout placement applied to the textarea.
 * @param ref - the native textarea element, cleared on unmount.
 * @returns the native textarea element; native textarea attributes pass through.
 */
export const Textarea = forwardRef<HTMLTextAreaElement, {
  className?: string | undefined
} & TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...rest }, ref) {
  return <textarea ref={ref} className={clsx(css.textarea, className)} {...rest} />
})
