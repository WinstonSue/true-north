// @vitest-environment jsdom
import { createRef } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EmptyState, InlineNotice, ListSkeleton, Select, Textarea } from '@deepseek-ai/dsh-client-ui-primitives'

afterEach(cleanup)

describe('Select', () => {
  it('exposes the native select ref, forwards changes, and marks disabled wrappers', () => {
    const ref = createRef<HTMLSelectElement>()
    const onChange = vi.fn()
    const { rerender, unmount } = render(
      <Select ref={ref} aria-label="Category" value="a" onChange={onChange}>
        <option value="a">Alpha</option>
        <option value="b">Beta</option>
      </Select>,
    )
    const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Category' })
    expect(ref.current).toBe(select)
    expect(select.parentElement?.hasAttribute('data-disabled')).toBe(false)
    fireEvent.change(select, { target: { value: 'b' } })
    expect(onChange).toHaveBeenCalledOnce()

    rerender(
      <Select ref={ref} aria-label="Category" value="a" disabled onChange={onChange}>
        <option value="a">Alpha</option>
      </Select>,
    )
    expect(select.disabled).toBe(true)
    expect(select.parentElement?.getAttribute('data-disabled')).toBe('true')
    unmount()
    expect(ref.current).toBeNull()
  })
})

describe('Textarea', () => {
  it('exposes the native textarea ref and forwards input events', () => {
    const ref = createRef<HTMLTextAreaElement>()
    const onChange = vi.fn()
    const { unmount } = render(<Textarea ref={ref} aria-label="Notes" value="hello" onChange={onChange} />)
    const area = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Notes' })
    expect(ref.current).toBe(area)
    fireEvent.change(area, { target: { value: 'world' } })
    expect(onChange).toHaveBeenCalledOnce()
    unmount()
    expect(ref.current).toBeNull()
  })
})

describe('EmptyState', () => {
  it('renders optional icon, title, description, action, and compact layout', () => {
    const { rerender } = render(<EmptyState title="Nothing here" />)
    expect(screen.getByText('Nothing here')).toBeDefined()
    expect(screen.queryByTestId('empty-icon')).toBeNull()

    rerender(
      <EmptyState
        compact
        icon={<svg data-testid="empty-icon" />}
        title="No rules"
        description="Create a rule to react to events."
        action={<button type="button">Create</button>}
      />,
    )
    expect(screen.getByTestId('empty-icon')).toBeDefined()
    expect(screen.getByText('Create a rule to react to events.')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Create' })).toBeDefined()
  })
})

describe('InlineNotice', () => {
  it.each([
    { tone: 'info', expectedRole: 'status' },
    { tone: 'success', expectedRole: 'status' },
    { tone: 'warning', expectedRole: 'alert' },
    { tone: 'danger', expectedRole: 'alert' },
  ] as const)('renders $tone notice with default role $expectedRole', ({ tone, expectedRole }) => {
    render(<InlineNotice tone={tone} action={<button type="button">Retry</button>}>Message</InlineNotice>)
    const notice = screen.getByRole(expectedRole)
    expect(notice.getAttribute('data-tone')).toBe(tone)
    expect(notice.textContent).toContain('Message')
    expect(screen.getByRole('button', { name: 'Retry' })).toBeDefined()
  })

  it('defaults to info tone and allows explicit role override without action', () => {
    render(<InlineNotice role="alert">Saved</InlineNotice>)
    const notice = screen.getByRole('alert')
    expect(notice.getAttribute('data-tone')).toBe('info')
    expect(notice.textContent).toContain('Saved')
  })
})

describe('ListSkeleton', () => {
  it('renders busy placeholder rows with optional icons', () => {
    const { rerender } = render(<ListSkeleton label="Loading items" />)
    const status = screen.getByRole('status', { name: 'Loading items' })
    expect(status.getAttribute('aria-busy')).toBe('true')
    expect(status.children).toHaveLength(3)

    rerender(<ListSkeleton label="Loading items" rows={2} showIcon />)
    expect(status.children).toHaveLength(2)
    expect(status.firstElementChild?.children).toHaveLength(2)
  })
})
