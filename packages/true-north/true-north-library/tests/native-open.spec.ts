/** Native opening resolves only current managed documents and never accepts an arbitrary path. */
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import * as nativeCommand from '@deepseek-ai/dsh-native-command'
import { expect, it, vi } from 'vitest'
import Library from '../src/index.ts'
import type { LibraryCommandId, LibraryItemId, LibraryExtractedDocument } from '../src/types.ts'

const document: LibraryExtractedDocument = {
  schemaVersion: '1.0',
  url: 'https://daily.zhihu.com/story/1',
  ruleId: 'zhihu-daily',
  title: 'Managed',
  author: null,
  publishedTime: null,
  contentMarkdown: 'A complete article body.',
  images: [],
  status: 'ok',
  reasonCode: null,
}
it('opens and reveals the stored artifact, and opens linked bookmarks and refuses missing, deleted and URL-only identities', async (test) => {
  const root = await mkdtemp(join(tmpdir(), 'true-north-library-open-')),
    ctx = new Context()
  test.onTestFinished(async () => {
    await ctx.fiber.dispose()
    vi.restoreAllMocks()
    await rm(root, { recursive: true, force: true })
  })
  const open = vi.spyOn(nativeCommand, 'openNativeAssociatedPath').mockResolvedValue(undefined)
  const reveal = vi.spyOn(nativeCommand, 'revealNativePath').mockResolvedValue(undefined)
  await ctx.plugin(Library, {
    databasePath: join(root, 'library.sqlite'),
    documentsPath: join(root, 'documents'),
    maxBatchItems: 10,
    maxDocumentBytes: 4096,
    maxCaptureBytes: 16384,
    maxCaptureAssets: 10,
    nativeOpen: true,
  })
  await ctx.trueNorthLibrary.execute({ kind: 'saveDocument', document }, brandString<LibraryCommandId>('capture'))
  const item = (await ctx.trueNorthLibrary.snapshot({})).items[0]!,
    signal = new AbortController().signal
  expect(await ctx.trueNorthLibrary.openDocument(item.id, false, signal)).toEqual({ status: 'opened' })
  expect(await ctx.trueNorthLibrary.openDocument(item.id, true, signal)).toEqual({ status: 'revealed' })
  expect(open.mock.calls[0]?.[0]).toBe(await realpath(item.markdownPath!))
  expect(reveal.mock.calls[0]?.[0]).toBe(await realpath(item.markdownPath!))
  expect(await ctx.trueNorthLibrary.openDocument(brandString<LibraryItemId>('../../outside'), false, signal)).toEqual({
    status: 'unavailable',
    reason: 'notFound',
  })
  await ctx.trueNorthLibrary.execute(
    { kind: 'saveUrlBookmark', url: 'https://example.com/bookmark' },
    brandString<LibraryCommandId>('bookmark'),
  )
  const bookmark = (await ctx.trueNorthLibrary.snapshot({})).items.find(value => value.kind === 'bookmark')!
  expect(await ctx.trueNorthLibrary.openDocument(bookmark.id, false, signal)).toEqual({
    status: 'unavailable',
    reason: 'notFound',
  })
  await ctx.trueNorthLibrary.execute(
    { kind: 'linkDocument', id: bookmark.id, expectedRevision: 1, document: { id: item.id, expectedRevision: 1 } },
    brandString<LibraryCommandId>('link'),
  )
  expect(await ctx.trueNorthLibrary.openDocument(bookmark.id, false, signal)).toEqual({ status: 'opened' })
  expect(open.mock.calls[1]?.[0]).toBe(await realpath(item.markdownPath!))
  await rm(item.markdownPath!)
  expect(await ctx.trueNorthLibrary.openDocument(item.id, false, signal)).toEqual({
    status: 'unavailable',
    reason: 'missing',
  })
  await ctx.trueNorthLibrary.execute(
    { kind: 'deleteItem', id: item.id, expectedRevision: 1 },
    brandString<LibraryCommandId>('remove'),
  )
  expect(await ctx.trueNorthLibrary.openDocument(item.id, false, signal)).toEqual({
    status: 'unavailable',
    reason: 'notFound',
  })
  expect(open).toHaveBeenCalledTimes(2)
  expect(reveal).toHaveBeenCalledOnce()
})
