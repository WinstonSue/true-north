/** Own background acquisitions and their private staging directories independently of Browser tabs. */
import { randomUUID } from 'node:crypto'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebContents } from 'electron'
import { z } from 'zod'
import type {
  VideoCaptureId, VideoCaptureSaveResult, VideoCaptureStatus, VideoCaptureSubmission,
} from '@deepseek-ai/dsh-true-north-library-capture-ui/types'
import type { LibraryCommandId, LibraryFolderId, LibraryStagedVideo } from '@deepseek-ai/dsh-true-north-library/types'
import type { DesktopBrowserReader } from './browser-guests.ts'
import { acquireVideo } from './library-video-file.ts'
import { discoverVideo, VideoCaptureError } from './library-video-source.ts'

const DOWNLOAD_DEADLINE_MS = 20 * 60 * 1000
const DISCOVERY_DEADLINE_MS = 15000
const idSchema = z.uuid()
const submissionSchema = z.object({
  commandId: z.uuid().transform(value => value as LibraryCommandId),
  review: z.object({
    title: z.string().trim().min(1).max(255),
    folderId: z.string().min(1).max(4096).transform(value => value as LibraryFolderId).nullable(),
  }).strict(),
}).strict()

interface Capture {
  status: VideoCaptureStatus
  readonly owner: WebContents
  readonly abort: AbortController
  readonly off: () => void
  readonly done: Promise<void>
  directory?: string
  staged?: LibraryStagedVideo
  submission?: VideoCaptureSubmission
  saving?: Promise<VideoCaptureSaveResult>
  disposing?: Promise<void>
}

/** One application-owned video acquisition or review per product window. */
export class DesktopLibraryVideos {
  private readonly captures = new Map<WebContents, Capture>()
  private readonly lifetime = new AbortController()
  private stopPromise: Promise<void> | undefined

  /**
   * @param limit - Serving Library Host's validated maximum video size.
   * @param saveVideo - Private control that imports a file from the main-owned staging directory.
   */
  constructor(
    private readonly limit: () => Promise<number>,
    private readonly saveVideo: (
      directory: string, staged: LibraryStagedVideo, submission: VideoCaptureSubmission,
    ) => Promise<VideoCaptureSaveResult>,
  ) {}

  /** @returns Fixed native Browser reader which admits an acquisition once source discovery succeeds. */
  reader(): DesktopBrowserReader {
    return async (scope) => {
      if (this.lifetime.signal.aborted) throw new VideoCaptureError('LIBRARY_VIDEO_STORAGE')
      const owner = scope.media().owner
      const existing = this.captures.get(owner)
      if (existing && existing.status.phase !== 'failed' && existing.status.phase !== 'saved')
        return { id: existing.status.id }
      const discovering = AbortSignal.timeout(DISCOVERY_DEADLINE_MS)
      const signal = AbortSignal.any([scope.signal, discovering, this.lifetime.signal])
      let discovered: Awaited<ReturnType<typeof discoverVideo>>
      let maxBytes: number
      try {
        discovered = await discoverVideo({ ...scope, signal })
        maxBytes = await this.limit()
        signal.throwIfAborted()
      } catch (error) {
        if (discovering.aborted) throw new VideoCaptureError('LIBRARY_VIDEO_NETWORK')
        if (error instanceof VideoCaptureError) throw new VideoCaptureError(error.code)
        throw new VideoCaptureError('LIBRARY_VIDEO_STORAGE')
      }
      scope.assertCurrent()
      if (existing) await this.disposeCapture(existing)
      scope.assertCurrent()
      const concurrent = this.captures.get(owner)
      if (concurrent) return { id: concurrent.status.id }
      signal.throwIfAborted()
      const id = randomUUID() as VideoCaptureId
      const title = scope.source.title.trim().slice(0, 255) || new URL(scope.source.url).hostname
      const page = new URL(scope.source.url)
      page.hash = ''
      const sourceUrl = page.href
      if (sourceUrl.length > 2048) throw new VideoCaptureError('LIBRARY_VIDEO_UNSUPPORTED')
      const base = { id, title, sourceUrl }
      const abort = new AbortController()
      const ended = (): void => {
        void this.disposeCapture(capture).catch(() => { console.error('Desktop video stage cleanup failed') })
      }
      const capture: Capture = {
        owner, abort, status: { ...base, phase: 'downloading', received: 0 },
        off: () => { owner.off('destroyed', ended); owner.off('render-process-gone', ended) },
        done: Promise.resolve().then(async () => {
          const deadline = AbortSignal.timeout(DOWNLOAD_DEADLINE_MS)
          const downloadSignal = AbortSignal.any([abort.signal, deadline])
          try {
            downloadSignal.throwIfAborted()
            const root = await realpath(tmpdir())
            capture.directory = await mkdtemp(join(root, 'dsh-library-video-'))
            const path = join(capture.directory, 'video.mp4')
            const metadata = await acquireVideo(discovered.source, path, maxBytes, (progress) => {
              capture.status = progress ? { ...base, phase: 'downloading', ...progress } : { ...base, phase: 'verifying' }
            }, downloadSignal)
            downloadSignal.throwIfAborted()
            capture.staged = { ...metadata, path, sourceUrl, capturedAt: scope.source.capturedAt }
            const { durationMs, byteLength } = metadata
            capture.status = { ...base, phase: 'ready', durationMs, byteLength }
          } catch (error) {
            await this.clearDirectory(capture)
            if (!abort.signal.aborted) {
              const code = deadline.aborted ? 'LIBRARY_VIDEO_LIMIT'
                : error instanceof VideoCaptureError ? error.code : 'LIBRARY_VIDEO_STORAGE'
              capture.status = { ...base, phase: 'failed', code }
            }
          }
        }).catch(() => {
          capture.status = { ...base, phase: 'failed', code: 'LIBRARY_VIDEO_STORAGE' }
          console.error('Desktop video stage cleanup failed')
        }),
      }
      this.captures.set(owner, capture)
      owner.once('destroyed', ended)
      owner.once('render-process-gone', ended)
      return { id }
    }
  }

