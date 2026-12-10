/** Fixed Library extraction and bounded images from the selected guest's Chromium session. */
import { Buffer } from 'node:buffer'
import { isIP } from 'node:net'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { z } from 'zod'
import { extractLibraryPage, isLibraryCaptureImage, toLibraryMarkdown } from '@deepseek-ai/dsh-true-north-library/extraction'
import type { LibraryCaptureAsset } from '@deepseek-ai/dsh-true-north-library/types'
import type { LibraryBrowserCapture, LibraryCaptureImageFailure } from '@deepseek-ai/dsh-true-north-library-capture-ui/types'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { DesktopBrowserReadScope, DesktopBrowserReader } from './browser-guests.ts'

type ImageFailure = LibraryCaptureImageFailure['reason']
const limitsSchema = z.object({
  maxDocumentBytes: z.number().int().positive(), maxCaptureBytes: z.number().int().positive(),
  maxCaptureAssets: z.number().int().nonnegative(),
}).strict()
// Fetch's HTTP redirect algorithm refuses a chain after twenty redirects.
const MAX_REDIRECTS = 20
// Bound each individual captured image fetch so stalled peers cannot wedge a capture indefinitely.
const IMAGE_FETCH_TIMEOUT_MS = 15_000
class CaptureImageError extends HarnessError {
  constructor(readonly reason: ImageFailure) { super('The browser image could not be captured', 'LIBRARY_CAPTURE_IMAGE_FAILED') }
}
function isPrivateOrLocalHost(hostname: string): boolean {
  const clean = (hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname).toLowerCase().split('%')[0] ?? ''
  if (clean === 'localhost' || clean.endsWith('.localhost') || clean === 'metadata.google.internal' || clean.endsWith('.internal')) return true
  const v4Mapped = clean.startsWith('::ffff:') ? clean.slice(7) : null
  const candidate = v4Mapped && isIP(v4Mapped) === 4 ? v4Mapped : clean
  const family = isIP(candidate)
  if (family === 4) {
    const [a = 0, b = 0] = candidate.split('.').map(Number)
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    )
  }
  if (family === 6) {
    if (candidate === '::' || candidate === '::1') return true
    const first = Number.parseInt(candidate.split(':')[0] || '0', 16)
    return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80
  }
  return false
}
function admittedUrl(raw: string): string {
  let url: URL
  try { url = new URL(raw) } catch (_error) { throw new CaptureImageError('unsupported-url') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || isPrivateOrLocalHost(url.hostname)) {
    throw new CaptureImageError('unsupported-url')
  }
  return url.href
}
async function image(
  scope: DesktopBrowserReadScope,
  original: string,
  budget: { remaining: number },
  allowedOrigin: string | null,
): Promise<{
  asset: LibraryCaptureAsset
  bytes: number
}> {
  let url = admittedUrl(original)
  const initialOrigin = new URL(url).origin
  const visited = new Set<string>()
  const timeoutSignal = AbortSignal.timeout(IMAGE_FETCH_TIMEOUT_MS)
  const combinedSignal = AbortSignal.any([scope.signal, timeoutSignal])
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    scope.assertCurrent()
    if (allowedOrigin !== null && new URL(url).origin !== allowedOrigin) throw new CaptureImageError('cross-origin')
    if (visited.has(url)) throw new CaptureImageError('redirect')
    visited.add(url)
    const crossOriginRedirect = redirects > 0 && new URL(url).origin !== initialOrigin
    const response = crossOriginRedirect
      ? await scope.fetch(url, { credentials: 'omit', signal: timeoutSignal })
      : await scope.fetch(url, { signal: timeoutSignal })
    scope.assertCurrent()
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      await response.body?.cancel()
      scope.assertCurrent()
      if (!location || redirects === MAX_REDIRECTS) throw new CaptureImageError('redirect')
      url = admittedUrl(new URL(location, url).href)
      continue
    }
    if (!response.ok) { await response.body?.cancel(); throw new CaptureImageError('http') }
    const mimeType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? ''
    if (!mimeType.startsWith('image/')) {
      await response.body?.cancel(); throw new CaptureImageError('mime')
    }
    const advertised = response.headers.get('content-length')
    if (advertised !== null && Number(advertised) > budget.remaining) {
      await response.body?.cancel(); throw new CaptureImageError('byte-limit')
    }
    if (!response.body) throw new CaptureImageError('invalid-image')
    const reader = response.body.getReader(), chunks: Uint8Array[] = []
    let total = 0
    let cancellation: Promise<void> | undefined
    const cancel = (): Promise<void> => cancellation ??= reader.cancel().catch((_error: unknown) => {
      /* An aborted network response has no further bytes to release. */
    })
    const abort = (): void => { void cancel() }
    combinedSignal.addEventListener('abort', abort, { once: true })
    try {
      for (;;) {
        const chunk = await reader.read()
        scope.assertCurrent()
        if (timeoutSignal.aborted) throw new CaptureImageError('network')
        if (chunk.done) break
        if (chunk.value.byteLength > budget.remaining) { budget.remaining = 0; throw new CaptureImageError('byte-limit') }
        budget.remaining -= chunk.value.byteLength
        total += chunk.value.byteLength
        chunks.push(chunk.value)
      }
    } finally {
      combinedSignal.removeEventListener('abort', abort)
      await cancel()
      reader.releaseLock()
    }
    const bytes = Buffer.concat(chunks, total)
    if (!isLibraryCaptureImage(bytes, mimeType)) throw new CaptureImageError('invalid-image')
    return { asset: { url: original, mimeType, base64: bytes.toString('base64') }, bytes: total }
  }
  throw new CaptureImageError('redirect')
}

