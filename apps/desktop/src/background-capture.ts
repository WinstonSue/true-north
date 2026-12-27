/** One sandboxed, unattached guest per device capture. No renderer IPC or foreground selection is used. */
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { session, WebContentsView } from 'electron'
import { z } from 'zod'
import type { DesktopBrowserMediaResponse, DesktopBrowserReadScope } from './browser-guests.ts'
import { captureResource, captureUrl } from './capture-network.ts'
import { createLibraryCaptureReader } from './library-capture.ts'
import { discoverVideo, VideoCaptureError } from './library-video-source.ts'
import { acquireVideo } from './library-video-file.ts'

const start = z.strictObject({
  type: z.literal('capture-start'),
  token: z.uuid(),
  url: z.string().max(2048),
  mode: z.enum(['article', 'video']),
  maxVideoBytes: z.int().positive(),
  limits: z.strictObject({
    maxDocumentBytes: z.int().positive(),
    maxCaptureBytes: z.int().positive(),
    maxCaptureAssets: z.int().nonnegative(),
  }),
})
const stop = z.strictObject({ type: z.literal('capture-release'), token: z.uuid() })
const failure = (code: string) => ({ kind: 'error', code })
async function capture(input: z.infer<typeof start>, lifetime: AbortSignal) {
  if (!captureUrl(input.url)) return failure('network')
  const profile = session.fromPartition('capture-' + randomUUID(), { cache: false })
  const browser = session.fromPartition('persist:embedded-browser')
  const origin = new URL(input.url).origin
  const media: DesktopBrowserMediaResponse[] = []
  const signal = AbortSignal.any([lifetime, AbortSignal.timeout(20 * 60000)])
  const load = AbortSignal.any([signal, AbortSignal.timeout(60000)])
  profile.setPermissionRequestHandler((_web, _permission, done) => done(false))
  profile.setPermissionCheckHandler(() => false)
  profile.setDevicePermissionHandler(() => false)
  profile.setDisplayMediaRequestHandler((_request, done) => done({}))
  profile.on('will-download', event => event.preventDefault())
  profile.webRequest.onBeforeRequest((details, done) =>
    done({ cancel: details.method !== 'GET' || !captureUrl(details.url) }),
  )
  let count = 0
  const handle = async (request: Request) => {
    if (request.method !== 'GET' || ++count > 3000) return new Response(null, { status: 403 })
    try {
      const response = await captureResource(
        browser,
        origin,
        request.url,
        AbortSignal.any([signal, request.signal]),
        request.headers.get('range'),
        true,
      )
      const mime = response.headers.get('content-type') ?? ''
      if (media.length < 256 && /mpegurl|video\//iu.test(mime))
        media.push({ url: request.url, kind: /mpegurl/iu.test(mime) ? 'hls' : 'media' })
      return response
    } catch (_error) {
      return new Response(null, { status: 502 })
    }
  }
  profile.protocol.handle('http', handle)
  profile.protocol.handle('https', handle)
  const view = new WebContentsView({
    webPreferences: {
      session: profile,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      plugins: false,
      devTools: false,
      disableDialogs: true,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  })
  const guest = view.webContents
  guest.setAudioMuted(true)
  guest.setWindowOpenHandler(() => ({ action: 'deny' }))
  guest.on('will-navigate', event => event.preventDefault())
  const close = () => {
    if (!guest.isDestroyed()) guest.close({ waitForBeforeUnload: false })
  }
  load.addEventListener('abort', close, { once: true })
  try {
    await guest.loadURL(input.url)
    await delay(700, undefined, { signal: load })
    const source = { url: guest.getURL(), title: guest.getTitle(), epoch: 1, capturedAt: new Date().toISOString() }
    if (!captureUrl(source.url)) return failure('network')
    const frame = guest.mainFrame
    const assertCurrent = () => {
      signal.throwIfAborted()
      if (guest.isDestroyed() || guest.mainFrame !== frame || guest.getURL() !== source.url)
        throw new Error('Document changed')
    }
    const scope: DesktopBrowserReadScope = {
      source,
      signal,
      assertCurrent,
      media: () => ({ owner: guest, session: profile, allows: captureUrl, responses: media, useCaptureProtocol: true }),
      fetch: (url, options) =>
        captureResource(
          browser,
          origin,
          url,
          options?.signal ? AbortSignal.any([signal, options.signal]) : signal,
          null,
          options?.credentials !== 'omit',
        ),
      async evaluate<T, A>(fn: (arg: A) => T | Promise<T>, arg: A, limit: number) {
        assertCurrent()
        const code =
          '(async()=>{const json=JSON.stringify(await (' +
          fn.toString() +
          ')(' +
          JSON.stringify(arg) +
          '));if(new TextEncoder().encode(json).length>' +
          String(limit) +
          ')throw Error();return json})()'
        const raw: unknown = await guest.executeJavaScriptInIsolatedWorld(1005, [{ code }])
        assertCurrent()
        if (typeof raw !== 'string' || Buffer.byteLength(raw) > limit) throw new Error('Invalid reader response')
        return JSON.parse(raw) as T
      },
    }
    if (
      await scope.evaluate(
        () => !!document.querySelector('input[type=password],iframe[src*="captcha"],[id*="captcha"]'),
        null,
        32,
      )
    )
      return failure('login')
    if (input.mode === 'article') {
      const value = await createLibraryCaptureReader()(scope, input.limits)
      const info = z
        .object({ document: z.object({ status: z.string(), contentMarkdown: z.string().nullable() }) })
        .parse(value)
      if (info.document.status === 'blocked') return failure('login')
      if (!info.document.contentMarkdown?.trim()) return failure('empty')
      return { kind: 'article', value }
    }
    const playing = await scope.evaluate(
      async () => {
        const players = document.querySelectorAll('video')
        if (players.length !== 1) return false
        const player = players.item(0)
        player.muted = true
        try {
          await player.play()
          return true
        } catch (_error) {
          return false
        }
      },
      null,
      32,
    )
    if (!playing) return failure('play')
    const found = await discoverVideo(scope)
    load.removeEventListener('abort', close)
    signal.addEventListener('abort', close, { once: true })
    const folder = await mkdtemp(join(tmpdir(), 'tn-device-capture-'))
    const clean = () => {
      void rm(folder, { recursive: true, force: true }).catch(() => console.error('Could not remove capture stage'))
    }
    lifetime.addEventListener('abort', clean, { once: true })
    try {
      signal.throwIfAborted()
      const path = join(folder, 'video.mp4')
      const metadata = await acquireVideo(found.source, path, input.maxVideoBytes, () => {}, signal)
      return {
        kind: 'video',
        title: source.title,
        value: { ...metadata, path, sourceUrl: source.url, capturedAt: source.capturedAt },
      }
    } catch (error) {
      clean()
      throw error
    }
  } finally {
    load.removeEventListener('abort', close)
    signal.removeEventListener('abort', close)
    close()
    profile.protocol.unhandle('http')
    profile.protocol.unhandle('https')
    await profile.clearStorageData()
  }
}

/** @param lifetime - Child Host lifetime. @returns The private IPC dispatcher for this child alone. */
export function backgroundCaptures(lifetime: AbortSignal) {
  const active = new Map<string, AbortController>()
  lifetime.addEventListener(
    'abort',
    () => {
      for (const job of active.values()) job.abort()
      active.clear()
    },
    { once: true },
  )
  return async (message: unknown) => {
    const release = stop.safeParse(message)
    if (release.success) {
      active.get(release.data.token)?.abort()
      active.delete(release.data.token)
      return
    }
    const parsed = start.safeParse(message)
    if (!parsed.success || lifetime.aborted) return
    const { token } = parsed.data
    const controller = new AbortController()
    active.set(token, controller)
    const result = await capture(parsed.data, controller.signal).catch((error: unknown) =>
      failure(
        error instanceof VideoCaptureError
          ? error.code === 'LIBRARY_VIDEO_NO_PLAYER' || error.code === 'LIBRARY_VIDEO_AMBIGUOUS'
            ? 'play'
            : error.code === 'LIBRARY_VIDEO_AUTH'
              ? 'login'
              : 'unsupported'
          : 'network',
      ),
    )
    if (!controller.signal.aborted) return { type: 'capture-result', token, result }
  }
}
