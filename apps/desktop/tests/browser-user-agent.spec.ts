/** Chromium browser identity is configured once for the shared persistent website Session. */
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { DesktopBrowserGuests } from '../src/browser-guests.ts'
import { nativeBrowserFixture } from './browser-native.harness.ts'

const native = vi.hoisted(() => ({
  app: { isPackaged: true, userAgentFallback: '' }, create: vi.fn<() => object>(), fromPartition: vi.fn(),
}))
vi.mock('electron', () => ({ app: native.app, session: { fromPartition: native.fromPartition },
  WebContentsView: function () { return native.create() } }))
afterEach(() => { native.app.userAgentFallback = ''; vi.clearAllMocks() })
function fixture() {
  const h = nativeBrowserFixture(), registry = new DesktopBrowserGuests(() => undefined)
  native.create.mockImplementation(h.create); native.fromPartition.mockReturnValue(h.session)
  registry.bind(h.nativeWindow, () => () => {})
  onTestFinished(() => registry.dispose())
  return { ...h, registry }
}

it.each([
  {
    name: 'Chinese product on macOS',
    fallback: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) 知止/0.2.2-rc.2 Chrome/152.0.7977.130 Electron/44.7.0 Safari/537.36',
    expected: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.7977.130 Safari/537.36',
  },
  {
    name: 'ASCII product on Windows',
    fallback: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) DeepSeekHarness/0.2.1 Chrome/150.0.7871.100 Electron/43.0.0 Safari/537.36',
    expected: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.7871.100 Safari/537.36',
  },
  {
    name: 'Chromium without product tokens on Linux',
    fallback: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.7827.91 Safari/537.36',
    expected: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.7827.91 Safari/537.36',
  },
])('preserves Chromium engine and OS versions for $name', ({ fallback, expected }) => {
  native.app.userAgentFallback = fallback
  const f = fixture()
  f.registry.acquire(f.owner)
  expect(native.fromPartition).toHaveBeenCalledExactlyOnceWith('persist:embedded-browser')
  expect(f.session.setUserAgent).toHaveBeenCalledExactlyOnceWith(expected)
})

it('shares one persistent website Session across native page leases', () => {
  native.app.userAgentFallback = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.7827.91 Safari/537.36'
  const f = fixture(), first = f.registry.acquire(f.owner), second = f.registry.acquire(f.owner)
  expect(second.lease).not.toBe(first.lease)
  expect(first).not.toHaveProperty('partition')
  expect(native.fromPartition).toHaveBeenCalledExactlyOnceWith('persist:embedded-browser')
  expect(f.session.setUserAgent).toHaveBeenCalledOnce()
})
