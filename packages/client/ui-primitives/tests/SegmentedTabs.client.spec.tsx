// @vitest-environment jsdom
import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SegmentedNav, SegmentedTabs } from '../src/SegmentedTabs.tsx'

afterEach(cleanup)

const items = [
  { value: 'details', label: 'Details', id: 'details-tab', panelId: 'details-panel' },
  { value: 'examples', label: 'Examples', id: 'examples-tab', panelId: 'examples-panel' },
  { value: 'limits', label: 'Limits', id: 'limits-tab', panelId: 'limits-panel' },
] as const

describe('SegmentedTabs', () => {
  it('requests a selection while the caller owns its value and panels', () => {
    const onChange = vi.fn()
    const { rerender } = render(<SegmentedTabs items={items} value="details" onChange={onChange} label="Help" />)
    const examples = screen.getByRole('tab', { name: 'Examples' })
    fireEvent.click(examples)
    expect(onChange).toHaveBeenCalledWith('examples')
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe('Details')
    expect(screen.queryByRole('tabpanel')).toBeNull()

    rerender(<SegmentedTabs items={items} value="examples" onChange={onChange} label="Help" />)
    expect(examples.getAttribute('aria-selected')).toBe('true')
    expect(examples.id).toBe('examples-tab')
    expect(examples.getAttribute('aria-controls')).toBe('examples-panel')
    expect(examples.tabIndex).toBe(0)
    expect(screen.getByRole('tab', { name: 'Details' }).tabIndex).toBe(-1)
    expect(screen.getByRole('tablist', { name: 'Help' })).toBeTruthy()
  })

  it.each(['sm', 'md'] as const)('%s moves focus and selection with arrows, Home, and End, and leaves Tab alone', (size) => {
    const onKeyDown = vi.fn()
    function Harness() {
      const [value, setValue] = useState<string>('details')
      return <div onKeyDown={onKeyDown}><SegmentedTabs size={size} items={items} value={value} onChange={setValue} label="Help" /></div>
    }
    render(<Harness />)
    const details = screen.getByRole('tab', { name: 'Details' })
    const examples = screen.getByRole('tab', { name: 'Examples' })
    const limits = screen.getByRole('tab', { name: 'Limits' })
    details.focus()
    for (const [from, key, to] of [
      [details, 'ArrowLeft', limits],
      [limits, 'ArrowRight', details],
      [details, 'ArrowRight', examples],
      [examples, 'End', limits],
      [limits, 'Home', details],
    ] as const) {
      fireEvent.keyDown(from, { key })
      expect(document.activeElement).toBe(to)
      expect(to.getAttribute('aria-selected')).toBe('true')
      expect(to.tabIndex).toBe(0)
    }
    expect(onKeyDown).not.toHaveBeenCalled()
    fireEvent.keyDown(details, { key: 'Tab' })
    expect(onKeyDown).toHaveBeenCalledOnce()
    expect(screen.getByRole('tab', { selected: true })).toBe(details)
  })
})

describe('SegmentedNav', () => {
  const navItems = [
    { value: 'tasks', label: 'Scheduled tasks' },
    { value: 'workflows', label: 'Workflows' },
    { value: 'rules', label: 'Event rules' },
  ] as const

  it('marks the active destination with aria-current and handles click and keyboard navigation', () => {
    function Harness() {
      const [value, setValue] = useState<'tasks' | 'workflows' | 'rules'>('tasks')
      return <SegmentedNav size="sm" items={navItems} value={value} onChange={setValue} label="Automation" />
    }
    render(<Harness />)
    const nav = screen.getByRole('navigation', { name: 'Automation' })
    const tasks = screen.getByRole('button', { name: 'Scheduled tasks' })
    const workflows = screen.getByRole('button', { name: 'Workflows' })
    const rules = screen.getByRole('button', { name: 'Event rules' })
    expect(nav.contains(tasks)).toBe(true)
    expect(tasks.getAttribute('aria-current')).toBe('page')
    expect(workflows.hasAttribute('aria-current')).toBe(false)

    fireEvent.click(workflows)
    expect(workflows.getAttribute('aria-current')).toBe('page')
    expect(tasks.hasAttribute('aria-current')).toBe(false)

    workflows.focus()
    fireEvent.keyDown(workflows, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(rules)
    expect(rules.getAttribute('aria-current')).toBe('page')
    fireEvent.keyDown(rules, { key: 'Home' })
    expect(document.activeElement).toBe(tasks)
    fireEvent.keyDown(tasks, { key: 'End' })
    expect(document.activeElement).toBe(rules)
    fireEvent.keyDown(rules, { key: 'Tab' })
    expect(rules.getAttribute('aria-current')).toBe('page')
  })

  it('supports default size when no size prop is provided', () => {
    const onChange = vi.fn()
    render(<SegmentedNav items={navItems} value="tasks" onChange={onChange} label="Automation" />)
    expect(screen.getByRole('navigation', { name: 'Automation' }).getAttribute('data-size')).toBe('md')
  })
})
