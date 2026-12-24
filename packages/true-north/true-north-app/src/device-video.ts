/** Authenticated device uploads carry reviewed metadata and MP4 bytes, never a client path. */
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-true-north-library'
import type { LibraryCommandId, LibraryFolderId } from '@deepseek-ai/dsh-true-north-library/types'
import { z } from 'zod'

const metadata = z.strictObject({
  byteLength: z.int().positive(),
  durationMs: z.int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/u),
  sourceUrl: z.url({ protocol: /^https?$/u }).max(2048),
  capturedAt: z.iso.datetime(),
  commandId: z.uuid().transform(value => value as LibraryCommandId),
  review: z.strictObject({
    title: z.string().trim().min(1).max(255),
    folderId: z.string().min(1).max(4096).transform(value => value as LibraryFolderId).nullable(),
  }),
})

function uploadMetadata(request: Request) {
  const value = request.headers.get('x-tn-video')
  if (!value || value.length > 12288 || request.headers.get('content-type') !== 'video/mp4') return
  let raw: unknown
  try { raw = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) }
  catch (_error) { return }
  return metadata.safeParse(raw).data
}

/**
 * Register the Library limit and streaming import on the authenticated connection.
 * @param ctx - Device listener owner.
 */
export function registerDeviceVideo(ctx: Context): void {
  ctx.connection.fetch.register({
    path: '/api/library-video-limit', methods: ['GET'], allowDevice: true, requestBody: 'buffered',
    async fetch() {
      const library = ctx.get('trueNorthLibrary')
      return library ? Response.json(library.videoByteLimit()) : new Response(null, { status: 503 })
    },
  })
  ctx.connection.fetch.register({
    path: '/api/library-video', methods: ['POST'], allowDevice: true, requestBody: 'streaming',
    async fetch(request) {
      const library = ctx.get('trueNorthLibrary')
      if (!library) return new Response(null, { status: 503 })
      const info = uploadMetadata(request)
      if (!info || !request.body) return new Response(null, { status: 400 })
      if (info.byteLength > library.videoByteLimit()) return new Response(null, { status: 413 })
      const { commandId, review, ...video } = info
      const directory = await mkdtemp(join(tmpdir(), 'tn-device-video-'))
      const path = join(directory, 'video.mp4')
      const body = request.body
      const hash = createHash('sha256')
      const header = Buffer.alloc(8)
      let size = 0
      async function* bytes() {
        for await (const chunk of body) {
          request.signal.throwIfAborted()
          if (size < header.length) header.set(chunk.subarray(0, header.length - size), size)
          size += chunk.byteLength
          if (size > video.byteLength) return
          hash.update(chunk)
          yield chunk
        }
      }
      try {
        await writeFile(path, bytes(), { flag: 'wx', mode: 0o600, signal: request.signal })
        if (size !== video.byteLength || header.toString('ascii', 4) !== 'ftyp' || hash.digest('hex') !== video.sha256)
          return new Response(null, { status: 400 })
        request.signal.throwIfAborted()
        const result = await library.saveCapturedVideo({ ...video, path }, review, commandId)
        return result.status === 'applied' || result.status === 'noop'
          ? Response.json({ status: 'saved', uri: result.resource.uri })
          : Response.json({ status: 'rejected', code: result.status === 'rejected' ? result.code : result.status })
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    },
  })
}
