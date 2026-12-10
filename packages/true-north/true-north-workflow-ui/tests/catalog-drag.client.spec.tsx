// @vitest-environment jsdom
/** Catalog drops use the native viewport transform and retain authored graph and confirmation semantics. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { Canvas } from '../src/client/Canvas.tsx'
import { addCatalogNode, CATALOG_NODE_MIME, readCatalogDrag } from '../src/client/catalog-drag.ts'
import { definitionNodeCellId } from '../src/client/canvas-adapter.ts'
import { emptyGraph } from '../src/client/editor-model.ts'
import { en } from '../src/client/locales.ts'
import type {} from '../src/client/index.ts'

const command = brandString<W.WorkflowContributionId>('test.read'),
  review = brandString<W.WorkflowContributionId>('test.review')
const ready = brandString<W.WorkflowContributionId>('test.ready')
const catalog: W.WorkflowCatalogSnapshot = {
  events: { [ready]: { payloadSchema: {} } },
  commands: { [command]: { inputSchema: {}, readOnly: true }, 'test.unsafe': { inputSchema: {} } },
  workspaces: {
    [review]: { inputSchema: {}, producesCommand: command },
    'test.unavailable': { inputSchema: {}, producesCommand: brandString<W.WorkflowContributionId>('test.missing') },
  },
  templates: {},
  resources: {},
}
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(900)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(100, 60, 900, 600))
  vi.spyOn(SVGElement.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(100, 60, 900, 600))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function fixture(disabled = false, graph = emptyGraph()) {
  const add = vi.fn<Parameters<typeof Canvas>[0]['add']>()
  const checkConnection = vi.fn<Parameters<typeof Canvas>[0]['checkConnection']>(async () => ({ ok: true, value: null }))
  const props: Parameters<typeof Canvas>[0] = {
    graph,
    catalog,
    selected: 'start',
    select: vi.fn(),
    change: vi.fn(),
    checkConnection,
    add,
    t: makeTranslate(en),
    label: (_key, fallback) => fallback,
    disabled,
  }
  const view = render(<Canvas {...props} />)
  const canvas = screen.getByRole('region', { name: en.graph })
  const application = screen.getByRole('application')
  // jsdom omits SVG pointer capture, but the actual engine owns all gestures and transforms.
  Object.defineProperty(application, 'setPointerCapture', { configurable: true, value: vi.fn() })
  Object.defineProperty(application, 'hasPointerCapture', { configurable: true, value: () => true })
  const world = view.container.querySelector('[data-frame-world]')
  if (!world) throw new Error('The actual FrameCanvas world did not mount')
  function transform(): [number, number, number] {
    const value = world?.getAttribute('transform') ?? ''
    const numbers = value.match(/-?[\d.]+/g)?.map(Number)
    if (!numbers || numbers.length < 3) throw new Error(`Missing original camera transform: ${value}`)
    const zoom = numbers[0] ?? 1
    return [(numbers[1] ?? 0) * zoom, (numbers[2] ?? 0) * zoom, zoom]
  }
  return { ...view, canvas, application, add, checkConnection, props, transform }
}

function drop(canvas: HTMLElement, value: string, type = CATALOG_NODE_MIME): void {
  const event = new MouseEvent('drop', { bubbles: true, cancelable: true, clientX: 420, clientY: 260 })
  Object.defineProperty(event, 'dataTransfer', { value: { types: [type], getData: () => value } })
  fireEvent(canvas, event)
}

it('converts actual client coordinates after native pan and zoom before inserting', async () => {
  const { canvas, application, add, transform } = fixture()
  const before = transform()
  fireEvent.click(screen.getByRole('button', { name: en.zoomIn }))
  fireEvent.pointerDown(application, { button: 2, buttons: 2, pointerId: 1, clientX: 200, clientY: 160 })
  fireEvent.pointerMove(application, { button: 2, buttons: 2, pointerId: 1, clientX: 250, clientY: 200 })
  fireEvent.pointerUp(application, { button: 2, buttons: 0, pointerId: 1, clientX: 250, clientY: 200 })
  await waitFor(() => { expect(transform()).not.toEqual(before) })
  const [x, y, zoom] = transform()
  await act(async () => { drop(canvas, JSON.stringify({ kind: 'command', contributionId: command })) })
  expect(add).toHaveBeenLastCalledWith({ kind: 'command', contributionId: command }, expect.any(Object))
  const position = add.mock.calls.at(-1)?.[1]
  expect(position?.x).toBeCloseTo((420 - 100 - x) / zoom)
  expect(position?.y).toBeCloseTo((260 - 60 - y) / zoom)
})

it('rejects unrelated drag types, malformed or stale primitives and capabilities without an inverse', () => {
  const { canvas, add } = fixture()
  for (const value of [
    'not json',
    'null',
    JSON.stringify({ kind: 'command', contributionId: 'test.unsafe' }),
    JSON.stringify({ kind: 'workspace', contributionId: 'test.unavailable' }),
    JSON.stringify({ kind: 'event', contributionId: 'test.missing' }),
    JSON.stringify({ kind: 'command', contributionId: command, config: { dangerous: true } }),
  ])
    drop(canvas, value)
  drop(canvas, JSON.stringify({ kind: 'command', contributionId: command }), 'text/plain')
  expect(add).not.toHaveBeenCalled()
  expect(
    readCatalogDrag(JSON.stringify({ kind: 'command', contributionId: command }), { ...catalog, commands: {} }),
  ).toBeNull()
})

it('rejects drops while authoring is locked', () => {
  const { canvas, add } = fixture(true)
  drop(canvas, JSON.stringify({ kind: 'event', contributionId: ready }))
  expect(add).not.toHaveBeenCalled()
})

it('admits only the catalog drag format as a copy target', () => {
  const { canvas } = fixture()
  function over(type: string) {
    const transfer = { types: [type], dropEffect: 'none' }
    const event = new Event('dragover', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'dataTransfer', { value: transfer })
    fireEvent(canvas, event)
    return { event, transfer }
  }
  const foreign = over('Files')
  expect(foreign.event.defaultPrevented).toBe(false)
  expect(foreign.transfer.dropEffect).toBe('none')
  const palette = over(CATALOG_NODE_MIME)
  expect(palette.event.defaultPrevented).toBe(true)
  expect(palette.transfer.dropEffect).toBe('copy')
})

it('places a confirmation and its paired action without moving existing positions or losing reviewed bindings', () => {
  const graph = addCatalogNode(emptyGraph(), { kind: 'command', contributionId: command }, catalog, { x: 700, y: 900 })
  const next = addCatalogNode(graph, { kind: 'workspace', contributionId: review }, catalog, { x: -80, y: 45 })
  expect(next.layout?.positions).toMatchObject({
    step1: { x: 700, y: 900 },
    step2: { x: -80, y: 45 },
    step3: { x: 200, y: 45 },
  })
  expect(next.nodes.slice(1).map(node => [node.key, node.kind, node.contributionId])).toEqual([
    ['step2', 'workspace', review],
    ['step3', 'command', command],
  ])
  expect(next.edges).toContainEqual(expect.objectContaining({ from: 'step2', to: 'step3' }))
  expect(next.bindings).toContainEqual({ from: 'nodes.step2.output', to: 'nodes.step3.input' })
  expect(graph.layout?.positions?.step1).toEqual({ x: 700, y: 900 })
})

it('replaces the start event at the drop point and clears only bindings tied to its former payload', () => {
  const graph = addCatalogNode(emptyGraph(), { kind: 'command', contributionId: command }, catalog, { x: 300, y: 400 })
  graph.bindings = [
    { from: 'event.payload.old', to: 'nodes.step1.input.old' },
    { from: 'nodes.earlier.output', to: 'nodes.step1.input' },
  ]
  const next = addCatalogNode(graph, { kind: 'event', contributionId: ready }, catalog, { x: 25, y: -70 })
  expect(next.start).toEqual({ eventContributionId: ready })
  expect(next.layout?.positions).toMatchObject({ start: { x: 25, y: -70 }, step1: { x: 300, y: 400 } })
  expect(next.bindings).toEqual([graph.bindings[1]])
  expect(next.nodes).toBe(graph.nodes)
  expect(next.edges).toBe(graph.edges)
})

function graphForConnection(): W.WorkflowDefinitionGraph {
  const graph = addCatalogNode(emptyGraph(), { kind: 'command', contributionId: command }, catalog)
  return { ...graph, edges: [] }
}
function connectGesture(f: ReturnType<typeof fixture>): void {
  const start = f.container.querySelector(`[data-cell-id="${definitionNodeCellId('start')}"]`)
  const target = f.container.querySelector(`[data-cell-id="${definitionNodeCellId('step1')}"]`)
  if (!start || !target) throw new Error('The original engine nodes did not mount')
  fireEvent.pointerEnter(start)
  const output = f.container.querySelector(`[data-port-node-id="${definitionNodeCellId('start')}"] [data-port-id="out"]`)
  if (!output) throw new Error('The original output port is unavailable')
  fireEvent.pointerDown(output, { button: 0, pointerId: 2 })
  fireEvent.pointerEnter(target)
  const input = f.container.querySelector(`[data-port-node-id="${definitionNodeCellId('step1')}"] [data-port-id="in"]`)
  if (!input) throw new Error('The original input port is unavailable')
  fireEvent.pointerDown(input, { button: 0, pointerId: 2 })
}

it('reviews an actual native port connection before changing the authored graph', async () => {
  const f = fixture(false, graphForConnection())
  connectGesture(f)
  await waitFor(() => { expect(f.props.change).toHaveBeenCalledOnce() })
  expect(f.checkConnection).toHaveBeenCalledWith(f.props.graph, 'start', 'step1')
  const next = vi.mocked(f.props.change).mock.calls[0]?.[0]
  expect(next?.edges).toEqual([expect.objectContaining({ from: 'start', to: 'step1' })])
  expect(next?.nodes).toEqual(f.props.graph.nodes)
  expect(next?.bindings).toBe(f.props.graph.bindings)
})

it('leaves the graph unchanged and localizes a rejected connection', async () => {
  const f = fixture(false, graphForConnection())
  f.checkConnection.mockResolvedValue({ ok: true, value: 'invalid-workspace-pair' })
  connectGesture(f)
  await waitFor(() => { expect(screen.getByText(en['issue.invalid-workspace-pair']).getAttribute('role')).toBe('alert') })
  expect(f.props.change).not.toHaveBeenCalled()
})

it('reports a failed connection read without applying its candidate graph', async () => {
  const f = fixture(false, graphForConnection())
  f.checkConnection.mockRejectedValue(new Error('Transport unavailable'))
  connectGesture(f)
  await waitFor(() => { expect(screen.getByText(en.canvasRejected).getAttribute('role')).toBe('alert') })
  expect(f.props.change).not.toHaveBeenCalled()
})

it('discards a connection result after an authoritative graph refresh', async () => {
  const f = fixture(false, graphForConnection())
  const checked = Promise.withResolvers<Awaited<ReturnType<typeof f.props.checkConnection>>>()
  f.checkConnection.mockReturnValue(checked.promise)
  connectGesture(f)
  await waitFor(() => { expect(f.checkConnection).toHaveBeenCalledOnce() })
  f.rerender(<Canvas {...f.props} graph={{ ...f.props.graph, start: { eventContributionId: ready } }} />)
  await act(async () => { checked.resolve({ ok: true, value: null }); await checked.promise })
  expect(f.props.change).not.toHaveBeenCalled()
  expect(screen.getByText(en.canvasChanged).getAttribute('role')).toBe('alert')
})

it('discards a connection result after its owning canvas unmounts', async () => {
  const f = fixture(false, graphForConnection())
  const checked = Promise.withResolvers<Awaited<ReturnType<typeof f.props.checkConnection>>>()
  f.checkConnection.mockReturnValue(checked.promise)
  connectGesture(f)
  await waitFor(() => { expect(f.checkConnection).toHaveBeenCalledOnce() })
  f.unmount()
  await act(async () => { checked.resolve({ ok: true, value: null }); await checked.promise })
  expect(f.props.change).not.toHaveBeenCalled()
})

it('keeps the native camera and canvas instance when labels or the selected step refresh', async () => {
  const f = fixture(false, graphForConnection())
  fireEvent.click(screen.getByRole('button', { name: en.zoomIn }))
  await waitFor(() => { expect(f.transform()[2]).toBeCloseTo(1.1) })
  const zoomed = f.transform()
  f.rerender(<Canvas {...f.props} selected="step1" graph={{ ...f.props.graph, start: { eventContributionId: ready } }} />)
  await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() =>{  resolve() })) })
  expect(screen.getByRole('application')).toBe(f.application)
  expect(f.transform()).toEqual(zoomed)
  expect(f.container.querySelector(`[data-port-node-id="${definitionNodeCellId('step1')}"] [data-port-id="in"]`)).not.toBeNull()
})

it('routes automatic layout through the original native engine and preserves business data', async () => {
  const f = fixture(false, graphForConnection())
  fireEvent.click(screen.getByRole('button', { name: en.autoLayout }))
  await waitFor(() => { expect(f.props.change).toHaveBeenCalledOnce() })
  const next = vi.mocked(f.props.change).mock.calls[0]?.[0]
  expect(next?.nodes).toEqual(f.props.graph.nodes)
  expect(next?.bindings).toBe(f.props.graph.bindings)
  expect(next?.start).toBe(f.props.graph.start)
  expect(Object.keys(next?.layout?.positions ?? {})).toEqual(['start', 'step1'])
  expect(f.checkConnection).not.toHaveBeenCalled()
})

it('keeps the newly added external selection when the controlled frame replaces its graph', () => {
  const f = fixture()
  const next = graphForConnection()
  f.rerender(<Canvas {...f.props} graph={next} selected="step1" />)
  expect(f.props.select).not.toHaveBeenCalled()
  expect(f.container.querySelector(`[data-port-node-id="${definitionNodeCellId('step1')}"] [data-port-id="in"]`)).not.toBeNull()
})

it('synchronizes FrameCanvas light and dark appearance with document.body[data-ds-dark-theme]', async () => {
  document.body.removeAttribute('data-ds-dark-theme')
  const f = fixture()
  expect(f.application.getAttribute('data-board-appearance')).toBe('light')
  await act(async () => {
    document.body.setAttribute('data-ds-dark-theme', '')
    await Promise.resolve()
  })
  await waitFor(() => {
    expect(f.application.getAttribute('data-board-appearance')).toBe('dark')
  })
  document.body.removeAttribute('data-ds-dark-theme')
})
