// @vitest-environment jsdom
/** Ordered native observations drive the carrier-neutral toolbar and retry state. */
import { expect, it, onTestFinished, vi } from 'vitest'
import { electronFixture } from './electron-harness.client.ts'

const target = { kind: 'https' as const, url: 'https://example.test/', title: 'Example' }
it('uses bridge navigation and ignores stale native observations', async () => {
  const f = electronFixture(); onTestFinished(() => f.dispose())
  f.mount(); f.frame.loadUrl(target); await f.ready()
  expect(f.host.querySelector('webview')).toBeNull()
  expect(f.host.dataset.sidebarBrowserLease).toBe(f.reservation.lease)
  expect(f.frame.getSnapshot()).toMatchObject({ address: 'observed', target })
  f.emit({ title: 'Article', canGoBack: true, canGoForward: true })
  f.frame.goBack(); f.frame.goForward(); f.frame.reload()
  expect(f.bridge.command.mock.calls.map(call => call[1])).toEqual(['back', 'forward', 'reload'])
  f.emit({ sequence: 0, title: 'stale' })
  expect(f.frame.getSnapshot().target?.title).toBe('Article')
})
it('publishes native failures and clears them after a later navigation', async () => {
  const f = electronFixture(); onTestFinished(() => f.dispose())
  f.mount(); f.frame.loadUrl(target); await f.ready()
  f.emit({ ready: false, error: { code: -105, description: 'ERR_NAME_NOT_RESOLVED' } })
  expect(f.frame.getSnapshot().error?.code).toBe(-105)
  f.emit({ loading: true, error: null, epoch: 2 })
  expect(f.frame.getSnapshot()).toMatchObject({ error: undefined, loading: true })
  f.emit({ url: 'https://example.test/recovered', title: '', ready: true, loading: false })
  expect(f.frame.getSnapshot()).toMatchObject({ loading: false, target: { title: 'example.test' } })
})
it('contains acquisition and command rejection and retries the same page', async () => {
  const f = electronFixture(); onTestFinished(() => f.dispose())
  const report = vi.spyOn(console, 'error').mockImplementation(() => {}); onTestFinished(() =>{  report.mockRestore() })
  f.bridge.acquire.mockRejectedValueOnce(new Error('acquire failed'))
  f.mount(); f.frame.loadUrl(target)
  await vi.waitFor(() => { expect(f.frame.getSnapshot().error).toBeDefined() })
  f.frame.reload(); await f.ready()
  f.bridge.command.mockRejectedValueOnce(new Error('reload failed'))
  f.frame.reload()
  await vi.waitFor(() => { expect(f.frame.getSnapshot().error).toBeDefined() })
  expect(report).toHaveBeenCalledTimes(2)
})
it('selects its pane only on actual native focus edges and ignores late observations', async () => {
  const f = electronFixture(); onTestFinished(() => f.dispose())
  f.mount(); f.frame.loadUrl(target); await f.ready()
  expect(f.focused).not.toHaveBeenCalled()
  f.emit({ focused: true }); f.emit({ title: 'Focused article' })
  expect(f.focused).toHaveBeenCalledOnce()
  f.emit({ focused: false }); f.emit({ focused: true })
  expect(f.focused).toHaveBeenCalledTimes(2)
  const late = [...f.states][0]!
  await f.frame.dispose()
  late({ ...f.native, sequence: f.native.sequence + 1, focused: true })
  expect(f.focused).toHaveBeenCalledTimes(2)
})