/**
 * Build the fixed Library reader; JSON limits never authorize arbitrary URLs or scripts.
 * @returns a handler to register under the product-owned Library reader identity.
 */
export function createLibraryCaptureReader(): DesktopBrowserReader {
  return async (scope, input): Promise<JsonValue> => {
    const limits = limitsSchema.safeParse(input)
    if (!limits.success) throw new HarnessError('Library capture limits are invalid', 'LIBRARY_CAPTURE_INVALID_LIMITS')
    const policy = limits.data
    const document = await extractLibraryPage({
      evaluate: (fn, arg) => scope.evaluate(fn, arg, policy.maxCaptureBytes),
    }, { url: scope.source.url })
    scope.assertCurrent()
    const documentBytes = Buffer.byteLength(toLibraryMarkdown(document), 'utf8')
    if (documentBytes > policy.maxDocumentBytes || documentBytes > policy.maxCaptureBytes) {
      throw new HarnessError('The full Library document exceeds its byte budget', 'LIBRARY_CAPTURE_DOCUMENT_LIMIT')
    }
    const assets: LibraryCaptureAsset[] = [], failures: { url: string; reason: ImageFailure }[] = []
    let totalBytes = documentBytes, attempted = 0
    const budget = { remaining: policy.maxCaptureBytes - documentBytes }
    if (document.status === 'ok' || document.status === 'partial') {
      const allowedOrigin = document.ruleId === 'generic' ? new URL(scope.source.url).origin : null
      for (const url of [...new Set(document.images)]) {
        scope.assertCurrent()
        if (attempted++ >= policy.maxCaptureAssets) { failures.push({ url, reason: 'count-limit' }); continue }
        if (budget.remaining <= 0) { failures.push({ url, reason: 'byte-limit' }); continue }
        try {
          const captured = await image(scope, url, budget, allowedOrigin)
          scope.assertCurrent()
          assets.push(captured.asset); totalBytes += captured.bytes
        } catch (error) {
          scope.assertCurrent()
          failures.push({ url, reason: error instanceof CaptureImageError ? error.reason : 'network' })
        }
      }
    }
    const result: LibraryBrowserCapture = { document, assets, failures, totalBytes }
    return JSON.parse(JSON.stringify(result)) as JsonValue
  }
}
