/** Select a finite source using the current player and its own observed media requests. */
import { net } from 'electron'
import { Readable } from 'node:stream'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { Parser } from 'm3u8-parser'
import { z } from 'zod'
import type { DesktopBrowserMediaScope, DesktopBrowserReadScope } from './browser-guests.ts'

/** Stable video capture failure codes shared with the Desktop review. */
export type VideoFailure =
  | 'LIBRARY_VIDEO_NO_PLAYER' | 'LIBRARY_VIDEO_AMBIGUOUS' | 'LIBRARY_VIDEO_ENCRYPTED'
  | 'LIBRARY_VIDEO_LIVE' | 'LIBRARY_VIDEO_UNSUPPORTED' | 'LIBRARY_VIDEO_SOURCE_UNAVAILABLE'
  | 'LIBRARY_VIDEO_AUTH' | 'LIBRARY_VIDEO_NETWORK' | 'LIBRARY_VIDEO_INCOMPLETE'
  | 'LIBRARY_VIDEO_LIMIT' | 'LIBRARY_VIDEO_STORAGE' | 'LIBRARY_VIDEO_BUSY'

/** Expected Desktop acquisition failure whose code controls the review notice. */
export class VideoCaptureError extends HarnessError {
  /** @param code - Localized failure identity. @param cause - Optional lower-level error. */
  constructor(override readonly code: VideoFailure, cause?: unknown) {
    super('The video could not be captured', code, cause === undefined ? undefined : { cause })
  }
}

/** One HTTP range from a validated media playlist. */
export interface MediaRange {
  readonly offset: number
  readonly length: number
}
/** A complete or ranged resource admitted from the selected video or its selected playlist. */
export interface MediaPart {
  readonly url: string
  readonly range?: MediaRange
}
/** Frozen acquisition instructions, including the original player's finite duration. */
export type VideoSource =
  | { readonly kind: 'mp4'; readonly part: MediaPart; readonly duration: number; readonly fetch: MediaFetch }
  | {
    readonly kind: 'hls'
    readonly initialization?: MediaPart
    readonly segments: readonly MediaPart[]
    readonly duration: number
    readonly fetch: MediaFetch
  }

/** Consume or cancel the body before taking another part from the guest session. */
export type MediaFetch = (
  part: MediaPart, signal: AbortSignal,
) => Promise<{ readonly url: string; readonly response: Readable & AsyncIterable<Buffer>; readonly length?: number }>

const MAX_MANIFEST_BYTES = 1024 * 1024
const MAX_SEGMENTS = 2000
const MAX_REDIRECTS = 5
const TIME_TOLERANCE_SECONDS = 1
const playerSchema = z.object({
  count: z.number().int().nonnegative(),
  url: z.string().max(8192),
  duration: z.number().positive().nullable(),
  encrypted: z.boolean(),
  width: z.number().int().nonnegative(),
  height: z.number().int().nonnegative(),
}).strict()

function playback() {
  const playing = [...document.querySelectorAll('video')].filter(video =>
    !video.paused && !video.ended && video.readyState >= HTMLMediaElement.HAVE_METADATA && video.videoWidth > 0,
  )
  const video = playing[0]
  return {
    count: playing.length,
    url: video?.currentSrc ?? '',
    duration: video && Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null,
    encrypted: video?.mediaKeys != null,
    width: video?.videoWidth ?? 0,
    height: video?.videoHeight ?? 0,
  }
}

function header(value: Record<string, string | string[] | undefined>, name: string): string | undefined {
  const result = value[name]
  return Array.isArray(result) ? result[0] : result
}

