/** Device-scoped review of fixed desktop readers. Only confirmed results enter Library. */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { LibraryCommandId, LibraryFolderId } from '@deepseek-ai/dsh-true-north-library/types'
import type {} from '@deepseek-ai/dsh-client-connection/devices'
import type {} from '@deepseek-ai/dsh-true-north-library'
import { z } from 'zod'

const web = z
  .url({ protocol: /^https?$/u })
  .max(2048)
  .refine((value) => {
    const u = new URL(value)
    return !u.username && !u.password && !u.port
  })
const requestSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('start'), id: z.uuid(), url: web, mode: z.enum(['article', 'video']) }),
  z.strictObject({ action: z.enum(['status', 'discard']), id: z.uuid() }),
  z.strictObject({
    action: z.literal('save'),
    id: z.uuid(),
    version: z.uuid(),
    title: z.string().trim().min(1).max(255),
    folderId: z
      .string()
      .min(1)
      .max(4096)
      .transform(brandString<LibraryFolderId>)
      .nullable(),
  }),
])
const article = z.object({
  document: z.strictObject({
    schemaVersion: z.literal('1.0'),
    url: web,
    ruleId: z.enum(['zhihu-question', 'zhihu-daily', 'generic']),
    title: z.string().nullable(),
    author: z.string().nullable(),
    publishedTime: z.string().nullable(),
    contentMarkdown: z.string().min(1),
    images: z.array(z.string()),
    status: z.enum(['ok', 'partial']),
    reasonCode: z.null(),
  }),
  assets: z.array(z.strictObject({ url: z.string(), mimeType: z.string(), base64: z.string() })),
  failures: z.array(z.object({ reason: z.string() })),
})
const video = z.strictObject({
  path: z.string(),
  sourceUrl: web,
  byteLength: z.int().positive(),
  durationMs: z.int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/u),
  capturedAt: z.iso.datetime(),
})
const reply = z.object({
  type: z.literal('capture-result'),
  token: z.uuid(),
  result: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('article'), value: article }),
    z.object({ kind: z.literal('video'), title: z.string(), value: video }),
    z.object({
      kind: z.literal('error'),
      code: z.enum(['login', 'empty', 'play', 'unsupported', 'failed', 'network']),
    }),
  ]),
})
type Result = z.infer<typeof reply>['result']
interface Job {
  token: string
  owner: string
  id: string
  url: string
  mode: 'article' | 'video'
  expires: number
  version: string
  state: 'capturing' | 'review' | 'saving' | 'saved' | 'failed'
  result?: Result
  submission?: Extract<z.infer<typeof requestSchema>, { action: 'save' }>
  release: () => void
}
function view(job: Job) {
  const base = { state: job.state, id: job.id }
  if (job.state === 'failed') return { ...base, error: job.result?.kind === 'error' ? job.result.code : 'failed' }
  if (job.state !== 'review') return base
  const result = job.result
  const review = { ...base, version: job.version, ...(job.submission ? { retry: job.submission } : {}) }
  if (result?.kind === 'article') {
    const { document, failures } = result.value
    return {
      ...review,
      url: document.url,
      title: document.title ?? '',
      body: document.contentMarkdown,
      failures: failures.length,
    }
  }
  if (result?.kind === 'video')
    return {
      ...review,
      url: result.value.sourceUrl,
      title: result.title,
      durationMs: result.value.durationMs,
      byteLength: result.value.byteLength,
    }
  return { state: 'failed', error: 'failed' }
}

/**
 * Bind the authenticated peer to an expiring staged item, independent of HTTP reconnections.
 * @param ctx - Desktop listener lifetime.
 */
