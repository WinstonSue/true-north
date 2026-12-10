// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DesignDatePicker,
  DesignDateTimePicker,
  DesignProvider,
  DesignSelect,
  DesignTimePicker,
  SplitButton,
} from '@deepseek-ai/dsh-client-ui-primitives'

afterEach(cleanup)

describe('DesignProvider and Sue Design controls', () => {
  it('syncs light/dark themes and zh/en locales in DesignProvider', () => {
    const { rerender } = render(
      <DesignProvider colorScheme="dark" language="zh-CN">
        <span>Dark zh</span>
      </DesignProvider>,
    )
    expect(screen.getByText('Dark zh')).toBeDefined()
    rerender(
      <DesignProvider colorScheme="light" language="en-US">
        <span>Light en</span>
      </DesignProvider>,
    )
    expect(screen.getByText('Light en')).toBeDefined()
  })

  it('selects, filters, and clears options in DesignSelect', () => {
    const onChange = vi.fn()
    const options = [
      { value: '', label: 'All' },
      { value: 'alpha', label: 'Alpha item' },
      { value: 'beta', label: 'Beta item' },
    ]
    const { rerender } = render(
      <DesignProvider colorScheme="dark" language="en-US">
        <DesignSelect
          id="category-select"
          placeholder="Choose category"
          aria-label="Category"
          value="alpha"
          options={options}
          showSearch
          allowClear
          onChange={onChange}
        />
      </DesignProvider>,
    )
    const combobox = screen.getByRole('combobox', { name: 'Category' })
    fireEvent.mouseDown(combobox)
    fireEvent.change(combobox, { target: { value: 'beta' } })
    fireEvent.click(screen.getByText('Beta item'))
    expect(onChange).toHaveBeenCalledWith('beta')

    // Unmatched value falls back to null without crashing (also covers omitted aria-label).
    rerender(
      <DesignProvider colorScheme="dark" language="en-US">
        <DesignSelect value="missing" options={options} allowClear onChange={onChange} />
      </DesignProvider>,
    )
    expect(screen.getByRole('combobox')).toBeDefined()

    // Clear button emits empty string.
    rerender(
      <DesignProvider colorScheme="dark" language="en-US">
        <DesignSelect aria-label="Category" value="alpha" options={options} allowClear onChange={onChange} />
      </DesignProvider>,
    )
    const clear = document.querySelector<HTMLElement>('[class*="-select-clear"]')
    expect(clear).not.toBeNull()
    fireEvent.mouseDown(clear!)
    expect(onChange).toHaveBeenCalledWith('')
  })

  it('formats and clears ISO values in DesignDatePicker, DesignDateTimePicker, and DesignTimePicker', () => {
    const onDate = vi.fn()
    const onDateTime = vi.fn()
    const onTime = vi.fn()
    const { rerender } = render(
      <DesignProvider colorScheme="light" language="en-US">
        <DesignDatePicker aria-label="Start date" value="2026-12-08" onChange={onDate} />
        <DesignDateTimePicker aria-label="Due at" value="2026-12-08T09:30" onChange={onDateTime} />
        <DesignTimePicker aria-label="Remind at" value="08:15" onChange={onTime} />
      </DesignProvider>,
    )
    const dateInput = screen.getByRole<HTMLInputElement>('textbox', { name: 'Start date' })
    expect(dateInput.value).toBe('2026-12-08')
    fireEvent.mouseDown(dateInput)
    fireEvent.change(dateInput, { target: { value: '2026-12-10' } })
    fireEvent.keyDown(dateInput, { key: 'Enter' })
    expect(onDate).toHaveBeenCalledWith('2026-12-10')

    const dateTimeInput = screen.getByRole<HTMLInputElement>('textbox', { name: 'Due at' })
    expect(dateTimeInput.value).toBe('2026-12-08 09:30')
    fireEvent.mouseDown(dateTimeInput)
    fireEvent.change(dateTimeInput, { target: { value: '2026-12-11 14:45' } })
    fireEvent.keyDown(dateTimeInput, { key: 'Enter' })
    expect(onDateTime).toHaveBeenCalledWith('2026-12-11T14:45')

    const timeInput = screen.getByRole<HTMLInputElement>('textbox', { name: 'Remind at' })
    expect(timeInput.value).toBe('08:15')
    fireEvent.mouseDown(timeInput)
    fireEvent.change(timeInput, { target: { value: '21:00' } })
    fireEvent.keyDown(timeInput, { key: 'Enter' })
    expect(onTime).toHaveBeenCalledWith('21:00')

    // Clearing a picker emits an empty string.
    const clearButtons = document.querySelectorAll<HTMLElement>('[class*="-picker-clear"]')
    expect(clearButtons.length).toBeGreaterThan(0)
    fireEvent.click(clearButtons[0]!)
    expect(onDate).toHaveBeenCalledWith('')

    // Invalid / empty strings and seconds precision stay safe and clearable.
    rerender(
      <DesignProvider colorScheme="light" language="en-US">
        <DesignDatePicker aria-label="Start date" value="invalid-date" onChange={onDate} />
        <DesignDateTimePicker aria-label="Due at" value="2026-12-08T09:30:15" showSeconds onChange={onDateTime} />
        <DesignTimePicker aria-label="Remind at" value="99:99" onChange={onTime} />
      </DesignProvider>,
    )
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Start date' }).value).toBe('')
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Due at' }).value).toBe('2026-12-08 09:30:15')
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Remind at' }).value).toBe('')

    rerender(
      <DesignProvider colorScheme="light" language="en-US">
        <DesignDatePicker aria-label="Start date" value="" onChange={onDate} />
        <DesignTimePicker aria-label="Remind at" value="" onChange={onTime} />
      </DesignProvider>,
    )
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Start date' }).value).toBe('')
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Remind at' }).value).toBe('')
  })

  it('triggers the primary action and dropdown menu options in SplitButton', () => {
    const onPrimary = vi.fn()
    const onManual = vi.fn()
    const onAi = vi.fn()
    const { rerender } = render(
      <DesignProvider colorScheme="dark" language="en-US">
        <SplitButton
          label="Add task"
          icon={<span data-testid="plus">+</span>}
          menuLabel="More creation options"
          onClick={onPrimary}
          items={[
            { key: 'manual', label: 'Create manually', onSelect: onManual },
            { key: 'ai', label: 'Create with AI', onSelect: onAi },
          ]}
        />
      </DesignProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: '+Add task' }))
    expect(onPrimary).toHaveBeenCalledOnce()

    fireEvent.click(screen.getByRole('button', { name: 'More creation options' }))
    fireEvent.click(screen.getByText('Create with AI'))
    expect(onAi).toHaveBeenCalledOnce()

    rerender(
      <DesignProvider colorScheme="dark" language="en-US">
        <SplitButton
          label="Add task"
          menuLabel="More creation options"
          disabled
          onClick={onPrimary}
          items={[{ key: 'manual', label: 'Create manually', onSelect: onManual }]}
        />
      </DesignProvider>,
    )
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Add task' }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'More creation options' }).disabled).toBe(true)
  })
})
