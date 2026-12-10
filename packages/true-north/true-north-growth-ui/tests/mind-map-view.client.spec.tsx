// @vitest-environment jsdom
/** Actual proprietary FrameCanvas keeps domain writes in native reviewed callbacks. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { GrowthGoal, GrowthId } from '@deepseek-ai/dsh-true-north-growth/types'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { MindMap } from '../src/client/MindMap.tsx'
import { goalMindCellId } from '../src/client/mind-map.ts'
import { en, zh } from '../src/client/locales.ts'

const t = makeTranslate(en)
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
function goal(id: string, parent: string | null = null): GrowthGoal {
  return {
    id: brandString<GrowthId>(id),
    parentId: parent === null ? null : brandString<GrowthId>(parent),
    name: id,
    description: '',
    type: 'vision',
    status: 'todo',
    importance: 3,
    difficulty: 2,
    startAt: null,
    endAt: null,
    doneAt: null,
    abandonedAt: null,
    revision: 1,
    createdAt: '2026-11-14T00:00:00Z',
    updatedAt: '2026-11-14T00:00:00Z',
  }
}
function fixture(goals = [goal('first'), goal('second')], selectedId: string | null = 'first') {
  const props = {
    goals,
    selectedId,
    onSelect: vi.fn(),
    onEdit: vi.fn(),
    onAdd: vi.fn(),
    onAddSibling: vi.fn(),
    onCopy: vi.fn(),
    onDelete: vi.fn(),
    t,
  }
  const rendered = render(<MindMap {...props} />),
    canvas = rendered.getByRole('application')
  // jsdom supplies PointerEvent but omits SVG pointer capture; event dispatch still uses the real canvas.
  Object.defineProperty(canvas, 'setPointerCapture', { configurable: true, value: vi.fn() })
  Object.defineProperty(canvas, 'hasPointerCapture', { configurable: true, value: () => true })
  return { ...rendered, props }
}
function node(container: HTMLElement, id: string) {
  const found = container.querySelector<SVGGElement>(`[data-cell-id="${goalMindCellId(id)}"]`)
  if (!found) throw new Error(`Missing actual mind node: ${id}`)
  return found
}

it('uses the first actual right-click target without requiring a preceding node selection', () => {
  const f = fixture()
  fireEvent.contextMenu(node(f.container, 'second'), { clientX: 120, clientY: 90 })
  fireEvent.click(screen.getByRole('menuitem', { name: en.edit }))
  expect(f.props.onEdit).toHaveBeenCalledWith(f.props.goals[1])
  expect(f.props.onSelect).not.toHaveBeenCalled()
})

it.each(['child', 'sibling', 'copy', 'delete'] as const)(
  'routes the %s menu action to the latest actual target without a canvas edit',
  (action) => {
    const f = fixture()
    fireEvent.contextMenu(node(f.container, 'second'), { clientX: 120, clientY: 90 })
    const changed = { ...f.props.goals[1]!, name: 'Renamed second', revision: 2 }
    f.rerender(<MindMap {...f.props} goals={[f.props.goals[0]!, changed]} />)
    const labels = { child: en.addChild, sibling: en.addSibling, copy: en.copy, delete: en.remove },
      callbacks = {
        child: f.props.onAdd,
        sibling: f.props.onAddSibling,
        copy: f.props.onCopy,
        delete: f.props.onDelete,
      }
    fireEvent.click(screen.getByRole('menuitem', { name: labels[action] }))
    expect(callbacks[action]).toHaveBeenCalledWith(changed)
    expect(f.props.onSelect).not.toHaveBeenCalled()
    expect(f.container.querySelectorAll('[data-cell-kind="mind-root"]')).toHaveLength(2)
  },
)

it('switches context targets, closes on Escape and discards a target removed by refreshed records', () => {
  const f = fixture()
  fireEvent.contextMenu(node(f.container, 'first'), { clientX: 10, clientY: 10 })
  fireEvent.contextMenu(node(f.container, 'second'), { clientX: 20, clientY: 20 })
  fireEvent.click(screen.getByRole('menuitem', { name: en.edit }))
  expect(f.props.onEdit).toHaveBeenCalledWith(f.props.goals[1])
  fireEvent.contextMenu(node(f.container, 'second'), { clientX: 20, clientY: 20 })
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('menu')).toBeNull()
  fireEvent.contextMenu(node(f.container, 'second'), { clientX: 20, clientY: 20 })
  const held = screen.getByRole('menuitem', { name: en.remove })
  f.rerender(<MindMap {...f.props} goals={[f.props.goals[0]!]} />)
  expect(screen.queryByRole('menu')).toBeNull()
  fireEvent.click(held)
  expect(f.props.onDelete).not.toHaveBeenCalled()
})

it('folds only presentation, retains valid folds on refresh and expands through the original keyboard control', () => {
  const goals = [goal('first'), goal('child', 'first'), goal('leaf', 'child')],
    f = fixture(goals)
  fireEvent.keyDown(screen.getByRole('button', { name: en.collapse }), { key: 'Enter' })
  expect(f.container.querySelector(`[data-cell-id="${goalMindCellId('child')}"]`)).toBeNull()
  f.rerender(<MindMap {...f.props} goals={goals.map(row => ({ ...row, name: `Renamed ${row.name}` }))} />)
  expect(f.container.querySelector(`[data-cell-id="${goalMindCellId('child')}"]`)).toBeNull()
  fireEvent.keyDown(screen.getByRole('button', { name: en.expand }), { key: ' ' })
  expect(node(f.container, 'child')).toBeDefined()
  expect(node(f.container, 'leaf')).toBeDefined()
  expect(f.props.onEdit).not.toHaveBeenCalled()
  expect(f.props.onAdd).not.toHaveBeenCalled()
})

it('synchronizes the external current node with the official runtime selection while preserving canvas-only focus', () => {
  const f = fixture([goal('first'), goal('a', 'first'), goal('second'), goal('b', 'second')])
  expect(f.container.querySelector(`[data-mind-fold="${goalMindCellId('first')}"]`)).not.toBeNull()
  f.rerender(<MindMap {...f.props} selectedId="second" />)
  expect(f.container.querySelector(`[data-mind-fold="${goalMindCellId('second')}"]`)).not.toBeNull()
  expect(f.props.onSelect).not.toHaveBeenCalled()
})

it('retains native multi-selection containing the current goal across an authoritative refresh', () => {
  const f = fixture([goal('first'), goal('a', 'first'), goal('second'), goal('b', 'second')])
  fireEvent.pointerDown(node(f.container, 'second'), {
    button: 0,
    pointerId: 1,
    shiftKey: true,
    clientX: 100,
    clientY: 100,
  })
  fireEvent.pointerUp(node(f.container, 'second'), {
    button: 0,
    pointerId: 1,
    shiftKey: true,
    clientX: 100,
    clientY: 100,
  })
  expect(f.container.querySelector(`[data-mind-fold="${goalMindCellId('first')}"]`)).not.toBeNull()
  expect(f.container.querySelector(`[data-mind-fold="${goalMindCellId('second')}"]`)).not.toBeNull()
  f.rerender(<MindMap {...f.props} goals={f.props.goals.map(row => ({ ...row, name: `Updated ${row.name}` }))} />)
  expect(f.container.querySelector(`[data-mind-fold="${goalMindCellId('first')}"]`)).not.toBeNull()
  expect(f.container.querySelector(`[data-mind-fold="${goalMindCellId('second')}"]`)).not.toBeNull()
})

it('updates locale-owned controls without remounting the original canvas or discarding a fold', () => {
  const f = fixture([goal('first'), goal('child', 'first')]),
    canvas = screen.getByRole('application')
  fireEvent.keyDown(screen.getByRole('button', { name: en.collapse }), { key: 'Enter' })
  f.rerender(<MindMap {...f.props} t={makeTranslate(zh)} />)
  expect(screen.getByRole('application')).toBe(canvas)
  expect(screen.getByRole('button', { name: zh.expand })).toBeDefined()
  expect(f.container.querySelector(`[data-cell-id="${goalMindCellId('child')}"]`)).toBeNull()
})

it('delegates a real node double-click to reviewed editing while disabling engine keyboard mutations', () => {
  const f = fixture(),
    canvas = screen.getByRole('application')
  for (const key of ['Delete', 'Backspace', 'Tab', 'Enter']) fireEvent.keyDown(canvas, { key })
  expect(f.container.querySelectorAll('[data-cell-kind="mind-root"]')).toHaveLength(2)
  expect(screen.queryByRole('textbox')).toBeNull()
  fireEvent.doubleClick(node(f.container, 'second'))
  expect(f.props.onEdit).toHaveBeenCalledWith(f.props.goals[1])
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(f.props.onDelete).not.toHaveBeenCalled()
  expect(f.props.onAdd).not.toHaveBeenCalled()
})

it('retains the original engine camera through authoritative goal refresh after a toolbar zoom', async () => {
  const f = fixture(),
    world = f.container.querySelector('[data-frame-world]')
  if (!world) throw new Error('The actual engine world was not rendered')
  const before = world.getAttribute('transform')
  fireEvent.click(screen.getByRole('button', { name: en.zoomIn }))
  await waitFor(() => {
    expect(world.getAttribute('transform')).not.toBe(before)
  })
  const zoomed = world.getAttribute('transform')
  f.rerender(<MindMap {...f.props} goals={f.props.goals.map(row => ({ ...row, name: `Updated ${row.name}` }))} />)
  await act(async () => {
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        resolve()
      })
    })
  })
  expect(world.getAttribute('transform')).toBe(zoomed)
})

it('selects a real native node with its normal pointer gesture', () => {
  const f = fixture()
  fireEvent.pointerDown(node(f.container, 'second'), { button: 0, pointerId: 1, clientX: 100, clientY: 100 })
  fireEvent.pointerUp(node(f.container, 'second'), { button: 0, pointerId: 1, clientX: 100, clientY: 100 })
  expect(f.props.onSelect).toHaveBeenCalledWith('second')
})

it('pans with the original right-button gesture, suppresses its context menu and releases native observers', async () => {
  const observe = vi.spyOn(ResizeObserver.prototype, 'observe'),
    disconnect = vi.spyOn(ResizeObserver.prototype, 'disconnect'),
    f = fixture(),
    target = node(f.container, 'second'),
    canvas = screen.getByRole('application')
  const world = f.container.querySelector('[data-frame-world]'),
    before = world?.getAttribute('transform')
  fireEvent.pointerDown(target, { button: 2, buttons: 2, pointerId: 1, clientX: 100, clientY: 100 })
  fireEvent.pointerMove(canvas, { button: 2, buttons: 2, pointerId: 1, clientX: 130, clientY: 130 })
  fireEvent.pointerMove(canvas, { button: 2, buttons: 2, pointerId: 1, clientX: 160, clientY: 160 })
  fireEvent.contextMenu(target, { button: 2, clientX: 160, clientY: 160 })
  fireEvent.pointerUp(canvas, { button: 2, buttons: 0, pointerId: 1, clientX: 130, clientY: 130 })
  expect(screen.queryByRole('menu')).toBeNull()
  await waitFor(() => {
    expect(world?.getAttribute('transform')).not.toBe(before)
  })
  const acquired = new Set(observe.mock.contexts)
  expect(acquired.size).toBeGreaterThan(0)
  f.unmount()
  const released = new Set(disconnect.mock.contexts)
  for (const observer of acquired) expect(released.has(observer)).toBe(true)
})

it('keeps the external newly created goal selected when authoritative records replace the frame', () => {
  const f = fixture([goal('first'), goal('a', 'first')])
  f.rerender(<MindMap {...f.props} goals={[...f.props.goals, goal('second'), goal('b', 'second')]} selectedId="second" />)
  expect(f.props.onSelect).not.toHaveBeenCalled()
  expect(f.container.querySelector(`[data-mind-fold="${goalMindCellId('second')}"]`)).not.toBeNull()
})
