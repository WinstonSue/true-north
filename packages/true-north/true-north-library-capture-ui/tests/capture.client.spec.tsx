// @vitest-environment jsdom
/** Native root review preserves captures and unknown writes independently from Browser mount state. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { BrowserReadId } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import type { LibraryCommandId, LibraryCommandResult, LibrarySnapshot } from '@deepseek-ai/dsh-true-north-library/types'
import { CaptureAction } from '../src/client/CaptureAction.tsx'
import { CaptureReviewPage } from '../src/client/ReviewPage.tsx'
import { VideoCaptureAction, VideoCaptureReviewPage } from '../src/client/VideoCapture.tsx'
import { createCaptureStore } from '../src/client/store.ts'
import { en } from '../src/client/locales.ts'
import type {
  DesktopLibraryVideoBridge, LibraryBrowserCapture, VideoCaptureId, VideoCaptureStatus, VideoCaptureSubmission,
} from '../src/types.ts'
import type {} from '../src/client/index.ts'

afterEach(cleanup)
type PageProps = Parameters<typeof CaptureReviewPage>[0]
type ButtonProps = Parameters<typeof CaptureAction>[0]
const url = 'https://www.zhihu.com/question/7', source = { url, title: 'Captured article', epoch: 1, capturedAt: '2026-11-13T08:00:00Z' }
const capture: LibraryBrowserCapture = {
  document: {
    schemaVersion: '1.0', url, ruleId: 'zhihu-question', title: source.title, author: 'Writer', publishedTime: null,
    contentMarkdown: 'Full reviewed article.', images: ['https://pic1.zhimg.com/one.png'], status: 'ok', reasonCode: null,
  },
  assets: [], failures: [{ url: 'https://pic1.zhimg.com/one.png', reason: 'network' }], totalBytes: 150,
}
function fixture() {
  const store = createCaptureStore().create()
  function unused(): never { throw new Error('This framework seat is not used by capture review') }
  const library: LibrarySnapshot = {
    folders: [], items: [], documentSync: 'ready',
    limits: { maxBatchItems: 100, maxDocumentBytes: 10000, maxCaptureBytes: 20000, maxCaptureAssets: 100, canOpenDocuments: false },
  }
  const common = {
    t: makeTranslate(en), actions: store.actions, useStore: bindSnapshotSelector(store),
    useResource: unused, usePanelInfo: unused, useRemoteAccess: unused, useSessions: unused,
    useSessionStatus: unused, useSessionRetainInfo: unused, useWorkspaces: unused, useSessionAccess: unused,
    useWorkspaceAccess: unused, useContextMenu: unused,
    limits: vi.fn<PageProps['limits']>().mockResolvedValue({ ok: true, value: library }),
    execute: vi.fn<PageProps['execute']>(), showReview: vi.fn(), openLibrary: vi.fn(),
    openResource: vi.fn<PageProps['openResource']>().mockResolvedValue({ status: 'opened' }),
  }
  const props = common satisfies PageProps
  const button: ButtonProps = {
    ...common, readable: true, active: true, url, page: null, allowToolbarTooltip: () => true,
    read: vi.fn<ButtonProps['read']>().mockResolvedValue({ status: 'read', source, value: JSON.parse(JSON.stringify(capture)) as JsonValue }),
  }
  const seed = (): void => {
    const id = 'capture' as BrowserReadId
    store.actions.start(id)
    store.actions.received({ id, source, value: capture, commandId: 'save-capture' as LibraryCommandId })
  }
  return { store, props, button, library, seed }
}
it('does not capture navigation automatically and starts no write before explicit review confirmation', async () => {
  const f = fixture(), view = render(<CaptureAction {...f.button} />)
  expect(f.button.read).not.toHaveBeenCalled()
  view.rerender(<CaptureAction {...f.button} url="https://www.zhihu.com/question/8" />)
  expect(f.button.read).not.toHaveBeenCalled()
  view.rerender(<CaptureAction {...f.button} />)
  fireEvent.click(screen.getByRole('button', { name: en.capture }))
  await waitFor(() => { expect(f.props.showReview).toHaveBeenCalledOnce() })
  expect(f.store.getSnapshot().review?.source).toEqual(source)
  expect(f.props.execute).not.toHaveBeenCalled()
})
it('reviews a generic page and allows another capture after navigating to the saved document', async () => {
  const f = fixture()
  const genericUrl = 'https://example.org/article'
  const genericSource = { ...source, url: genericUrl }
  const value = {
    ...capture,
    document: { ...capture.document, url: genericUrl, ruleId: 'generic' },
    assets: [],
    failures: [{ url: 'https://pic1.zhimg.com/one.png', reason: 'cross-origin' }],
  }
  const read = vi.fn<ButtonProps['read']>().mockResolvedValue({
    status: 'read', source: genericSource, value,
  })
  const uri = 'tn://library/documents/generic'
  f.props.execute.mockResolvedValue({ ok: true, value: { status: 'applied', resource: { uri, revision: 1 }, output: {} } })
  render(<><CaptureAction {...f.button} url={genericUrl} read={read} /><CaptureReviewPage {...f.props} /></>)
  fireEvent.click(screen.getByRole('button', { name: en.capture }))
  const confirm = await screen.findByRole('button', { name: en.save })
  expect(screen.getByText(en['cross-origin'])).toBeDefined()
  expect(f.props.execute).not.toHaveBeenCalled()
  fireEvent.click(confirm)
  await screen.findByRole('button', { name: en.capture })
  expect(f.props.execute).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    kind: 'saveDocument', document: value.document,
  }), expect.any(String))
  expect(f.props.openResource).toHaveBeenCalledExactlyOnceWith(uri)
  fireEvent.click(screen.getByRole('button', { name: en.capture }))
  await waitFor(() => { expect(read).toHaveBeenCalledTimes(2) })
})
it('discards an old gesture when selection changes while Library limits are pending', async () => {
  const f = fixture(), pending = Promise.withResolvers<RemoteResult<LibrarySnapshot>>()
  f.props.limits.mockReturnValue(pending.promise)
  const view = render(<CaptureAction {...f.button} limits={f.props.limits} />)
  fireEvent.click(screen.getByRole('button', { name: en.capture }))
  view.rerender(<CaptureAction {...f.button} limits={f.props.limits} active={false} />)
  pending.resolve({ ok: true, value: f.library })
  await waitFor(() => { expect(f.store.getSnapshot().reading).toBeNull() })
  expect(f.button.read).not.toHaveBeenCalled()
  expect(f.store.getSnapshot().review).toBeNull()
})
it('shows a refused fixed-reader operation locally without losing the next explicit retry', async () => {
  const f = fixture(), read = vi.fn<ButtonProps['read']>().mockResolvedValue({ status: 'failed', code: 'LIBRARY_EXTRACTION_UNSUPPORTED' })
  render(<CaptureAction {...f.button} read={read} />)
  fireEvent.click(screen.getByRole('button', { name: en.capture }))
  expect((await screen.findByRole('alert')).textContent).toBe(en.unsupported)
  expect(f.props.execute).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: en.capture }).matches(':disabled')).toBe(false)
})
it('does not open the shared review from a visible inactive Browser occurrence', () => {
  const f = fixture()
  f.seed()
  render(<CaptureAction {...f.button} active={false} />)
  const button = screen.getByRole('button', { name: en.review })
  expect(button.matches(':disabled')).toBe(true)
  fireEvent.click(button)
  expect(f.props.showReview).not.toHaveBeenCalled()
  expect(f.props.execute).not.toHaveBeenCalled()
})
it('retains the exact unknown save payload and identity after the review page remounts', async () => {
  const f = fixture(), first = Promise.withResolvers<RemoteResult<LibraryCommandResult>>()
  const execute = vi.fn<PageProps['execute']>().mockReturnValueOnce(first.promise).mockResolvedValueOnce({
    ok: true, value: { status: 'noop', resource: { uri: 'tn://library/documents/saved', revision: 1 }, output: {} },
  })
  f.seed()
  const view = render(<CaptureReviewPage {...f.props} execute={execute} />)
  fireEvent.click(screen.getByRole('button', { name: en.save }))
  view.unmount()
  render(<CaptureReviewPage {...f.props} execute={execute} />)
  expect(screen.getByRole('button', { name: en.retry }).matches(':disabled')).toBe(true)
  first.reject(new Error('The save reply was lost'))
  expect((await screen.findByRole('alert')).textContent).toBe(en.unknown)
  expect(screen.getByRole('button', { name: en.discard }).matches(':disabled')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: en.retry }))
  await waitFor(() => { expect(f.props.openResource).toHaveBeenCalledExactlyOnceWith('tn://library/documents/saved') })
  expect(execute.mock.calls[0]).toEqual(execute.mock.calls[1])
})
it('shows image failures and the frozen source after the Browser has closed', () => {
  const f = fixture(); f.seed()
  render(<CaptureReviewPage {...f.props} />)
  expect(screen.getByText(url)).toBeDefined()
  expect(screen.getByText(en.frozen)).toBeDefined()
  expect(screen.getByText('https://pic1.zhimg.com/one.png')).toBeDefined()
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en.content }).value).toBe('Full reviewed article.')
  expect(f.props.execute).not.toHaveBeenCalled()
})
it('retains a committed receipt when opening the saved document fails', async () => {
  const f = fixture(); f.seed()
  const execute = vi.fn<PageProps['execute']>().mockResolvedValue({
    ok: true, value: { status: 'applied', resource: { uri: 'tn://library/documents/saved', revision: 1 }, output: {} },
  })
  f.props.openResource.mockResolvedValueOnce({ status: 'unavailable' })
  render(<CaptureReviewPage {...f.props} execute={execute} />)
  fireEvent.click(screen.getByRole('button', { name: en.save }))
  expect((await screen.findByRole('alert')).textContent).toBe(en.navigation)
  fireEvent.click(screen.getByRole('button', { name: en.openSaved }))
  await waitFor(() => { expect(f.props.openResource).toHaveBeenCalledTimes(2) })
  expect(execute).toHaveBeenCalledOnce()
})

it('uses the selected fixed reader for an explicit video gesture and opens the native review', async () => {
  const f = fixture()
  const showVideoReview = vi.fn()
  const save = vi.fn()
  const bridge: DesktopLibraryVideoBridge = { status: vi.fn().mockResolvedValue(null), discard: vi.fn(), save }
  render(<VideoCaptureAction {...f.button} bridge={bridge} showVideoReview={showVideoReview} />)
  expect(f.button.read).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en.captureVideo }))
  await waitFor(() => { expect(showVideoReview).toHaveBeenCalledOnce() })
  expect(f.button.read).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ reader: 'library.video', input: null }), expect.any(AbortSignal),
  )
  expect(save).not.toHaveBeenCalled()
})

it('reuses the main-owned save identity after a lost video reply and a review remount', async () => {
  const f = fixture(), id = 'stage' as VideoCaptureId
  const base = { id, title: 'Browser title', sourceUrl: 'https://video.example/watch/1' }
  let status: VideoCaptureStatus = { ...base, phase: 'ready', durationMs: 5372, byteLength: 4242 }
  const uri = 'tn://library/videos/video-fixture'
  const save = vi.fn<DesktopLibraryVideoBridge['save']>()
    .mockImplementationOnce(async (_id, pending: VideoCaptureSubmission) => {
      status = { ...base, phase: 'ready', durationMs: 5372, byteLength: 4242, pending }
      return { status: 'unknown' }
    })
    .mockImplementationOnce(async () => {
      status = { ...base, phase: 'saved', uri }
      return { status: 'saved', uri }
    })
  const bridge: DesktopLibraryVideoBridge = { status: async () => status, save, discard: vi.fn() }
  const props = { ...f.props, bridge, showVideoReview: vi.fn() }
  const view = render(<VideoCaptureReviewPage {...props} />)
  const title = await screen.findByRole('textbox', { name: en.videoTitle })
  fireEvent.change(title, { target: { value: 'Reviewed title' } })
  fireEvent.click(screen.getByRole('button', { name: en.save }))
  expect((await screen.findByRole('alert')).textContent).toBe(en.videoSaveUnknown)
  view.unmount()
  render(<VideoCaptureReviewPage {...props} />)
  const replay = await screen.findByRole('button', { name: en.retry })
  expect(screen.getByRole('button', { name: en.discard }).matches(':disabled')).toBe(true)
  fireEvent.click(replay)
  await waitFor(() => { expect(props.openResource).toHaveBeenCalledExactlyOnceWith(uri) })
  expect(save.mock.calls[1]).toEqual(save.mock.calls[0])
  expect(save.mock.calls[0]?.[1].review).toEqual({ title: 'Reviewed title', folderId: null })
})
