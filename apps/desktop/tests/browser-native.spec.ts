/** Native view presentation, navigation, extraction ownership, and capture completion. */
import type {
  BrowserReaderId, DesktopBrowserLeaseId, DesktopBrowserPresentation, DesktopBrowserState,
} from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { DesktopBrowserGuests } from '../src/browser-guests.ts'
import { nativeBrowserFixture } from './browser-native.harness.ts'
import { DESKTOP_IPC } from '../src/ipc.ts'

const native = vi.hoisted(() => ({
  create: vi.fn<(options: { webPreferences: object }) => object>(), fromPartition: vi.fn<(partition: string) => object>(),
}))
vi.mock('electron', () => ({
  app: { isPackaged: true, userAgentFallback: 'Chrome/152.0.7977.130 Electron/44.7.0' },
  session: { fromPartition: native.fromPartition },
  WebContentsView: function (options: { webPreferences: object }) { return native.create(options) },
}))
afterEach(() => { vi.clearAllMocks() })
function row(lease: DesktopBrowserLeaseId, overrides: Partial<DesktopBrowserPresentation> = {}): DesktopBrowserPresentation {
  return { lease, bounds: { x: 10, y: 20, width: 600, height: 400 }, visible: true, occluded: false,
    interactionBlocked: false, order: 0, ...overrides }
}
function fixture() {
  const h = nativeBrowserFixture(), registry = new DesktopBrowserGuests(() => 'http://127.0.0.1:8123')
  let blocked = false
  native.fromPartition.mockReturnValue(h.session); native.create.mockImplementation(h.create)
  const releaseInput = vi.fn(), attachInput = vi.fn(() => releaseInput)
  registry.bind(h.nativeWindow, attachInput, () => blocked)
  onTestFinished(() => registry.dispose())
  const reservation = registry.acquire(h.owner), view = h.views[0]!, guest = view.webContents
  return { ...h, registry, reservation, view, guest, attachInput, releaseInput,
    block(value: boolean) { blocked = value; h.window.emit('dsh-native-occlusion-changed') } }
}

it('creates a hidden native page with fixed preferences and a private persistent Session', () => {
  const f = fixture()
  expect(f.view.setVisible).toHaveBeenCalledExactlyOnceWith(false)
  expect(f.window.contentView.addChildView).not.toHaveBeenCalled()
  expect(f.attachInput).toHaveBeenCalledExactlyOnceWith(f.guest, f.reservation.lease)
  expect(native.fromPartition).toHaveBeenCalledExactlyOnceWith('persist:embedded-browser')
  expect(native.create).toHaveBeenCalledWith({ webPreferences: {
    session: f.session, nodeIntegration: false, nodeIntegrationInWorker: false, nodeIntegrationInSubFrames: false,
    contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false,
    webviewTag: false, plugins: false, navigateOnDragDrop: false, disableDialogs: true, devTools: false,
  } })
  expect(f.reservation).not.toHaveProperty('partition')
})

it('converts CSS pixels inward at the owner zoom and stays below native overlays', () => {
  const f = fixture(), overlay = {}
  f.window.contentView.addChildView(overlay)
  f.contents.zoom = 1.25
  f.registry.present(f.owner, { revision: 0, activeLease: f.reservation.lease, views: [row(f.reservation.lease,
    { bounds: { x: 10.2, y: 10.2, width: 100.6, height: 100.6 } })] })
  expect(f.view.setBounds).toHaveBeenLastCalledWith({ x: 13, y: 13, width: 125, height: 125 })
  expect(f.view.setVisible).toHaveBeenLastCalledWith(true)
  expect(f.window.contentView.children).toEqual([f.view, overlay])
  f.contents.zoom = 1
  f.contents.emit('zoom-changed')
  expect(f.view.setBounds).toHaveBeenLastCalledWith({ x: 11, y: 11, width: 99, height: 99 })
})

