// @vitest-environment jsdom
/** Window-wide native layout keeps independent panes and excludes painted DOM overlays. */
import { randomUUID } from 'node:crypto'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { DesktopBrowserCaptureResult, DesktopBrowserLeaseId } from '../src/types.ts'
import { electronFixture } from './electron-harness.client.ts'

function animationFrames() {
  const frames = new Map<number, FrameRequestCallback>(); let sequence = 0
  const request = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { frames.set(++sequence, callback); return sequence })
  const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => { frames.delete(id) })
  onTestFinished(() => { request.mockRestore(); cancel.mockRestore() })
  return {
    frames,
    async run(coordinator: { flush(): Promise<void> }) {
      const current = [...frames.values()]; frames.clear()
      for (const callback of current) callback(0)
      await coordinator.flush()
    },
  }
}
async function fixture() {
  const f = electronFixture(); onTestFinished(() => f.dispose())
  f.mount(); f.frame.loadUrl({ kind: 'https', url: 'https://example.test/', title: 'Example' }); await f.ready()
  return f
}
async function floatingPanes(display: string) {
  const f = await fixture(), root = document.createElement('div')
  root.style.display = display
  const cells = [document.createElement('div'), document.createElement('div')]
  const panels = cells.map((cell) => {
    cell.style.zIndex = '60'
    const panel = document.createElement('section'); panel.dataset.dockkitFloat = randomUUID()
    panel.getBoundingClientRect = () => new DOMRect(0, 0, 500, 400)
    cell.append(panel); root.append(cell)
    return panel
  })
  f.host.before(root); panels[0]!.append(f.host)
  const other = document.createElement('div'); other.getBoundingClientRect = () => new DOMRect(20, 20, 400, 300)
  panels[1]!.append(other); onTestFinished(() => { root.remove() })
  const lease = randomUUID() as DesktopBrowserLeaseId
  f.coordinator.register(lease, f.native, { admitted: vi.fn(), failed: vi.fn(), image: vi.fn() })
  f.coordinator.mount(lease, other)
  return { ...f, cells, lease }
}
async function fixedPane() {
  const f = await fixture(), panel = document.createElement('div'), layout = document.createElement('div')
  const cell = document.createElement('div'), float = document.createElement('section'), body = document.createElement('div')
  panel.style.overflowX = 'clip'; panel.style.overflowY = 'clip'
  panel.getBoundingClientRect = () => new DOMRect(704, 0, 576, 820)
  layout.style.display = 'grid'; cell.style.zIndex = '60'
  cell.getBoundingClientRect = () => new DOMRect(704, 0, 0, 0)
  float.style.position = 'fixed'; float.dataset.dockkitFloat = 'float'
  float.style.overflowX = 'hidden'; float.style.overflowY = 'hidden'
  float.getBoundingClientRect = () => new DOMRect(440, 286, 380, 300)
  body.style.overflowX = 'auto'; body.style.overflowY = 'auto'
  body.getBoundingClientRect = () => new DOMRect(440, 324, 380, 262)
  f.host.getBoundingClientRect = () => new DOMRect(440, 362, 380, 224)
  f.host.before(panel); panel.append(layout); layout.append(cell); cell.append(float); float.append(body); body.append(f.host)
  onTestFinished(() => { panel.remove() })
  return { ...f, panel, float, body }
}
it('presents multiple native panes and admits only the foreground one', async () => {
  const f = await fixture(), other = randomUUID() as DesktopBrowserLeaseId
  const host = document.createElement('div'); host.getBoundingClientRect = () => new DOMRect(500, 10, 400, 300)
  document.body.append(host); onTestFinished(() =>{  host.remove() })
  const admitted = vi.fn()
  f.coordinator.register(other, f.native, { admitted, failed: vi.fn(), image: vi.fn() })
  f.coordinator.mount(other, host)
  f.frame.setReadActive?.(true); await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].views.map(view => view.visible)).toEqual([true, true])
  f.coordinator.activate(other, true); await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].activeLease).toBe(other)
  expect(admitted).toHaveBeenLastCalledWith(true)
  host.hidden = true; await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].activeLease).toBe(f.reservation.lease)
})
it('hides an occluded native page before capturing a transient placeholder', async () => {
  const f = await fixture()
  const pending = Promise.withResolvers<DesktopBrowserCaptureResult>()
  f.bridge.capture.mockReturnValueOnce(pending.promise)
  const overlay = document.createElement('div'); overlay.dataset.nativeOverlay = 'true'
  overlay.style.zIndex = '20'; overlay.getBoundingClientRect = () => new DOMRect(20, 20, 100, 50)
  document.body.append(overlay); onTestFinished(() =>{  overlay.remove() })
  try {
    await f.coordinator.flush()
    expect(f.bridge.present.mock.lastCall?.[0].views[0]).toMatchObject({ visible: true, occluded: true })
    expect(f.bridge.capture).toHaveBeenCalledExactlyOnceWith(f.reservation.lease)
    pending.resolve({ status: 'captured', lease: f.reservation.lease, url: f.native.url, epoch: f.native.epoch,
      dataUrl: 'data:image/png;base64,cGl4ZWxz' })
  } finally { pending.resolve({ status: 'cancelled' }) }
  await vi.waitFor(() => { expect(f.host.querySelector('img')?.hidden).toBe(false) })
  overlay.remove(); await f.coordinator.flush()
  expect(f.host.querySelector('img')?.hidden).toBe(true)
  expect(f.bridge.present.mock.lastCall?.[0].views[0]?.occluded).toBe(false)
})
it('rejects capture results from a replaced document or an earlier occlusion', async () => {
  const f = await fixture(), pending = Promise.withResolvers<DesktopBrowserCaptureResult>()
  f.bridge.capture.mockReturnValueOnce(pending.promise)
  const overlay = document.createElement('div'); overlay.dataset.nativeOverlay = 'true'
  overlay.getBoundingClientRect = () => new DOMRect(20, 20, 100, 50)
  document.body.append(overlay); onTestFinished(() =>{  overlay.remove() })
  await f.coordinator.flush()
  const old = f.native
  f.emit({ epoch: old.epoch + 1, ready: false, loading: true })
  pending.resolve({ status: 'captured', lease: f.reservation.lease, url: old.url, epoch: old.epoch,
    dataUrl: 'data:image/png;base64,b2xk' })
  await pending.promise; await Promise.resolve()
  expect(f.host.querySelector('img')?.getAttribute('src')).toBeNull()
})
it('blocks native interaction throughout dragging and synchronizes bounds independently of occlusion', async () => {
  const f = await fixture()
  document.documentElement.dataset.dockkitPointer = 'resize'
  onTestFinished(() => { delete document.documentElement.dataset.dockkitPointer })
  await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].views[0]?.interactionBlocked).toBe(true)
  f.host.getBoundingClientRect = () => new DOMRect(35.5, 10.25, 300.5, 200.75)
  await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].views[0]?.bounds).toEqual({ x: 35.5, y: 10.25, width: 300.5, height: 200.75 })
  delete document.documentElement.dataset.dockkitPointer
  await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].views[0]?.interactionBlocked).toBe(false)
})
it('ignores a containing floating pane and overlays below the native stage', async () => {
  const f = await fixture(), float = document.createElement('div')
  float.dataset.dockkitFloat = 'float1'; float.style.zIndex = '10'; float.getBoundingClientRect = () => new DOMRect(0, 0, 500, 400)
  f.host.before(float); float.append(f.host)
  onTestFinished(() => { float.remove() })
  const overlay = document.createElement('div'); overlay.dataset.nativeOverlay = 'true'; overlay.style.zIndex = '1'
  overlay.getBoundingClientRect = () => new DOMRect(20, 20, 100, 50)
  document.body.append(overlay); onTestFinished(() =>{  overlay.remove() })
  await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].views[0]?.occluded).toBe(false)
  overlay.style.zIndex = '20'; await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].views[0]?.occluded).toBe(true)
})
it('contains presentation rejection, withdraws read admission and requests a hidden layout', async () => {
  const f = await fixture()
  const report = vi.spyOn(console, 'error').mockImplementation(() => {}); onTestFinished(() =>{  report.mockRestore() })
  f.bridge.present.mockRejectedValueOnce(new Error('layout failed'))
  f.host.getBoundingClientRect = () => new DOMRect(30, 10, 400, 300)
  await f.coordinator.flush()
  expect(f.frame.getSnapshot().error).toBeDefined()
  expect(f.bridge.present.mock.lastCall?.[0].views[0]).toMatchObject({ visible: false, interactionBlocked: true })
  expect(report).toHaveBeenCalled()
})
it('tracks resize and motion callbacks to settlement and removes every observer', async () => {
  const callbacks: ResizeObserverCallback[] = []
  const observer = { observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() }
  vi.stubGlobal('ResizeObserver', class { constructor(callback: ResizeObserverCallback) { callbacks.push(callback) }
    observe = observer.observe; unobserve = observer.unobserve; disconnect = observer.disconnect
  })
  onTestFinished(() => { vi.unstubAllGlobals() })
  const animation = animationFrames(), frames = animation.frames
  const f = await fixture()
  const run = () => animation.run(f.coordinator)
  await run()
  const overlay = document.createElement('div'); overlay.dataset.nativeOverlay = 'true'
  overlay.getBoundingClientRect = () => new DOMRect(20, 20, 100, 50)
  document.body.append(overlay); onTestFinished(() => { overlay.remove() })
  await f.coordinator.flush()
  callbacks[0]!([], observer)
  const event = (type: string, fields: object = {}) => overlay.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), fields))
  event('transitionrun', { propertyName: 'opacity' }); event('transitionrun', { propertyName: 'transform' })
  await run(); expect(frames.size).toBe(1)
  event('transitionend', { propertyName: 'opacity' }); await run(); expect(frames.size).toBe(1)
  event('transitioncancel', { propertyName: 'transform' }); await run(); expect(frames.size).toBe(0)
  event('animationstart', { animationName: 'spring' }); await run(); expect(frames.size).toBe(1)
  event('animationend', { animationName: 'spring' }); await run(); expect(frames.size).toBe(0)
  event('animationstart', { animationName: 'removed' }); overlay.remove()
  event('animationcancel', { animationName: 'removed' })
  await f.coordinator.flush()
  await f.dispose()
  expect(observer.disconnect).toHaveBeenCalledOnce()
  expect(observer.unobserve).toHaveBeenCalledWith(overlay)
  expect(frames.size).toBe(0)
  await f.coordinator.flush()
})
it.each(['hidden', 'inert', 'aria', 'display', 'visibility', 'collapse', 'opacity'])('hides a native stage with a %s ancestor', async (mode) => {
  const f = await fixture(), parent = document.createElement('div')
  f.host.before(parent); parent.append(f.host); onTestFinished(() => { parent.remove() })
  if (mode === 'hidden') parent.hidden = true
  if (mode === 'inert') parent.inert = true
  if (mode === 'aria') parent.setAttribute('aria-hidden', 'true')
  if (mode === 'display') parent.style.display = 'none'
  if (mode === 'visibility') parent.style.visibility = 'hidden'
  if (mode === 'collapse') parent.style.visibility = 'collapse'
  if (mode === 'opacity') parent.style.opacity = '0'
  await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].views[0]).toMatchObject({ visible: false, bounds: null })
})
it('captures a document becoming ready behind an unchanged overlay and preserves safe background on failures', async () => {
  const f = await fixture(), report = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => { report.mockRestore() })
  f.emit({ ready: false, loading: true })
  const overlay = document.createElement('div'); overlay.dataset.nativeOverlay = 'true'; overlay.style.opacity = '0.5'
  overlay.style.transform = 'translateX(0px)'; overlay.getBoundingClientRect = () => new DOMRect(20, 20, 100, 50)
  f.host.append(overlay)
  await f.coordinator.flush(); expect(f.bridge.capture).not.toHaveBeenCalled()
  document.body.append(overlay); onTestFinished(() => { overlay.remove() })
  await f.coordinator.flush(); expect(f.bridge.capture).not.toHaveBeenCalled()
  f.bridge.capture.mockRejectedValueOnce(new Error('capture unavailable'))
  f.emit({ ready: true, loading: false }); await f.coordinator.flush()
  await vi.waitFor(() => { expect(report).toHaveBeenCalledWith('Desktop browser placeholder capture failed', expect.any(Error)) })
  expect(f.host.querySelector('img')?.hidden).toBe(true)
})
it('ignores unrelated animations and stops following an animating overlay removed from the document', async () => {
  const animation = animationFrames(), frames = animation.frames
  const f = await fixture()
  const run = () => animation.run(f.coordinator)
  await run()
  document.dispatchEvent(new Event('animationstart', { bubbles: true }))
  const unrelated = document.createElement('span'); document.body.append(unrelated)
  onTestFinished(() => { unrelated.remove() })
  unrelated.dispatchEvent(Object.assign(new Event('transitionrun', { bubbles: true }), { propertyName: 'opacity' }))
  await Promise.resolve(); await run(); expect(frames.size).toBe(0)
  f.host.dispatchEvent(Object.assign(new Event('transitionrun', { bubbles: true }), { propertyName: 'width' }))
  await run(); expect(frames.size).toBe(1)
  f.host.dispatchEvent(Object.assign(new Event('transitionend', { bubbles: true }), { propertyName: 'width' }))
  await vi.waitFor(async () => { await run(); expect(frames.size).toBe(0) })
  const overlay = document.createElement('div'); overlay.dataset.nativeOverlay = 'true'
  overlay.getBoundingClientRect = () => new DOMRect(20, 20, 100, 50)
  document.body.append(overlay); onTestFinished(() => { overlay.remove() })
  overlay.dispatchEvent(Object.assign(new Event('animationstart', { bubbles: true }), { animationName: 'fade' }))
  await run(); expect(frames.size).toBe(1)
  overlay.remove()
  await vi.waitFor(async () => { await run(); expect(frames.size).toBe(0) })
})
it('orders sibling native stages inside a shared stacking context and preserves their CSS coordinates', async () => {
  const f = await fixture(), root = document.createElement('div'), other = document.createElement('div')
  root.style.zIndex = '3'; root.style.position = 'relative'
  f.host.before(root); root.append(f.host, other); onTestFinished(() => { root.remove() })
  other.style.transform = 'translateX(0)'; other.getBoundingClientRect = () => new DOMRect(500, 20, 300, 200)
  const lease = randomUUID() as DesktopBrowserLeaseId
  f.coordinator.register(lease, f.native, { admitted: vi.fn(), failed: vi.fn(), image: vi.fn() })
  f.coordinator.mount(lease, other)
  await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].views.map(view => view.lease)).toEqual([f.reservation.lease, lease])
  await f.coordinator.remove(lease)
  expect(other.dataset.sidebarBrowserLease).toBeUndefined()
})
it('reports an unconfirmed hide failure rather than treating the native page as safe', async () => {
  const f = await fixture(), report = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => { report.mockRestore() })
  f.bridge.present.mockRejectedValueOnce(new Error('present failed')).mockRejectedValueOnce(new Error('hide failed'))
  f.host.getBoundingClientRect = () => new DOMRect(100, 20, 300, 200)
  await f.coordinator.flush()
  expect(report).toHaveBeenCalledWith('Desktop browser presentation could not be hidden', expect.any(Error))
})
it('requires a committed stage and ignores cleanup from a retired physical mount', async () => {
  const f = electronFixture(); onTestFinished(() => f.dispose())
  expect(() => f.presentation.mount('missing-stage')).toThrow('not mounted')
  const old = f.mount()
  f.mount(); old()
  f.frame.loadUrl({ kind: 'https', url: 'https://example.test/', title: 'Example' }); await f.ready()
  expect(f.host.dataset.sidebarBrowserLease).toBe(f.reservation.lease)
})
it.each([
  new DOMRect(-1, 10, 400, 300), new DOMRect(10, -1, 400, 300),
  new DOMRect(900, 10, 400, 300), new DOMRect(10, 700, 400, 300),
])('hides a stage outside the window viewport instead of changing the webpage viewport', async (rect) => {
  const f = await fixture(); f.host.getBoundingClientRect = () => rect
  await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].views[0]).toMatchObject({ visible: false, bounds: null, occluded: true })
})
it('keeps a flush stage visible at fractional zoom and hides real overflow', async () => {
  const f = await fixture(), parent = document.createElement('div')
  vi.stubGlobal('visualViewport', { width: 1149.6, height: 709.6 })
  onTestFinished(() => { vi.unstubAllGlobals(); parent.remove() })
  parent.style.overflowX = 'hidden'; parent.style.overflowY = 'hidden'
  parent.getBoundingClientRect = () => new DOMRect(0, 0, 1149.6, 709.6)
  f.host.before(parent); parent.append(f.host)
  f.host.getBoundingClientRect = () => new DOMRect(700, 80, 449.60001, 629.60004)
  await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].views[0]).toMatchObject({ visible: true, occluded: false })
  f.host.getBoundingClientRect = () => new DOMRect(700, 80, 450, 630)
  await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].views[0]).toMatchObject({ visible: false, bounds: null })
})
it.each(['x', 'y'])('hides native paint clipped by a scrolling ancestor on axis %s', async (axis) => {
  const f = await fixture(), parent = document.createElement('div')
  f.host.before(parent); parent.append(f.host); onTestFinished(() => { parent.remove() })
  parent.style[axis === 'x' ? 'overflowX' : 'overflowY'] = 'auto'
  parent.getBoundingClientRect = () => new DOMRect(0, 0, axis === 'x' ? 200 : 500, axis === 'y' ? 200 : 500)
  await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].views[0]).toMatchObject({ visible: false, occluded: true })
  parent.getBoundingClientRect = () => new DOMRect(0, 0, 500, 500)
  await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].views[0]).toMatchObject({ visible: true, occluded: false })
})
it('ignores late observations for a released surface and never revives its native presentation', async () => {
  const f = await fixture(), lease = f.reservation.lease
  await f.frame.dispose()
  const count = f.bridge.present.mock.calls.length
  f.coordinator.observe(lease, f.native); f.coordinator.activate(lease, true); f.coordinator.mount(lease, f.host)
  await f.coordinator.remove(lease)
  expect(f.bridge.present).toHaveBeenCalledTimes(count)
})
it('keeps native paint inside overflow ancestors with visible borders', async () => {
  const f = await fixture(), parent = document.createElement('div')
  parent.style.overflowX = 'hidden'; parent.style.overflowY = 'hidden'; parent.style.border = '2px solid black'
  parent.getBoundingClientRect = () => new DOMRect(8, 8, 404, 304)
  f.host.before(parent); parent.append(f.host); onTestFinished(() => { parent.remove() })
  await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].views[0]?.visible).toBe(true)
  f.host.getBoundingClientRect = () => new DOMRect(9, 9, 400, 300)
  await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].views[0]?.visible).toBe(false)
})
it('leaves a lower DOM overlay below a later stage in the same stacking context', async () => {
  const f = await fixture(), overlay = document.createElement('div')
  overlay.dataset.nativeOverlay = 'true'; overlay.getBoundingClientRect = () => new DOMRect(20, 20, 100, 50)
  f.host.before(overlay); onTestFinished(() => { overlay.remove() })
  await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].views[0]?.occluded).toBe(false)
})
it.each(['grid', 'flex'])('raises overlapping %s panes by CSS order without reordering their DOM', async (display) => {
  const f = await floatingPanes(display), [first, second] = f.cells
  first!.style.order = '2'; second!.style.order = '1'
  await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].views).toMatchObject([
    { lease: f.lease, order: 0, occluded: true }, { lease: f.reservation.lease, order: 1, occluded: false },
  ])
  first!.style.order = '1'; second!.style.order = '2'
  await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].views).toMatchObject([
    { lease: f.reservation.lease, order: 0, occluded: true }, { lease: f.lease, order: 1, occluded: false },
  ])
  expect(first!.nextElementSibling).toBe(second)
})
it.each(['grid', 'flex', 'block'])('uses DOM paint order for %s siblings with default or inapplicable CSS order', async (display) => {
  const f = await floatingPanes(display), [first, second] = f.cells
  if (display === 'block') { first!.style.order = '2'; second!.style.order = '1' }
  await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].views).toMatchObject([
    { lease: f.reservation.lease, order: 0, occluded: true }, { lease: f.lease, order: 1, occluded: false },
  ])
})
it('shows a viewport-fixed float outside its Sidebar overflow clip while retaining internal scroll clipping', async () => {
  const f = await fixedPane()
  f.panel.style.position = 'relative'; f.panel.style.opacity = '0.5'; f.panel.style.zIndex = '10'
  await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].views[0]).toMatchObject({ visible: true, occluded: false,
    bounds: { x: 440, y: 362, width: 380, height: 224 } })
  f.body.getBoundingClientRect = () => new DOMRect(500, 324, 320, 262)
  await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].views[0]).toMatchObject({ visible: false, bounds: null })
})
it.each(['transform', 'filter', 'perspective', 'layout', 'will-change'])('clips a fixed page at its %s containing block', async (property) => {
  const f = await fixedPane()
  if (property === 'transform') f.panel.style.transform = 'translateX(0px)'
  if (property === 'filter') f.panel.style.filter = 'blur(0px)'
  if (property === 'perspective') f.panel.style.perspective = '100px'
  if (property === 'layout') f.panel.style.contain = 'layout'
  if (property === 'will-change') f.panel.style.willChange = 'opacity, transform'
  await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].views[0]).toMatchObject({ visible: false, bounds: null })
})
it.each(['paint', 'content', 'strict'])('respects %s containment even when overflow is visible', async (contain) => {
  const f = await fixedPane()
  f.panel.style.overflowX = 'visible'; f.panel.style.overflowY = 'visible'; f.panel.style.contain = contain
  await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].views[0]).toMatchObject({ visible: false, bounds: null })
})
it('applies the clip of a transformed fixed ancestor before escaping its outside overflow', async () => {
  const f = await fixedPane()
  f.body.style.position = 'fixed'; f.body.style.overflowX = 'visible'; f.body.style.overflowY = 'visible'
  f.float.style.transform = 'translateX(0px)'
  f.host.getBoundingClientRect = () => new DOMRect(430, 362, 380, 224)
  await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].views[0]).toMatchObject({ visible: false, bounds: null })
})
