// @vitest-environment jsdom
/** Native reads wait for the window presentation and discard stale document replies. */
import { expect, it, onTestFinished, vi } from 'vitest'
import type { BrowserReadId, BrowserReadResult, BrowserReaderId, DesktopBrowserReaderBridge } from '../src/types.ts'
import { electronFixture } from './electron-harness.client.ts'

async function fixture() {
  const readers = { describe: vi.fn<DesktopBrowserReaderBridge['describe']>(), read: vi.fn<DesktopBrowserReaderBridge['read']>(),
    cancel: vi.fn<DesktopBrowserReaderBridge['cancel']>(async () => {}) }
  const f = electronFixture(undefined, readers); onTestFinished(() => f.dispose())
  f.mount(); f.frame.setReadActive?.(true)
  f.frame.loadUrl({ kind: 'https', url: 'https://www.zhihu.com/question/7', title: 'Question' })
  await f.ready()
  await vi.waitFor(() => { expect(f.frame.getSnapshot().readable).toBe(true) })
  const invocation = { id: 'capture' as BrowserReadId, reader: 'library.capture' as BrowserReaderId, input: {} }
  return { ...f, readers, invocation }
}
it('sends the gesture document generation through the native reader', async () => {
  const f = await fixture(), expected = f.frame.getSnapshot().readTarget!
  f.readers.read.mockResolvedValue({ status: 'cancelled' })
  await f.frame.read!(expected, f.invocation, new AbortController().signal)
  expect(f.readers.read).toHaveBeenCalledExactlyOnceWith({ ...f.invocation, lease: f.reservation.lease, expected })
})
it('cancels and drains a pending read when navigation starts', async () => {
  const f = await fixture(), result = Promise.withResolvers<BrowserReadResult>(), cancelled = Promise.withResolvers<undefined>()
  f.readers.read.mockReturnValue(result.promise); f.readers.cancel.mockReturnValue(cancelled.promise)
  let done = false
  const read = f.frame.read!(f.frame.getSnapshot().readTarget!, f.invocation, new AbortController().signal)
    .then((value) => { done = true; return value })
  try {
    await vi.waitFor(() => { expect(f.readers.read).toHaveBeenCalledOnce() })
    f.frame.reload()
    await vi.waitFor(() => { expect(f.readers.cancel).toHaveBeenCalledExactlyOnceWith(f.invocation.id) })
    expect(done).toBe(false)
    cancelled.resolve(undefined); expect(await read).toEqual({ status: 'cancelled' })
  } finally {
    cancelled.resolve(undefined); result.resolve({ status: 'cancelled' })
  }
})
it('synchronizes foreground admission through a complete presentation batch', async () => {
  const f = await fixture()
  f.frame.setReadActive?.(false)
  expect(f.frame.getSnapshot().readable).toBe(false)
  await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].activeLease).toBeNull()
  f.frame.setReadActive?.(true); await f.coordinator.flush()
  expect(f.bridge.present.mock.lastCall?.[0].activeLease).toBe(f.reservation.lease)
  expect(f.frame.getSnapshot().readable).toBe(true)
  expect(f.bridge.acquire).toHaveBeenCalledOnce()
})
it('refuses inactive or unready reads and respects cancellation before native dispatch', async () => {
  const f = await fixture(), expected = f.frame.getSnapshot().readTarget!
  f.frame.setReadActive?.(false)
  expect(await f.frame.read!(expected, f.invocation, new AbortController().signal)).toEqual({ status: 'unavailable', reason: 'inactive' })
  f.frame.setReadActive?.(true); await f.coordinator.flush()
  const abort = new AbortController(); abort.abort()
  expect(await f.frame.read!(expected, f.invocation, abort.signal)).toEqual({ status: 'cancelled' })
  f.emit({ ready: false, loading: true })
  expect(await f.frame.read!(expected, f.invocation, new AbortController().signal)).toEqual({ status: 'unavailable', reason: 'not-ready' })
  expect(f.readers.read).not.toHaveBeenCalled()
})
it('returns detached read results and contains transport and cancellation failures', async () => {
  const f = await fixture(), expected = f.frame.getSnapshot().readTarget!
  const report = vi.spyOn(console, 'error').mockImplementation(() => {}); onTestFinished(() => { report.mockRestore() })
  const result: BrowserReadResult = { status: 'read', source: { url: expected.url, title: 'Article', epoch: expected.epoch,
    capturedAt: '2026-12-01T00:00:00Z' }, value: { text: 'content' } }
  f.readers.read.mockResolvedValueOnce(result)
  expect(await f.frame.read!(expected, f.invocation, new AbortController().signal)).toEqual(result)
  f.readers.read.mockRejectedValueOnce(new Error('native transport failed'))
  expect(await f.frame.read!(expected, f.invocation, new AbortController().signal)).toEqual({ status: 'failed', code: 'BROWSER_READ_TRANSPORT' })
  const abort = new AbortController()
  f.readers.cancel.mockRejectedValueOnce(new Error('cancel failed'))
  f.readers.read.mockImplementationOnce(async () => { abort.abort(); throw new Error('interrupted transport') })
  expect(await f.frame.read!(expected, f.invocation, abort.signal)).toEqual({ status: 'cancelled' })
  expect(report).toHaveBeenCalledTimes(2)
})