it('hides rectangles outside the native window instead of shrinking the page viewport', () => {
  const f = fixture()
  f.registry.present(f.owner, { revision: 0, activeLease: f.reservation.lease, views: [row(f.reservation.lease,
    { bounds: { x: -10, y: 10, width: 1000, height: 1000 } })] })
  expect(f.view.setVisible).toHaveBeenLastCalledWith(false)
  expect(f.view.setBounds).not.toHaveBeenCalled()
  f.registry.present(f.owner, { revision: 1, activeLease: f.reservation.lease, views: [row(f.reservation.lease,
    { bounds: { x: -0.1, y: 0.1, width: 900.2, height: 649.8 } })] })
  expect(f.view.setBounds).toHaveBeenLastCalledWith({ x: 0, y: 1, width: 900, height: 648 })
  expect(f.view.setVisible).toHaveBeenLastCalledWith(true)
})

it('hides retained pages for occlusion, window hiding, and native modal ownership', () => {
  const f = fixture()
  f.guest.navigate('https://www.zhihu.com/question/7')
  const present = (revision: number, overrides: Partial<DesktopBrowserPresentation> = {}) => {
    f.registry.present(f.owner, { revision, activeLease: f.reservation.lease, views: [row(f.reservation.lease, overrides)] })
  }
  present(1)
  f.block(true)
  expect(f.view.setVisible).toHaveBeenLastCalledWith(false)
  f.block(false)
  expect(f.view.setVisible).toHaveBeenLastCalledWith(true)
  f.window.hide()
  expect(f.view.setVisible).toHaveBeenLastCalledWith(false)
  f.window.show()
  expect(f.view.setVisible).toHaveBeenLastCalledWith(true)
  present(2, { occluded: true })
  expect(f.view.setVisible).toHaveBeenLastCalledWith(false)
  present(3, { interactionBlocked: true })
  expect(f.view.setVisible).toHaveBeenLastCalledWith(false)
  expect(f.guest.close).not.toHaveBeenCalled()
})

it('reports native focus and returns hidden page input to the owner without a blur loop', () => {
  const f = fixture()
  f.guest.navigate('https://www.zhihu.com/question/7')
  f.registry.present(f.owner, { revision: 0, activeLease: f.reservation.lease, views: [row(f.reservation.lease)] })
  f.guest.isFocused.mockReturnValue(true)
  f.guest.emit('focus')
  const latest = () => f.contents.send.mock.lastCall![1] as { state: DesktopBrowserState }
  expect(latest().state.focused).toBe(true)
  f.contents.focus.mockImplementation(() => { f.guest.isFocused.mockReturnValue(false); f.guest.emit('blur') })
  f.block(true)
  expect(f.contents.focus).toHaveBeenCalledOnce()
  expect(latest().state.focused).toBe(false)
  f.guest.emit('blur')
  expect(f.contents.focus).toHaveBeenCalledOnce()
})

it('rejects foreign leases and stale presentations while allowing a new page group to restart revisions', async () => {
  const f = fixture()
  f.registry.present(f.owner, { revision: 12, activeLease: f.reservation.lease, views: [row(f.reservation.lease)] })
  f.registry.present(f.owner, { revision: 11, activeLease: null, views: [] })
  expect(f.view.setVisible).toHaveBeenLastCalledWith(true)
  expect(() => { f.registry.present(f.owner, { revision: 13, activeLease: null,
    views: [row('foreign' as DesktopBrowserLeaseId)] }) }).toThrow('unavailable')
  await f.registry.release(f.owner, f.reservation.lease)
  f.registry.present(f.owner, { revision: 999, activeLease: null, views: [] })
  const next = f.registry.acquire(f.owner)
  f.registry.present(f.owner, { revision: 0, activeLease: next.lease, views: [row(next.lease)] })
  expect(f.views[1]!.setVisible).toHaveBeenLastCalledWith(true)
  expect(() => { f.registry.present(f.owner, { revision: 1, activeLease: f.reservation.lease,
    views: [row(f.reservation.lease)] }) }).toThrow('unavailable')
})

