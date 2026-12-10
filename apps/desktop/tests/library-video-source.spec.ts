/** A fixed Browser reader binds acquisition to observed playback and refuses ambiguous or protected sources. */
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import type { Session, WebContents } from 'electron'
import { expect, it, vi } from 'vitest'
import type { DesktopBrowserMediaResponse, DesktopBrowserReadScope } from '../src/browser-guests.ts'
import { discoverVideo } from '../src/library-video-source.ts'

const net = vi.hoisted(() => ({ request: vi.fn() }))
vi.mock('electron', () => ({ net }))

const sourceUrl = 'https://player.example/watch'
const origin = 'https://player.example'
const reference = (name: string, kind: DesktopBrowserMediaResponse['kind']): DesktopBrowserMediaResponse => ({
  url: `${origin}/${name}`, kind,
})
const manifest = (part: string, tags = '') => [
  '#EXTM3U', '#EXT-X-TARGETDURATION:5', tags, '#EXTINF:5,', part, '#EXT-X-ENDLIST',
].join('\n')
function responses(bodies: Record<string, string | number>) {
  const requests: string[] = []
  net.request.mockImplementation(({ url }: { url: string }) => {
    requests.push(url)
    const body = bodies[new URL(url).pathname] ?? 404
    const call = Object.assign(new EventEmitter(), {
      setHeader: vi.fn(),
      abort: vi.fn(),
      end: () => {
        const bytes = Buffer.from(typeof body === 'number' ? '' : body)
        call.emit('response', Object.assign(Readable.from([bytes]), {
          statusCode: typeof body === 'number' ? body : 200,
          headers: { 'content-length': String(bytes.length) },
        }))
      },
    })
    return call
  })
  return requests
}
function page(
  observations: DesktopBrowserMediaResponse[],
  overrides: Partial<{ count: number; encrypted: boolean; duration: number | null; url: string }> = {},
): DesktopBrowserReadScope {
  const lifetime = new AbortController()
  const observation: unknown = {
    count: 1, url: 'blob:https://player.example/video', duration: 5, encrypted: false, width: 64, height: 48, ...overrides,
  }
  return {
    source: { url: sourceUrl, title: 'Video page', epoch: 1, capturedAt: '2026-11-21T00:00:00.000Z' },
    signal: lifetime.signal,
    assertCurrent: () => { lifetime.signal.throwIfAborted() },
    async evaluate<T>() { return observation as T },
    fetch: vi.fn(),
    media: () => ({
      owner: {} as WebContents, session: {} as Session, responses: observations,
      allows: url => new URL(url).protocol === 'https:',
    }),
  }
}

it('selects the observed media rendition without counting its observed master as a second source', async () => {
  const requests = responses({
    '/master.m3u8': '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=56000,RESOLUTION=64x48\nmovie.m3u8\n',
    '/movie.m3u8': manifest('movie.ts'),
  })
  const { source } = await discoverVideo(page([
    reference('master.m3u8', 'hls'), reference('movie.m3u8', 'hls'), reference('movie.ts', 'media'),
  ]))
  expect(source).toMatchObject({ kind: 'hls', segments: [{ url: `${origin}/movie.ts` }] })
  expect(requests).toEqual([`${origin}/master.m3u8`, `${origin}/movie.m3u8`])
})

it('requires one uniquely matching playback sequence', async () => {
  responses({ '/film.m3u8': manifest('film.ts'), '/trailer.m3u8': manifest('trailer.ts') })
  await expect(discoverVideo(page([
    reference('film.m3u8', 'hls'), reference('trailer.m3u8', 'hls'),
    reference('film.ts', 'media'), reference('trailer.ts', 'media'),
  ]))).rejects.toMatchObject({ code: 'LIBRARY_VIDEO_AMBIGUOUS' })
})

it('refuses encryption without requesting keys or media', async () => {
  const requests = responses({ '/secure.m3u8': manifest('film.ts', '#EXT-X-KEY:METHOD=AES-128,URI="secret"') })
  await expect(discoverVideo(page([reference('secure.m3u8', 'hls'), reference('film.ts', 'media')])))
    .rejects.toMatchObject({ code: 'LIBRARY_VIDEO_ENCRYPTED' })
  expect(requests).toEqual([`${origin}/secure.m3u8`])
})

it('reports expired authentication for an observed playlist', async () => {
  responses({ '/film.m3u8': 403 })
  await expect(discoverVideo(page([reference('film.m3u8', 'hls')])))
    .rejects.toMatchObject({ code: 'LIBRARY_VIDEO_AUTH' })
})

it('cancels a signed media request that has written its request body and is still awaiting a response', async () => {
  const call = Object.assign(new EventEmitter(), {
    setHeader: vi.fn(),
    abort: vi.fn(),
    end: () => { call.emit('close') },
  })
  net.request.mockReturnValue(call)
  const { source } = await discoverVideo(page([], { url: `${origin}/video.mp4` }))
  if (source.kind !== 'mp4') throw new Error('Expected a fixed MP4 source')
  const owner = new AbortController()
  const pending = source.fetch(source.part, owner.signal)
  const reason = new Error('The user cancelled capture')
  owner.abort(reason)
  await expect(pending).rejects.toBe(reason)
  expect(call.abort).toHaveBeenCalledOnce()
})

it('destroys an unfinished response body when the user cancels', async () => {
  const stream = Object.assign(new Readable({ read() {} }), { statusCode: 200, headers: {} })
  const call = Object.assign(new EventEmitter(), {
    setHeader: vi.fn(),
    abort: vi.fn(),
    end: () => { call.emit('response', stream) },
  })
  net.request.mockReturnValue(call)
  const { source } = await discoverVideo(page([], { url: `${origin}/video.mp4` }))
  if (source.kind !== 'mp4') throw new Error('Expected a fixed MP4 source')
  const owner = new AbortController()
  const { response } = await source.fetch(source.part, owner.signal)
  const consumer = response[Symbol.asyncIterator]().next()
  const reason = new Error('The user cancelled capture')
  owner.abort(reason)
  await expect(consumer).rejects.toBe(reason)
  expect(call.abort).toHaveBeenCalledOnce()
  expect(stream.destroyed).toBe(true)
})
