/** Browser IPC validates native observations and scopes listeners to their issued lease. */
import { afterEach, expect, it, vi } from 'vitest'
import type { DesktopBrowserLeaseId, DesktopBrowserState } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import { createDesktopBrowserBridge } from '../src/preload-browser.ts'
import { DESKTOP_IPC } from '../src/ipc.ts'

const native = vi.hoisted(() => ({ ipcRenderer: {
  invoke: vi.fn<(channel: string, ...args: unknown[]) => Promise<unknown>>(),
  on: vi.fn<(channel: string, listener: (event: unknown, input: unknown) => void) => void>(),
} }))
vi.mock('electron', () => native)
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks() })

const lease = 'owned-page' as DesktopBrowserLeaseId
const other = 'other-page' as DesktopBrowserLeaseId
const state: DesktopBrowserState = {
  sequence: 1, epoch: 0, url: '', title: '', ready: false, focused: false, loading: false,
  canGoBack: false, canGoForward: false, error: null,
}

function publish(channel: string, input: unknown): void {
  const listener = native.ipcRenderer.on.mock.calls.find(call => call[0] === channel)?.[1]
  if (!listener) throw new Error('Missing preload listener')
  listener({}, input)
}

it('acquires a hidden page without exposing or accepting a storage partition', async () => {
  const bridge = createDesktopBrowserBridge()
  native.ipcRenderer.invoke.mockResolvedValueOnce({ lease, state })
  await expect(bridge.acquire()).resolves.toEqual({ lease, state })
  expect(native.ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith(DESKTOP_IPC.browserAcquire)
  native.ipcRenderer.invoke.mockResolvedValueOnce({ lease, partition: 'persist:arbitrary', state })
  await expect(bridge.acquire()).rejects.toThrow()
})

it('delivers validated state only to the matching lease until unsubscribe', () => {
  const bridge = createDesktopBrowserBridge(), received = vi.fn(), foreign = vi.fn()
  const stop = bridge.onStateChanged(lease, received)
  const stopForeign = bridge.onStateChanged(other, foreign)
  publish(DESKTOP_IPC.browserStateChanged, { lease, state })
  expect(received).toHaveBeenCalledExactlyOnceWith(state)
  expect(foreign).not.toHaveBeenCalled()
  stop()
  publish(DESKTOP_IPC.browserStateChanged, { lease, state: { ...state, sequence: 2 } })
  expect(received).toHaveBeenCalledOnce()
  stopForeign()
})

it('rejects malformed native observations before changing the page state', () => {
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  const bridge = createDesktopBrowserBridge(), received = vi.fn()
  const stop = bridge.onStateChanged(lease, received)
  publish(DESKTOP_IPC.browserStateChanged, { lease, state: { ...state, sequence: -1 } })
  publish(DESKTOP_IPC.browserStateChanged, { lease, state: { ...state, error: { code: 'network', description: 'failed' } } })
  expect(received).not.toHaveBeenCalled()
  expect(report).toHaveBeenCalledTimes(2)
  stop()
})

it('keeps independent state consumers alive after one listener throws', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const bridge = createDesktopBrowserBridge(), received = vi.fn()
  const stopFailing = bridge.onStateChanged(lease, () => { throw new Error('consumer failed') })
  const stop = bridge.onStateChanged(lease, received)
  publish(DESKTOP_IPC.browserStateChanged, { lease, state })
  expect(received).toHaveBeenCalledExactlyOnceWith(state)
  stopFailing(); stop()
})

it('routes fixed native operations and presentation without arbitrary script execution', async () => {
  const bridge = createDesktopBrowserBridge()
  const batch = { revision: 1, activeLease: lease, views: [{ lease, bounds: { x: 5, y: 10, width: 400, height: 300 },
    visible: true, occluded: false, interactionBlocked: false, order: 0 }] }
  await bridge.navigate(lease, 'https://www.zhihu.com/signin')
  await bridge.command(lease, 'reload')
  await bridge.present(batch)
  expect(native.ipcRenderer.invoke.mock.calls).toEqual([
    [DESKTOP_IPC.browserNavigate, lease, 'https://www.zhihu.com/signin'],
    [DESKTOP_IPC.browserCommand, lease, 'reload'],
    [DESKTOP_IPC.browserPresent, batch],
  ])
  expect(bridge).not.toHaveProperty('executeJavaScript')
})

it('accepts scoped PNG screenshots and rejects untyped capture replies', async () => {
  const bridge = createDesktopBrowserBridge()
  const captured = { status: 'captured', lease, url: 'https://www.zhihu.com/signin', epoch: 3, dataUrl: 'data:image/png;base64,AA==' }
  native.ipcRenderer.invoke.mockResolvedValueOnce(captured)
  await expect(bridge.capture(lease)).resolves.toEqual(captured)
  native.ipcRenderer.invoke.mockResolvedValueOnce({ ...captured, dataUrl: 'https://external.example/pixels' })
  await expect(bridge.capture(lease)).rejects.toThrow()
  native.ipcRenderer.invoke.mockResolvedValueOnce({ status: 'cancelled' })
  await expect(bridge.capture(lease)).resolves.toEqual({ status: 'cancelled' })
})

it('withdraws both state and popup listeners when the page is released', async () => {
  const bridge = createDesktopBrowserBridge(), changed = vi.fn(), opened = vi.fn()
  bridge.onStateChanged(lease, changed)
  bridge.onOpenRequested(lease, opened)
  await bridge.release(lease)
  publish(DESKTOP_IPC.browserStateChanged, { lease, state })
  publish(DESKTOP_IPC.browserOpenRequested, { lease, url: 'https://www.zhihu.com/' })
  expect(changed).not.toHaveBeenCalled()
  expect(opened).not.toHaveBeenCalled()
})
