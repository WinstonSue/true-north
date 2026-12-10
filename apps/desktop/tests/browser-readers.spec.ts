/** Native lease authorization and cancellation run against the real page registry. */
import { runInContext } from 'node:vm'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { BrowserReaderId } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import type { DesktopBrowserReader } from '../src/browser-guests.ts'
import { DesktopBrowserGuests } from '../src/browser-guests.ts'
import { BrowserContents, nativeBrowserContents, nativeBrowserFixture } from './browser-native.harness.ts'

const native = vi.hoisted(() => ({ create: vi.fn<() => object>(), fromPartition: vi.fn() }))
vi.mock('electron', () => ({
  app: { isPackaged: true, userAgentFallback: 'Chrome/152.0.7977.130' },
  session: { fromPartition: native.fromPartition },
  WebContentsView: function () { return native.create() },
}))

function fixture() {
  const h = nativeBrowserFixture(), registry = new DesktopBrowserGuests(() => 'http://127.0.0.1:8123')
  native.create.mockImplementation(h.create); native.fromPartition.mockReturnValue(h.session)
  registry.bind(h.nativeWindow, () => () => {})
  const reservation = registry.acquire(h.owner), guest = h.views[0]!.webContents
  guest.navigate('https://www.zhihu.com/question/7')
  registry.present(h.owner, { revision: 0, activeLease: reservation.lease, views: [{ lease: reservation.lease,
    bounds: { x: 0, y: 0, width: 800, height: 500 }, visible: true, occluded: false, interactionBlocked: false, order: 0 }] })
  onTestFinished(() => registry.dispose())
  const request = (id = 'read') => ({
    id, reader: 'test.reader', lease: reservation.lease, expected: registry.describeReadTarget(h.owner, reservation.lease)!, input: {},
  })
  return { ...h, registry, guest, nativeOwner: h.owner, reservation, request }
}
it('reads fixed self-contained code only for its attached active owner', async () => {
  const f = fixture(), reader = vi.fn<DesktopBrowserReader>(async scope => scope.evaluate((arg: string) => arg.toUpperCase(), 'article', 1000))
  const release = f.registry.registerReader('test.reader' as BrowserReaderId, reader)
  onTestFinished(release)
  const result = await f.registry.read(f.nativeOwner, f.request())
  expect(result).toMatchObject({ status: 'read', value: 'ARTICLE', source: { url: f.guest.url, epoch: 1 } })
  expect(f.guest.executeJavaScriptInIsolatedWorld.mock.calls.every(call => call[0] !== 0 && call[0] !== 999)).toBe(true)
  const other = nativeBrowserContents(new BrowserContents(f.session, 99))
  expect(await f.registry.read(other, f.request('foreign'))).toEqual({ status: 'unavailable', reason: 'guest' })
  expect(await f.registry.read(f.nativeOwner, { ...f.request('script'), script: 'document.cookie' })).toMatchObject({ status: 'failed' })
  expect(reader).toHaveBeenCalledOnce()
})
it('invalidates an admitted read and a delayed gesture on same-URL reload', async () => {
  const f = fixture(), started = Promise.withResolvers<undefined>(), finish = Promise.withResolvers<undefined>(), old = f.request()
  const release = f.registry.registerReader('test.reader' as BrowserReaderId, async (scope) => {
    started.resolve(undefined); await finish.promise; scope.assertCurrent(); return 'old article'
  })
  onTestFinished(release)
  const pending = f.registry.read(f.nativeOwner, old)
  await started.promise
  try {
    f.guest.navigate(f.guest.url)
    expect(f.registry.describeReadTarget(f.nativeOwner, f.reservation.lease)?.epoch).toBe(2)
    expect(await f.registry.read(f.nativeOwner, { ...old, id: 'delayed' })).toEqual({ status: 'cancelled' })
  } finally { finish.resolve(undefined) }
  expect(await pending).toEqual({ status: 'cancelled' })
})
it('aborts and drains the actual reader before provider removal completes', async () => {
  const f = fixture(), started = Promise.withResolvers<undefined>(), finish = Promise.withResolvers<undefined>()
  let signal: AbortSignal | undefined, removed = false
  const release = f.registry.registerReader('test.reader' as BrowserReaderId, async (scope) => {
    signal = scope.signal; started.resolve(undefined); await finish.promise; return 'late result'
  })
  const pending = f.registry.read(f.nativeOwner, f.request())
  await started.promise
  const disposal = release().then(() => { removed = true })
  try {
    await Promise.resolve()
    expect(signal?.aborted).toBe(true)
    expect(removed).toBe(false)
    expect(await f.registry.read(f.nativeOwner, f.request('after-remove'))).toEqual({ status: 'unavailable', reason: 'reader' })
  } finally { finish.resolve(undefined) }
  expect(await pending).toEqual({ status: 'cancelled' })
  await disposal
  expect(removed).toBe(true)
})
it('drains admitted reads before closing a released guest', async () => {
  const f = fixture(), started = Promise.withResolvers<undefined>(), finish = Promise.withResolvers<undefined>()
  const release = f.registry.registerReader('test.reader' as BrowserReaderId, async () => {
    started.resolve(undefined); await finish.promise; return 'late result'
  })
  onTestFinished(release)
  const read = f.registry.read(f.nativeOwner, f.request())
  await started.promise
  const disposal = f.registry.release(f.nativeOwner, f.reservation.lease)
  try { await Promise.resolve(); expect(f.guest.close).not.toHaveBeenCalled() } finally { finish.resolve(undefined) }
  expect(await read).toEqual({ status: 'cancelled' })
  await disposal
  expect(f.guest.close).toHaveBeenCalledOnce()
})
it('keeps an old read cancelled after the same guest becomes active again', async () => {
  const f = fixture(), started = Promise.withResolvers<undefined>(), finish = Promise.withResolvers<undefined>()
  const release = f.registry.registerReader('test.reader' as BrowserReaderId, async () => {
    started.resolve(undefined); await finish.promise; return 'old selected page'
  })
  onTestFinished(release)
  const read = f.registry.read(f.nativeOwner, f.request())
  await started.promise
  try {
    f.registry.setReadActive(f.nativeOwner, f.reservation.lease, false)
    expect(await f.registry.read(f.nativeOwner, f.request('inactive'))).toEqual({ status: 'unavailable', reason: 'inactive' })
    f.registry.setReadActive(f.nativeOwner, f.reservation.lease, true)
  } finally { finish.resolve(undefined) }
  expect(await read).toEqual({ status: 'cancelled' })
})
it('refuses queued old extraction code before it can read a replacement document', async () => {
  const f = fixture(), queued = Promise.withResolvers<string>(), dispatch = Promise.withResolvers<unknown>()
  const original = f.guest.executeJavaScriptInIsolatedWorld.getMockImplementation()!
  f.guest.executeJavaScriptInIsolatedWorld.mockImplementation(async (world, scripts) => {
    if (scripts[0]!.code.includes('const current=')) { queued.resolve(scripts[0]!.code); return dispatch.promise }
    return original(world, scripts)
  })
  const release = f.registry.registerReader('test.reader' as BrowserReaderId, scope =>
    scope.evaluate((value: string) => value, 'old content', 1000))
  onTestFinished(release)
  const read = f.registry.read(f.nativeOwner, f.request()), script = await queued.promise
  f.guest.navigate(f.guest.url)
  expect(await read).toEqual({ status: 'cancelled' })
  await expect(Promise.resolve(runInContext(script, f.guest.world))).rejects.toThrow('Document changed')
  dispatch.resolve({ limited: false, value: 'discarded old reply' })
})
it('refuses protected Host resources without issuing a session request', async () => {
  const f = fixture(), report = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() =>{  report.mockRestore() })
  const release = f.registry.registerReader('test.reader' as BrowserReaderId, async (scope) => {
    await scope.fetch('http://localhost:8123/private')
    return 'unreachable'
  })
  onTestFinished(release)
  expect(await f.registry.read(f.nativeOwner, f.request())).toEqual({ status: 'failed', code: 'BROWSER_READ_RESOURCE_REFUSED' })
  expect(f.guest.session.fetch).not.toHaveBeenCalled()
})
it('uses the attached guest session for credentialed GET requests without copying authentication headers', async () => {
  const f = fixture(), url = 'https://pic1.zhimg.com/one.png'
  f.guest.session.fetch.mockResolvedValue(new Response('image'))
  const release = f.registry.registerReader('test.reader' as BrowserReaderId, async (scope) => {
    const response = await scope.fetch(url)
    await response.body?.cancel()
    return 'resource read'
  })
  onTestFinished(release)
  expect((await f.registry.read(f.nativeOwner, f.request())).status).toBe('read')
  const [target, options] = f.guest.session.fetch.mock.calls[0]!
  expect(target).toBe(url)
  expect(options).toMatchObject({ method: 'GET', credentials: 'include', redirect: 'manual', referrer: f.guest.url })
  expect(options?.headers).toBeUndefined()
})
