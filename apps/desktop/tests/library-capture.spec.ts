/** Fixed site extraction and image streams preserve the full document without returning foreign response bodies. */
import { expect, it, vi } from 'vitest'
import { toLibraryMarkdown } from '@deepseek-ai/dsh-true-north-library/extraction'
import type { LibraryBrowserCapture } from '@deepseek-ai/dsh-true-north-library-capture-ui/types'
import type { LibraryExtractedDocument } from '@deepseek-ai/dsh-true-north-library/types'
import type { DesktopBrowserReadScope } from '../src/browser-guests.ts'
import { createLibraryCaptureReader } from '../src/library-capture.ts'

const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
const policy = { maxDocumentBytes: 10000, maxCaptureBytes: 20000, maxCaptureAssets: 100 }
const first = 'https://pic1.zhimg.com/one.png', second = 'https://pic2.zhimg.com/two.png'
function fixture(images: string[] = [first], url = 'https://www.zhihu.com/question/7') {
  const lifetime = new AbortController()
  const raw = { title: 'Selected article', author: 'Author', publishedTime: null, contentMarkdown: 'Full article.', images, blocked: false }
  const foreign: unknown = raw
  const evaluated = vi.fn<(fn: object, arg: unknown, budget: number) => void>()
  const evaluate: DesktopBrowserReadScope['evaluate'] = async <T, A>(fn: (arg: A) => T | Promise<T>, arg: A, budget: number): Promise<T> => {
    evaluated(fn, arg, budget)
    return foreign as T
  }
  const fetch = vi.fn<DesktopBrowserReadScope['fetch']>().mockImplementation(async () => new Response(new Uint8Array(png), {
    headers: { 'Content-Type': 'IMAGE/PNG; charset=binary' },
  }))
  const scope: DesktopBrowserReadScope = {
    source: { url, title: raw.title, epoch: 1, capturedAt: '2026-11-13T08:00:00Z' }, signal: lifetime.signal,
    assertCurrent: () => { lifetime.signal.throwIfAborted() }, evaluate, fetch,
    media: () => { throw new Error('Article capture does not use playback requests') },
  }
  const run = async (limits = policy): Promise<LibraryBrowserCapture> => {
    const result: unknown = await createLibraryCaptureReader()(scope, limits)
    return result as LibraryBrowserCapture
  }
  const document: LibraryExtractedDocument = {
    schemaVersion: '1.0', url, ruleId: 'zhihu-question', title: raw.title, author: raw.author,
    publishedTime: null, contentMarkdown: raw.contentMarkdown, images, status: 'ok', reasonCode: null,
  }
  return { lifetime, raw, evaluate: evaluated, fetch, scope, run, document }
}
it('never evaluates or fetches a login or unsupported URL', async () => {
  for (const url of ['https://www.zhihu.com/signin', 'https://www.zhihu.com/signup']) {
    const f = fixture([], url), result = await f.run()
    expect(result.document.status).toBe('blocked')
    expect(f.evaluate).not.toHaveBeenCalled()
    expect(f.fetch).not.toHaveBeenCalled()
  }
  const f = fixture([], 'https://user:password@example.org/question/7')
  await expect(f.run()).rejects.toMatchObject({ code: 'LIBRARY_EXTRACTION_UNSUPPORTED' })
  expect(f.evaluate).not.toHaveBeenCalled()
})
it('captures the selected origin and keeps other origins and cross-origin redirects as remote references', async () => {
  const url = 'https://example.org/article'
  const sameOrigin = 'https://example.org/image.png'
  const redirect = 'https://example.org/redirect.png'
  const f = fixture([sameOrigin, second, redirect], url)
  f.fetch.mockImplementationOnce(async () => new Response(new Uint8Array(png), {
    headers: { 'Content-Type': 'image/png' },
  })).mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: second } }))
  const result = await f.run()
  expect(result.document).toMatchObject({ url, ruleId: 'generic', images: [sameOrigin, second, redirect] })
  expect(result.assets.map(asset => asset.url)).toEqual([sameOrigin])
  expect(result.failures).toEqual([{ url: second, reason: 'cross-origin' }, { url: redirect, reason: 'cross-origin' }])
  expect(f.fetch.mock.calls.map(([requested]) => requested)).toEqual([sameOrigin, redirect])
})
it('rejects a script hidden in the fixed reader JSON before accessing the page', async () => {
  const f = fixture()
  await expect(createLibraryCaptureReader()(f.scope, { ...policy, script: 'document.cookie' }))
    .rejects.toMatchObject({ code: 'LIBRARY_CAPTURE_INVALID_LIMITS' })
  expect(f.evaluate).not.toHaveBeenCalled()
  expect(f.fetch).not.toHaveBeenCalled()
})
it('returns only source-authorized image bytes after normalized MIME and actual signature checks', async () => {
  const f = fixture(), result = await f.run()
  expect(result.assets).toEqual([{ url: first, mimeType: 'image/png', base64: 'iVBORw0KGgo=' }])
  expect(result.failures).toEqual([])
  expect(result.totalBytes).toBe(Buffer.byteLength(toLibraryMarkdown(f.document)) + png.length)
  expect(f.fetch).toHaveBeenCalledOnce()
  expect(f.fetch.mock.calls[0]?.[0]).toBe(first)
  expect(f.evaluate.mock.calls[0]?.[2]).toBe(policy.maxCaptureBytes)
})
it('refuses HTML disguised as an image and keeps the remote source reference', async () => {
  const f = fixture()
  f.fetch.mockResolvedValue(new Response('<html>private response must not be returned</html>', { headers: { 'content-type': 'image/png' } }))
  const result = await f.run()
  expect(result.assets).toEqual([])
  expect(result.failures).toEqual([{ url: first, reason: 'invalid-image' }])
  expect(result.document.images).toEqual([first])
  expect(JSON.stringify(result)).not.toContain('private response')
})
it('validates every redirect and preserves the original image identity', async () => {
  const f = fixture()
  f.fetch.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://pic2.zhimg.com/final.png' } }))
  const result = await f.run()
  expect(f.fetch.mock.calls.map(call => call[0])).toEqual([first, 'https://pic2.zhimg.com/final.png'])
  expect(result.assets[0]?.url).toBe(first)
  const refused = fixture()
  refused.fetch.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'file:///private/image' } }))
  expect((await refused.run()).assets).toEqual([])
  expect(refused.fetch).toHaveBeenCalledOnce()
})
it('does not issue additional image requests after its count budget', async () => {
  const f = fixture([first, second]), result = await f.run({ ...policy, maxCaptureAssets: 1 })
  expect(result.assets).toHaveLength(1)
  expect(result.failures).toEqual([{ url: second, reason: 'count-limit' }])
  expect(f.fetch).toHaveBeenCalledOnce()
})
it('charges discarded streamed bytes against the same capture budget', async () => {
  const third = 'https://pic3.zhimg.com/three.png', f = fixture([first, second, third]), cancel = vi.fn()
  f.fetch.mockResolvedValueOnce(new Response('notimage', { headers: { 'content-type': 'image/png' } }))
  f.fetch.mockResolvedValueOnce(new Response(new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new Uint8Array(8)) }, cancel,
  }), { headers: { 'content-type': 'image/png' } }))
  const result = await f.run({ ...policy, maxCaptureBytes: Buffer.byteLength(toLibraryMarkdown(f.document)) + 12 })
  expect(result.assets).toEqual([])
  expect(result.failures).toEqual([
    { url: first, reason: 'invalid-image' }, { url: second, reason: 'byte-limit' }, { url: third, reason: 'byte-limit' },
  ])
  expect(f.fetch).toHaveBeenCalledTimes(2)
  expect(cancel).toHaveBeenCalledOnce()
})
it('cancels a pending image stream and returns no partial capture after invalidation', async () => {
  const f = fixture(), reading = Promise.withResolvers<undefined>(), cancel = vi.fn()
  const body = new ReadableStream<Uint8Array>({ pull() { reading.resolve(undefined) }, cancel }, { highWaterMark: 0 })
  f.fetch.mockResolvedValue(new Response(body, { headers: { 'content-type': 'image/png' } }))
  const result = f.run()
  await reading.promise
  f.lifetime.abort()
  await expect(result).rejects.toMatchObject({ name: 'AbortError' })
  expect(cancel).toHaveBeenCalledOnce()
})
it('rejects a complete oversized article before requesting images', async () => {
  const f = fixture()
  await expect(f.run({ ...policy, maxDocumentBytes: 8 })).rejects.toMatchObject({ code: 'LIBRARY_CAPTURE_DOCUMENT_LIMIT' })
  expect(f.fetch).not.toHaveBeenCalled()
})
it('blocks private, loopback and metadata hosts and strips credentials on cross-origin redirects', async () => {
  const blocked = fixture(['http://127.0.0.1:9222/secret.png', 'http://169.254.169.254/latest/meta-data', 'http://192.168.1.1/a.png'])
  const blockedResult = await blocked.run()
  expect(blockedResult.assets).toEqual([])
  expect(blockedResult.failures.every(entry => entry.reason === 'unsupported-url')).toBe(true)
  expect(blocked.fetch).not.toHaveBeenCalled()

  const redirected = fixture([first])
  redirected.fetch.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://pic2.zhimg.com/final.png' } }))
  await redirected.run()
  expect(redirected.fetch.mock.calls[1]?.[1]).toMatchObject({ credentials: 'omit' })
})