  /** @param owner - Authenticated application renderer. @returns Its current status without stage paths. */
  status(owner: WebContents): VideoCaptureStatus | null {
    const capture = this.captures.get(owner)
    return capture?.status ?? null
  }

  /**
   * Discard and drain the window's stage if no unsettled save needs it.
   * @param owner - Authenticated application renderer.
   * @param rawId - Main-issued acquisition identity received over IPC.
   * @returns False while exact save retry is required.
   */
  async discard(owner: WebContents, rawId: unknown): Promise<boolean> {
    const id = idSchema.parse(rawId)
    const capture = this.captures.get(owner)
    if (!capture || capture.status.id !== id) return true
    if (capture.submission && capture.status.phase !== 'saved') return false
    await this.disposeCapture(capture)
    return true
  }

  /**
   * Commit a reviewed completed stage or retry its exact earlier submission.
   * @param owner - Authenticated application renderer.
   * @param rawId - Main-issued acquisition identity received over IPC.
   * @param input - Reviewed submission received over IPC.
   * @returns Committed Library resource, refusal, or unknown save outcome.
   */
  async save(owner: WebContents, rawId: unknown, input: unknown): Promise<VideoCaptureSaveResult> {
    const id = idSchema.parse(rawId), parsed = submissionSchema.safeParse(input)
    if (!parsed.success) return { status: 'rejected', code: 'invalidTitle' }
    const submitted = parsed.data
    const capture = this.captures.get(owner)
    if (!capture || capture.status.id !== id || capture.disposing || this.lifetime.signal.aborted)
      return { status: 'rejected', code: 'stageUnavailable' }
    const previous = capture.submission
    if (previous && (previous.commandId !== submitted.commandId || previous.review.title !== submitted.review.title
      || previous.review.folderId !== submitted.review.folderId)) return { status: 'unknown' }
    if (capture.status.phase === 'saved') return { status: 'saved', uri: capture.status.uri }
    if (capture.status.phase !== 'ready' || !capture.staged || !capture.directory)
      return { status: 'rejected', code: 'stageUnavailable' }
    if (capture.saving) return capture.saving
    const staged = capture.staged, directory = capture.directory
    capture.submission = submitted
    capture.status = { ...capture.status, pending: submitted }
    capture.saving = (async (): Promise<VideoCaptureSaveResult> => {
      let result: VideoCaptureSaveResult
      try {
        result = await this.saveVideo(directory, staged, submitted)
      } catch (_error) { return { status: 'unknown' } }
      if (result.status === 'saved') {
        const { id, title, sourceUrl } = capture.status
        capture.status = { id, title, sourceUrl, phase: 'saved', uri: result.uri }
        try { await this.clearDirectory(capture) }
        catch (_error) { console.error('Desktop saved video stage cleanup failed') }
      } else if (result.status === 'rejected' && capture.status.phase === 'ready') {
        delete capture.submission
        const { pending: _pending, ...status } = capture.status
        capture.status = status
      }
      return result
    })().finally(() => { delete capture.saving })
    return capture.saving
  }

  /** @returns When all admitted work and private stage cleanup have settled. */
  stop(): Promise<void> {
    this.lifetime.abort()
    return this.stopPromise ??= Promise.allSettled([...this.captures.values()].map(capture => this.disposeCapture(capture)))
      .then((results) => {
        const failure = results.find(result => result.status === 'rejected')
        if (failure?.status === 'rejected') throw failure.reason
      })
  }

  private disposeCapture(capture: Capture): Promise<void> {
    return capture.disposing ??= (async () => {
      capture.abort.abort()
      await capture.done
      await capture.saving
      capture.off()
      if (this.captures.get(capture.owner) === capture) this.captures.delete(capture.owner)
      await this.clearDirectory(capture)
    })()
  }

  private async clearDirectory(capture: Capture): Promise<void> {
    if (capture.directory) {
      await rm(capture.directory, { recursive: true, force: true })
      delete capture.directory
    }
  }
}
