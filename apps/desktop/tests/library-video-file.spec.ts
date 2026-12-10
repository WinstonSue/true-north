/** Capture consumes complete fixture media with the shipping parser and transmuxer. */
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { expect, it, vi, type TestContext } from 'vitest'
import { acquireVideo, type VideoProgress } from '../src/library-video-file.ts'
import type { MediaFetch, VideoSource } from '../src/library-video-source.ts'

vi.mock('electron', () => ({ net: {} }))

const fixture = (path: string) => new URL(`./fixtures/library-video/${path}`, import.meta.url)
const address = (path: string) => new URL(path, 'https://video.example/').href
const local: MediaFetch = async ({ url }) => {
  const bytes = await readFile(fixture(new URL(url).pathname.slice(1)))
  return { url, length: bytes.length, response: Readable.from([bytes]) }
}
async function target(test: TestContext): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-video-assembly-'))
  test.onTestFinished(() => rm(directory, { recursive: true, force: true }))
  return join(directory, 'video.mp4')
}
function hls(format: 'ts' | 'fmp4', indexes = [0, 1, 2, 3, 4]): VideoSource {
  return {
    kind: 'hls', duration: 5, fetch: local,
    ...(format === 'fmp4' ? { initialization: { url: address('fmp4/init.mp4') } } : {}),
    segments: indexes.map(index => ({ url: address(`${format}/part${index}.${format === 'fmp4' ? 'm4s' : 'mpegts'}`) })),
  }
}

it('streams direct MP4 without changing its bytes', async (test) => {
  const file = await target(test), progress = vi.fn<VideoProgress>()
  const metadata = await acquireVideo({ kind: 'mp4', part: { url: address('direct.mp4') }, duration: 5, fetch: local },
    file, 1024 * 1024, progress, new AbortController().signal)
  const original = await readFile(fixture('direct.mp4'))
  expect(await readFile(file)).toEqual(original)
  expect(metadata).toMatchObject({ byteLength: original.length, sha256: createHash('sha256').update(original).digest('hex') })
  expect(metadata.durationMs).toBeGreaterThanOrEqual(4900)
  expect(progress).toHaveBeenLastCalledWith(null)
})

for (const format of ['ts', 'fmp4'] as const) {
  it(`builds a complete playable MP4 from ordered ${format} segments`, async (test) => {
    const file = await target(test)
    const metadata = await acquireVideo(hls(format), file, 1024 * 1024, vi.fn(), new AbortController().signal)
    expect(metadata.durationMs).toBeGreaterThanOrEqual(4900)
    expect((await readFile(file)).toString('ascii', 4, 8)).toBe('ftyp')
  })
}

it('rejects a missing middle fragment even when both time endpoints remain present', async (test) => {
  await expect(acquireVideo(hls('fmp4', [0, 1, 3, 4]), await target(test), 1024 * 1024, vi.fn(),
    new AbortController().signal)).rejects.toMatchObject({ code: 'LIBRARY_VIDEO_INCOMPLETE' })
})

it('rejects a truncated response advertising the full length', async (test) => {
  const fetch: MediaFetch = async ({ url }) => {
    const original = await readFile(fixture('direct.mp4'))
    return { url, length: original.length, response: Readable.from([original.subarray(0, -50)]) }
  }
  await expect(acquireVideo({ kind: 'mp4', part: { url: address('direct.mp4') }, duration: 5, fetch },
    await target(test), 1024 * 1024, vi.fn(), new AbortController().signal))
    .rejects.toMatchObject({ code: 'LIBRARY_VIDEO_INCOMPLETE' })
})