it('captures an occluded page without making it visible', async () => {
  const f = fixture()
  f.guest.navigate('https://www.zhihu.com/question/7')
  f.registry.present(f.owner, { revision: 0, activeLease: null, views: [row(f.reservation.lease, { occluded: true })] })
  f.view.setVisible.mockClear()
  expect(await f.registry.capture(f.owner, f.reservation.lease)).toMatchObject({ status: 'captured',
    lease: f.reservation.lease, url: f.guest.url, dataUrl: 'data:image/png;base64,cGl4ZWxz' })
  expect(f.guest.capturePage).toHaveBeenCalledExactlyOnceWith(undefined, { stayHidden: true })
  expect(f.view.setVisible).not.toHaveBeenCalled()
})

it.each(['occluded', 'interactionBlocked'] as const)('updates the viewport while %s without attaching or focusing the page', (reason) => {
  const f = fixture()
  const hidden: Partial<DesktopBrowserPresentation> = reason === 'occluded' ? { occluded: true } : { interactionBlocked: true }
  f.registry.present(f.owner, { revision: 0, activeLease: null, views: [row(f.reservation.lease, hidden)] })
  f.registry.present(f.owner, { revision: 1, activeLease: null, views: [row(f.reservation.lease,
    { ...hidden, bounds: { x: 20, y: 30, width: 500, height: 300 } })] })
  expect(f.view.setBounds).toHaveBeenLastCalledWith({ x: 20, y: 30, width: 500, height: 300 })
  f.contents.zoom = 1.5
  f.window.emit('resize')
  expect(f.view.setBounds).toHaveBeenLastCalledWith({ x: 30, y: 45, width: 750, height: 450 })
  expect(f.view.setVisible).toHaveBeenLastCalledWith(false)
  expect(f.window.contentView.addChildView).not.toHaveBeenCalled()
  expect(f.guest.focus).not.toHaveBeenCalled()
  expect(f.contents.focus).not.toHaveBeenCalled()
})

it('cancels captures on document replacement and never waits for capture pixels before closing', async () => {
  const f = fixture(), pixels = Promise.withResolvers<Awaited<ReturnType<typeof f.guest.capturePage>>>()
  f.guest.navigate('https://www.zhihu.com/question/7')
  f.guest.capturePage.mockImplementation(() => pixels.promise)
  const replaced = f.registry.capture(f.owner, f.reservation.lease)
  f.guest.navigate(f.guest.url)
  expect(await replaced).toEqual({ status: 'cancelled' })
  const closing = f.registry.capture(f.owner, f.reservation.lease)
  await f.registry.release(f.owner, f.reservation.lease)
  expect(await closing).toEqual({ status: 'cancelled' })
  expect(f.guest.close).toHaveBeenCalledOnce()
  pixels.resolve({ isEmpty: () => false, toDataURL: () => 'data:image/png;base64,bGF0ZQ==' })
})

it('returns typed empty and failed capture results without retries', async () => {
  const f = fixture(), report = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => { report.mockRestore() })
  expect(await f.registry.capture(f.owner, f.reservation.lease)).toEqual({ status: 'unavailable' })
  f.guest.navigate('https://www.zhihu.com/question/7')
  f.guest.capturePage.mockResolvedValueOnce({ isEmpty: () => true, toDataURL: () => '' })
  expect(await f.registry.capture(f.owner, f.reservation.lease)).toEqual({ status: 'failed', code: 'BROWSER_CAPTURE_EMPTY' })
  f.guest.capturePage.mockRejectedValueOnce(new Error('native capture failed'))
  expect(await f.registry.capture(f.owner, f.reservation.lease)).toEqual({ status: 'failed', code: 'BROWSER_CAPTURE_FAILED' })
  expect(f.guest.capturePage).toHaveBeenCalledTimes(2)
})