function request(
  session: DesktopBrowserMediaScope['session'], url: string, referrer: string,
  range: MediaRange | undefined, signal: AbortSignal, useCaptureProtocol = false,
) {
  signal.throwIfAborted()
  const call = net.request({
    method: 'GET', url, session, credentials: 'include', redirect: 'manual', bypassCustomProtocolHandlers: !useCaptureProtocol,
  })
  const source = new URL(referrer), target = new URL(url)
  if (source.origin === target.origin) {
    source.hash = ''
    call.setHeader('Referer', source.href)
  } else if (source.protocol === 'https:' && target.protocol === 'https:') {
    call.setHeader('Referer', `${source.origin}/`)
  }
  call.setHeader('Accept-Encoding', 'identity')
  if (range) call.setHeader('Range', `bytes=${range.offset}-${range.offset + range.length - 1}`)
  return new Promise<{ redirect: string } | { response: Readable & Electron.IncomingMessage }>((resolve, reject) => {
    let body: Readable | undefined
    const abort = (): void => {
      const reason: unknown = signal.reason
      const error = reason instanceof Error ? reason : new VideoCaptureError('LIBRARY_VIDEO_NETWORK')
      reject(error)
      release()
      body?.destroy(error)
      call.abort()
    }
    const release = (): void => { signal.removeEventListener('abort', abort) }
    signal.addEventListener('abort', abort, { once: true })
    call.on('error', (error) => { release(); reject(error) })
    call.once('redirect', (_status, _method, location) => {
      release()
      resolve({ redirect: location })
      call.abort()
    })
    call.once('response', (response) => {
      if (!(response instanceof Readable)) {
        release()
        reject(new VideoCaptureError('LIBRARY_VIDEO_NETWORK'))
        call.abort()
        return
      }
      const stream: Readable = response
      body = stream
      response.once('end', release)
      stream.once('close', release)
      response.once('error', release)
      resolve({ response })
    })
    call.end()
  })
}

function mediaFetch(scope: DesktopBrowserMediaScope, page: string, candidate: string): MediaFetch {
  const origins = new Set([page, candidate, ...scope.responses.map(response => response.url)].map(url => new URL(url).origin))
  return async (part, signal) => {
    let url = part.url
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
      if (!scope.allows(url) || !origins.has(new URL(url).origin))
        throw new VideoCaptureError('LIBRARY_VIDEO_UNSUPPORTED')
      let reply: Awaited<ReturnType<typeof request>>
      try {
        reply = await request(scope.session, url, page, part.range, signal, scope.useCaptureProtocol)
      } catch (error) {
        signal.throwIfAborted()
        throw new VideoCaptureError('LIBRARY_VIDEO_NETWORK', error)
      }
      if ('redirect' in reply) {
        url = new URL(reply.redirect, url).href
        continue
      }
      const response = reply.response
      const { statusCode, headers } = response
      const length = header(headers, 'content-length')
      const encoding = header(headers, 'content-encoding')
      const actualLength = length !== undefined && /^\d+$/u.test(length) ? Number(length) : undefined
      const contentRange = /^bytes (\d+)-(\d+)\/(\d+)$/u.exec(header(headers, 'content-range') ?? '')
      const range = part.range
      const valid = range
        ? statusCode === 206 && contentRange !== null && Number(contentRange[1]) === range.offset
          && Number(contentRange[2]) === range.offset + range.length - 1 && Number(contentRange[3]) > Number(contentRange[2])
          && (actualLength === undefined || actualLength === range.length)
        : statusCode === 200 && contentRange === null
      if (!valid || (encoding && encoding.toLowerCase() !== 'identity')) {
        response.destroy()
        if (statusCode === 401 || statusCode === 403) throw new VideoCaptureError('LIBRARY_VIDEO_AUTH')
        throw new VideoCaptureError(statusCode >= 400 ? 'LIBRARY_VIDEO_NETWORK' : 'LIBRARY_VIDEO_INCOMPLETE')
      }
      const size = range?.length ?? actualLength
      return { url, response, ...(size === undefined ? {} : { length: size }) }
    }
    throw new VideoCaptureError('LIBRARY_VIDEO_NETWORK')
  }
}

/** Read a single bounded response and verify the promised byte count.
 * @param fetch - Source-scoped request transport.
 * @param part - Exact allowed resource and optional range.
 * @param limit - Maximum decoded bytes.
 * @param signal - Acquisition or discovery cancellation.
 * @returns Complete bytes and effective URL after checked redirects.
 */
