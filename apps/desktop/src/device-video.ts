/** Send only a confirmed native stage to the paired Library over its authenticated session. */
import { createReadStream } from 'node:fs'
import { net, type Session } from 'electron'
import { z } from 'zod'
import type { LibraryStagedVideo } from '@deepseek-ai/dsh-true-north-library/types'
import type { VideoCaptureSubmission } from '@deepseek-ai/dsh-true-north-library-capture-ui/types'
import { DesktopLibraryVideos } from './library-video-capture.ts'

const receipt = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('saved'), uri: z.string().regex(/^tn:\/\/library\/videos\/library-video-[a-f0-9]{32}$/u) }),
  z.strictObject({ status: z.literal('rejected'), code: z.string().max(128) }),
])

async function transfer(session: Session, origin: string, signal: AbortSignal,
  upload?: { staged: LibraryStagedVideo; submission: VideoCaptureSubmission }): Promise<unknown> {
  signal.throwIfAborted()
  const url = origin + (upload ? '/api/library-video' : '/api/library-video-limit')
  const call = net.request({ session, url, method: upload ? 'POST' : 'GET', credentials: 'include', redirect: 'error' })
  const result = Promise.withResolvers<unknown>()
  const sending = new AbortController()
  const abort = () => { result.reject(signal.reason) }
  signal.addEventListener('abort', abort, { once: true })
  call.on('error', result.reject)
  call.once('response', (response) => {
    let body = ''
    response.on('error', result.reject)
    response.on('data', (chunk: Buffer) => {
      if (body.length + chunk.length > 8192) { result.reject(new Error('Oversized Library reply')); return }
      body += chunk.toString('utf8')
    })
    response.once('end', () => {
      if (upload && (response.statusCode === 400 || response.statusCode === 413)) {
        result.resolve({ status: 'rejected', code: response.statusCode === 413 ? 'LIBRARY_VIDEO_LIMIT' : 'stageUnavailable' })
        return
      }
      if (response.statusCode !== 200) { result.reject(new Error('Library request failed')); return }
      try { result.resolve(JSON.parse(body)) } catch (error) { result.reject(error) }
    })
  })
  try {
    if (upload) {
      const { path, ...facts } = upload.staged
      call.chunkedEncoding = true
      call.setHeader('Origin', origin)
      call.setHeader('Content-Type', 'video/mp4')
      call.setHeader('X-TN-Video', Buffer.from(JSON.stringify({ ...facts, ...upload.submission })).toString('base64url'))
      const send = async () => {
        for await (const chunk of createReadStream(path, { signal: sending.signal }) as AsyncIterable<Buffer>) {
          sending.signal.throwIfAborted()
          await new Promise<void>((resolve, reject) => {
            const cancel = () => { reject(new Error('Upload stopped')) }
            sending.signal.addEventListener('abort', cancel, { once: true })
            call.write(chunk, undefined, () => {
              sending.signal.removeEventListener('abort', cancel)
              resolve()
            })
          })
        }
        call.end()
      }
      void send().catch(result.reject)
    } else call.end()
    return await result.promise
  } finally {
    signal.removeEventListener('abort', abort)
    sending.abort()
    call.abort()
  }
}

/**
 * Keep download and review local until the user saves to this device's Library.
 * @param session - Paired workspace session, separate from website cookies.
 * @param origin - Canonical paired HTTPS origin.
 * @param lifetime - Window lifetime.
 * @returns Window-owned video stage controls.
 */
export function deviceVideos(session: Session, origin: string, lifetime: AbortSignal): DesktopLibraryVideos {
  return new DesktopLibraryVideos(
    async () => z.int().positive().parse(await transfer(session, origin, AbortSignal.any([lifetime, AbortSignal.timeout(15000)]))),
    async (_directory, staged, submission) => receipt.parse(await transfer(session, origin,
      AbortSignal.any([lifetime, AbortSignal.timeout(20 * 60 * 1000)]), { staged, submission })),
  )
}
