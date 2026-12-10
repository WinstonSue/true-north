/** Exercise the window-owned bookmark request across delayed results and tab switches. */
import { expect, it, vi } from 'vitest'
import { createBookmarkActions } from '../src/client/BookmarkAction.tsx'
import type { CaptureActions } from '../src/client/types.ts'

it('retries the original observed URL and title when a save response is lost', async () => {
  const receipt = { status: 'applied', resource: { uri: 'tn://library/bookmarks/saved', revision: 1 }, output: {} } as const
  type Result = Awaited<ReturnType<CaptureActions['execute']>>
  const lost = Promise.withResolvers<Result>()
  const execute = vi.fn<CaptureActions['execute']>().mockReturnValueOnce(lost.promise)
    .mockResolvedValueOnce({ ok: true, value: receipt })
  const bookmark = createBookmarkActions(execute)
  const original = { url: 'https://bookmarks.example/one', title: 'Original page' }
  const next = { url: 'https://bookmarks.example/two', title: 'Different page' }
  const pending = bookmark.save(original)
  await bookmark.save(next)
  expect(execute).toHaveBeenCalledTimes(1)
  lost.reject(new Error('Lost response'))
  await pending
  expect(bookmark.hooks.bookmark.getSnapshot().notice?.key).toBe('bookmarkUnknown')
  await bookmark.save(next)
  expect(execute.mock.calls[1]).toEqual(execute.mock.calls[0])
  expect(execute.mock.calls[0]?.[0]).toEqual({ kind: 'saveUrlBookmark', ...original })
  expect(bookmark.hooks.bookmark.getSnapshot()).toMatchObject({ pending: null, notice: { key: 'bookmarkSaved' } })
})

it('reports an existing bookmark and can save a different page afterwards', async () => {
  const execute = vi.fn<CaptureActions['execute']>().mockResolvedValue({
    ok: true, value: { status: 'noop', resource: { uri: 'tn://library/bookmarks/existing', revision: 4 }, output: {} },
  })
  const bookmark = createBookmarkActions(execute)
  await bookmark.save(null)
  await bookmark.save({ url: 'https://bookmarks.example/one', title: 'Observed title' })
  expect(bookmark.hooks.bookmark.getSnapshot()).toMatchObject({ pending: null, notice: { key: 'bookmarkExisting' } })
  await bookmark.save({ url: 'https://bookmarks.example/two', title: 'Different page' })
  expect(execute.mock.calls.map(([command]) => command)).toMatchObject([
    { url: 'https://bookmarks.example/one', title: 'Observed title' },
    { url: 'https://bookmarks.example/two', title: 'Different page' },
  ])
})