export async function readMediaPart(
  fetch: MediaFetch, part: MediaPart, limit: number, signal: AbortSignal,
): Promise<{ bytes: Buffer; url: string }> {
  const { response, length, url } = await fetch(part, signal)
  const chunks: Buffer[] = []
  let size = 0
  try {
    if (length !== undefined && length > limit) throw new VideoCaptureError('LIBRARY_VIDEO_LIMIT')
    for await (const chunk of response) {
      signal.throwIfAborted()
      size += chunk.length
      if (size > limit) throw new VideoCaptureError('LIBRARY_VIDEO_LIMIT')
      chunks.push(chunk)
    }
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof VideoCaptureError) throw error
    throw new VideoCaptureError('LIBRARY_VIDEO_INCOMPLETE', error)
  } finally { response.destroy() }
  if (size === 0 || (length !== undefined && size !== length)) throw new VideoCaptureError('LIBRARY_VIDEO_INCOMPLETE')
  return { bytes: Buffer.concat(chunks, size), url }
}

function resource(base: string, uri: string, range?: { offset?: number; length: number }): MediaPart {
  let url: URL
  try { url = new URL(uri, base) } catch (error) { throw new VideoCaptureError('LIBRARY_VIDEO_UNSUPPORTED', error) }
  if (url.href.length > 8192 || !['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw new VideoCaptureError('LIBRARY_VIDEO_UNSUPPORTED')
  url.hash = ''
  if (!range) return { url: url.href }
  const { offset, length } = range
  if (offset === undefined || !Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 1
    || !Number.isSafeInteger(offset + length)) throw new VideoCaptureError('LIBRARY_VIDEO_UNSUPPORTED')
  return { url: url.href, range: { offset, length } }
}

async function playlist(url: string, fetch: MediaFetch, signal: AbortSignal) {
  const downloaded = await readMediaPart(fetch, { url }, MAX_MANIFEST_BYTES, signal)
  const body = downloaded.bytes.toString('utf8')
  if (!/^#EXTM3U\s/u.test(body)) throw new VideoCaptureError('LIBRARY_VIDEO_UNSUPPORTED')
  if (/^#EXT-X-SESSION-KEY:/mu.test(body)
    || body.split(/\r?\n/u).some(line => line.startsWith('#EXT-X-KEY:') && !/^#EXT-X-KEY:METHOD=NONE\s*$/u.test(line)))
    throw new VideoCaptureError('LIBRARY_VIDEO_ENCRYPTED')
  if (/^#EXT-X-(?:GAP|SKIP|DISCONTINUITY|I-FRAMES-ONLY)\s*(?::|$)/mu.test(body))
    throw new VideoCaptureError('LIBRARY_VIDEO_UNSUPPORTED')
  const parsed = new Parser()
  parsed.push(body)
  parsed.end()
  return { url: downloaded.url, manifest: parsed.manifest }
}

async function hlsSource(
  scope: DesktopBrowserMediaScope, page: string, player: z.output<typeof playerSchema> & { duration: number }, signal: AbortSignal,
): Promise<VideoSource> {
  const candidates = scope.responses.filter(response => response.kind === 'hls')
  if (candidates.length === 0) throw new VideoCaptureError(scope.responses.some(response => response.kind === 'dash')
    ? 'LIBRARY_VIDEO_UNSUPPORTED' : 'LIBRARY_VIDEO_SOURCE_UNAVAILABLE')
  const seen = new Set(scope.responses.filter(response => response.kind === 'media').map(response => response.url))
  const loaded = new Map<string, Awaited<ReturnType<typeof playlist>>>()
  const problems = new Set<VideoFailure>()
  for (const candidate of candidates) {
    try {
      loaded.set(candidate.url, await playlist(candidate.url, mediaFetch(scope, page, candidate.url), signal))
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof VideoCaptureError) problems.add(error.code)
      else problems.add('LIBRARY_VIDEO_UNSUPPORTED')
    }
  }
  const choices = new Map<string, VideoSource>()
  for (const { url, manifest } of loaded.values()) {
    if (!manifest.segments?.length) continue
    try {
      const segments = manifest.segments.map(segment => resource(url, segment.uri, segment.byterange))
      if (!segments.some(segment => seen.has(segment.url))) continue
      if (!manifest.endList || (manifest.playlistType !== undefined && manifest.playlistType !== 'VOD'))
        throw new VideoCaptureError('LIBRARY_VIDEO_LIVE')
      if (segments.length > MAX_SEGMENTS) throw new VideoCaptureError('LIBRARY_VIDEO_LIMIT')
      if (manifest.segments.some(segment => segment.discontinuity || segment.gap || segment.key
        || !Number.isFinite(segment.duration) || segment.duration <= 0))
        throw new VideoCaptureError('LIBRARY_VIDEO_UNSUPPORTED')
      const duration = manifest.segments.reduce((sum, segment) => sum + segment.duration, 0)
      if (Math.abs(duration - player.duration) > TIME_TOLERANCE_SECONDS)
        throw new VideoCaptureError('LIBRARY_VIDEO_INCOMPLETE')
      const matchingMasters = [...loaded.values()].flatMap(master =>
        (master.manifest.playlists ?? []).filter((variant) => {
          const child = resource(master.url, variant.uri).url
          return child === url || loaded.get(child)?.url === url
        }).map(variant => ({ variant, master })))
      if (matchingMasters.some(({ variant }) => variant.attributes.RESOLUTION
        && (variant.attributes.RESOLUTION.width !== player.width || variant.attributes.RESOLUTION.height !== player.height)))
        continue
      if (matchingMasters.some(({ variant, master }) => variant.attributes.AUDIO
        && Object.values(master.manifest.mediaGroups?.AUDIO?.[variant.attributes.AUDIO] ?? {}).some(audio => audio.uri)))
        throw new VideoCaptureError('LIBRARY_VIDEO_UNSUPPORTED')
      const maps = manifest.segments.map(segment => segment.map && resource(url, segment.map.uri, segment.map.byterange))
      const initialization = maps[0]
      if (maps.some(map => JSON.stringify(map) !== JSON.stringify(initialization)))
        throw new VideoCaptureError('LIBRARY_VIDEO_UNSUPPORTED')
      choices.set(url, {
        kind: 'hls', duration, segments, fetch: mediaFetch(scope, page, url),
        ...(initialization === undefined ? {} : { initialization }),
      })
    } catch (error) {
      if (error instanceof VideoCaptureError) problems.add(error.code)
      else problems.add('LIBRARY_VIDEO_UNSUPPORTED')
    }
  }
  if (choices.size > 1) throw new VideoCaptureError('LIBRARY_VIDEO_AMBIGUOUS')
  const selected = choices.values().next().value
  if (selected !== undefined) return selected
  for (const problem of ['LIBRARY_VIDEO_ENCRYPTED', 'LIBRARY_VIDEO_LIVE', 'LIBRARY_VIDEO_AUTH', 'LIBRARY_VIDEO_LIMIT',
    'LIBRARY_VIDEO_UNSUPPORTED', 'LIBRARY_VIDEO_INCOMPLETE', 'LIBRARY_VIDEO_NETWORK'] satisfies VideoFailure[]) {
    if (problems.has(problem)) throw new VideoCaptureError(problem)
  }
  throw new VideoCaptureError('LIBRARY_VIDEO_SOURCE_UNAVAILABLE')
}

/**
 * Bind the source to the active guest until discovery finishes.
 * @param scope - Selected ready document and its observed resources.
 * @returns The exact detached download instructions and their primary renderer owner.
 */
export async function discoverVideo(scope: DesktopBrowserReadScope): Promise<{
  source: VideoSource
  owner: DesktopBrowserMediaScope['owner']
}> {
  const player = playerSchema.parse(await scope.evaluate(playback, null, 16 * 1024))
  if (!player.count) throw new VideoCaptureError('LIBRARY_VIDEO_NO_PLAYER')
  if (player.count > 1) throw new VideoCaptureError('LIBRARY_VIDEO_AMBIGUOUS')
  if (player.encrypted) throw new VideoCaptureError('LIBRARY_VIDEO_ENCRYPTED')
  if (player.duration === null) throw new VideoCaptureError('LIBRARY_VIDEO_LIVE')
  const media = scope.media()
  if (!player.url) throw new VideoCaptureError('LIBRARY_VIDEO_SOURCE_UNAVAILABLE')
  const source: VideoSource = player.url.startsWith('blob:')
    || media.responses.some(response => response.url === player.url && response.kind === 'hls')
    ? await hlsSource(media, scope.source.url, { ...player, duration: player.duration }, scope.signal)
    : { kind: 'mp4', part: resource(scope.source.url, player.url), duration: player.duration,
      fetch: mediaFetch(media, scope.source.url, player.url) }
  scope.assertCurrent()
  return { source, owner: media.owner }
}