export function registerDeviceCapture(ctx: Context): void {
  const jobs = new Map<string, Job>()
  const send = (message: object) => {
    if (!process.connected || !process.send) return false
    process.send(message, (error) => {
      if (error && 'token' in message && typeof message.token === 'string') {
        const job = jobs.get(message.token)
        if (job && job.state === 'capturing') job.state = 'failed'
      }
    })
    return true
  }
  function release(job: Job) {
    if (!jobs.delete(job.token)) return
    job.release()
    send({ type: 'capture-release', token: job.token })
  }
  function receive(message: unknown) {
    const result = reply.safeParse(message)
    if (!result.success) return
    const job = jobs.get(result.data.token)
    if (!job || job.state !== 'capturing') return
    job.result = result.data.result
    job.state = job.result.kind === 'error' ? 'failed' : 'review'
    if (job.state === 'failed') send({ type: 'capture-release', token: job.token })
  }
  ctx.effect(() => {
    process.on('message', receive)
    const timer = setInterval(() => {
      for (const job of jobs.values()) if (job.expires <= Date.now() && job.state !== 'saving') release(job)
    }, 30000)
    timer.unref()
    return () => {
      clearInterval(timer)
      process.off('message', receive)
      for (const job of jobs.values()) release(job)
    }
  }, 'Library device capture lifetime')
  ctx.connection.fetch.register({
    path: '/api/library-capture',
    methods: ['POST'],
    allowDevice: true,
    requestBody: 'buffered',
    async fetch(request, peer) {
      if (peer.principal.kind !== 'remote-device' || peer.signal.aborted) return new Response(null, { status: 403 })
      const owner = peer.principal.deviceId
      const library = ctx.get('trueNorthLibrary')
      if (
        !library ||
        !process.connected ||
        process.env.TRUE_NORTH_CAPTURE_PROVIDER !== 'desktop' ||
        process.env.TRUE_NORTH_DISABLE_DEVICE_CAPTURE === '1'
      )
        return new Response(null, { status: 404 })
      const parsed = requestSchema.safeParse(await request.json().catch(() => null))
      if (!parsed.success) return new Response(null, { status: 400 })
      const input = parsed.data
      const respond = (job: Job) => Response.json(view(job), { headers: { 'cache-control': 'no-store' } })
      const job = [...jobs.values()].find(item => item.owner === owner && item.id === input.id)
      if (input.action === 'start') {
        if (job)
          return job.url === input.url && job.mode === input.mode ? respond(job) : new Response(null, { status: 409 })
        if (
          jobs.size >= 16 ||
          [...jobs.values()].filter(row => row.state !== 'saved' && row.state !== 'failed').length >= 2
        )
          return new Response(null, { status: 429 })
        const token = randomUUID()
        const revoke = () => release(next)
        const next: Job = {
          token,
          id: input.id,
          owner,
          mode: input.mode,
          url: input.url,
          state: 'capturing',
          expires: Date.now() + 30 * 60000,
          version: randomUUID(),
          release: () => peer.signal.removeEventListener('abort', revoke),
        }
        jobs.set(token, next)
        peer.signal.addEventListener('abort', revoke, { once: true })
        try {
          const { maxDocumentBytes, maxCaptureBytes, maxCaptureAssets } = (await library.snapshot({})).limits
          if (
            peer.signal.aborted ||
            !jobs.has(token) ||
            !send({
              type: 'capture-start',
              token,
              mode: input.mode,
              url: input.url,
              limits: { maxDocumentBytes, maxCaptureBytes, maxCaptureAssets },
              maxVideoBytes: library.videoByteLimit(),
            })
          ) {
            release(next)
            return new Response(null, { status: 503 })
          }
          return respond(next)
        } catch (_error) {
          release(next)
          return new Response(null, { status: 503 })
        }
      }
      if (!job || (job.expires <= Date.now() && job.state !== 'saving')) return new Response(null, { status: 404 })
      if (input.action === 'discard') {
        if (job.state === 'saving' || job.submission) return new Response(null, { status: 409 })
        release(job)
        return Response.json({ state: 'discarded' })
      }
      if (input.action !== 'save') return respond(job)
      if (job.version !== input.version || (job.submission && JSON.stringify(job.submission) !== JSON.stringify(input)))
        return new Response(null, { status: 409 })
      if (job.state === 'saving' || job.state === 'saved') return respond(job)
      const result = job.result
      if (job.state !== 'review' || !result || result.kind === 'error') return new Response(null, { status: 409 })
      job.submission = input
      job.state = 'saving'
      const review = { title: input.title, folderId: input.folderId }
      const command = brandString<LibraryCommandId>(job.token)
      try {
        const saved =
          result.kind === 'article'
            ? await library.execute(
              { kind: 'saveDocument', document: result.value.document, assets: result.value.assets, ...review },
              command,
            )
            : await library.saveCapturedVideo(result.value, review, command)
        if (saved.status !== 'applied' && saved.status !== 'noop') {
          job.state = 'review'
          delete job.submission
          return new Response(null, { status: 422 })
        }
        job.state = 'saved'
        delete job.result
        send({ type: 'capture-release', token: job.token })
        return respond(job)
      } catch (_error) {
        job.state = 'review'
        return new Response(null, { status: 503 })
      }
    },
  })
}