it('publishes ordered native state and ignores failures from superseded navigation commands', async () => {
  const f = fixture(), old = Promise.withResolvers<undefined>()
  f.guest.loadURL.mockImplementationOnce(() => old.promise)
  const first = f.registry.navigate(f.owner, f.reservation.lease, 'https://example.com/old')
  await f.registry.navigate(f.owner, f.reservation.lease, 'https://example.com/new')
  old.reject(new Error('old navigation failed'))
  await first
  const observations = f.contents.send.mock.calls.filter(([channel]) => channel === DESKTOP_IPC.browserStateChanged)
  const states = observations.map(([, payload]) => payload as { lease: DesktopBrowserLeaseId; state: DesktopBrowserState })
  expect(states.at(-1)?.state).toMatchObject({ url: 'https://example.com/new', error: null })
  expect(states.map(value => value.state.sequence)).toEqual(states.map((_value, index) => index + 1))
  await expect(f.registry.navigate(f.owner, f.reservation.lease, 'file:///private')).rejects.toMatchObject({ code: 'BROWSER_NAVIGATION_REFUSED' })
  await expect(f.registry.navigate(f.owner, f.reservation.lease, 'http://localhost:8123/private')).rejects.toMatchObject({ code: 'BROWSER_NAVIGATION_REFUSED' })
})

it('opens only direct HTTP popup tabs and denies privileged top-level navigation', () => {
  const f = fixture(), handler = f.guest.setWindowOpenHandler.mock.calls[0]![0]
  const popup = { url: 'https://example.com/popup', frameName: '', features: '', disposition: 'new-window' as const,
    referrer: { url: '', policy: 'no-referrer' as const } }
  expect(handler(popup)).toEqual({ action: 'deny' })
  expect(f.contents.send).toHaveBeenCalledExactlyOnceWith(DESKTOP_IPC.browserOpenRequested,
    { lease: f.reservation.lease, url: popup.url })
  handler({ ...popup, url: 'about:blank' })
  handler({ ...popup, postBody: { data: [], contentType: 'application/x-www-form-urlencoded' } })
  expect(f.contents.send).toHaveBeenCalledOnce()
  const refused = { isMainFrame: true, url: 'http://127.0.0.1:8123/private', preventDefault: vi.fn() }
  f.guest.emit('will-frame-navigate', refused)
  expect(refused.preventDefault).toHaveBeenCalledOnce()
})

it('revokes a pending read when native presentation becomes hidden', async () => {
  const f = fixture(), started = Promise.withResolvers<undefined>(), finish = Promise.withResolvers<undefined>()
  f.guest.navigate('https://www.zhihu.com/question/7')
  f.registry.present(f.owner, { revision: 0, activeLease: f.reservation.lease, views: [row(f.reservation.lease)] })
  const remove = f.registry.registerReader('test.reader' as BrowserReaderId,
    async () => { started.resolve(undefined); await finish.promise; return 'old page' })
  onTestFinished(remove)
  const read = f.registry.read(f.owner, { id: 'read', reader: 'test.reader', lease: f.reservation.lease,
    expected: f.registry.describeReadTarget(f.owner, f.reservation.lease), input: {} })
  await started.promise
  try { f.block(true) } finally { finish.resolve(undefined) }
  expect(await read).toEqual({ status: 'cancelled' })
})

it('releases input, native views, owner observers, and Session observers on disposal', async () => {
  const f = fixture()
  f.registry.present(f.owner, { revision: 0, activeLease: f.reservation.lease, views: [row(f.reservation.lease)] })
  await f.registry.dispose()
  expect(f.releaseInput).toHaveBeenCalledOnce()
  expect(f.guest.eventNames()).toEqual([])
  expect(f.window.listenerCount('resize')).toBe(0)
  expect(f.window.listenerCount('dsh-native-occlusion-changed')).toBe(0)
  expect(f.contents.listenerCount('zoom-changed')).toBe(0)
  expect(f.session.listenerCount('will-download')).toBe(0)
  expect(f.window.contentView.children).toEqual([])
  expect(f.session.webRequest.onBeforeRequest).toHaveBeenLastCalledWith(null)
  expect(() => f.registry.acquire(f.owner)).toThrow('unavailable')
})
