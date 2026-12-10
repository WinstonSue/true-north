// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { PanelHeader } from '../src/PanelHeader.tsx'

afterEach(cleanup)

describe('PanelHeader', () => {
  it('renders the title, drag marker, and optional subtitle, back control, actions, and tabs', () => {
    const { container, rerender } = render(<PanelHeader title="Plugins" />)
    const header = container.querySelector('header')
    expect(header).not.toBeNull()
    expect(header?.hasAttribute('data-panel-header')).toBe(true)
    expect(header?.hasAttribute('data-window-drag')).toBe(true)
    expect(screen.getByRole('heading', { level: 1, name: 'Plugins' })).toBeTruthy()
    expect(container.textContent).not.toContain('/')

    rerender(
      <PanelHeader
        back={<button type="button">Back to plugins</button>}
        title="Growth"
        subtitle="Turn goals into daily actions"
        actions={<button type="button">Add goal</button>}
        tabs={<nav aria-label="Sections">Tabs</nav>}
        className="custom-header"
      />,
    )
    expect(header?.className).toContain('custom-header')
    expect(screen.getByRole('button', { name: 'Back to plugins' })).toBeTruthy()
    expect(screen.getByText('Turn goals into daily actions')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add goal' })).toBeTruthy()
    expect(screen.getByRole('navigation', { name: 'Sections' })).toBeTruthy()
    expect(container.textContent).toContain('/')
  })
})
