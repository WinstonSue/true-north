/** Native Browser gesture and review of a main-owned video stage. */
import { useEffect, useRef, useState } from 'react'
import { brandString } from '@deepseek-ai/dsh-brand'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import {
  Button,
  DesignSelect,
  EmptyState,
  IconPlayOutlineRegular,
  InlineNotice,
  Input,
  Tag,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { BrowserReadId, BrowserReaderId } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import type { LibraryCommandId, LibraryFolder, LibraryFolderId } from '@deepseek-ai/dsh-true-north-library/types'
import type { DesktopLibraryVideoBridge, VideoCaptureStatus, VideoCaptureSubmission } from '../types.ts'
import type { CaptureActions } from './types.ts'
import { videoFailureMessage, type CaptureLocaleKey } from './locales.ts'
import css from './Capture.module.css'

/** Native status and the existing Library navigation and folder reads. */
export interface VideoActions extends Pick<CaptureActions, 'limits' | 'openLibrary' | 'openResource'> {
  bridge: DesktopLibraryVideoBridge
  showVideoReview(): void
}
type Locale = PropsLocale<'trueNorthLibraryCapture'>
type ToolbarProps = PropsRuntime<'sidebar.browser.toolbar.action'> & Locale & InjectFace<VideoActions>
type ReviewProps = PropsRuntime<'main'> & Locale & InjectFace<VideoActions>

/** @param props - Selected Browser occurrence and the native review actions. @returns Video capture button. */
export function VideoCaptureAction(props: ToolbarProps) {
  const [reading, setReading] = useState(false)
  const [notice, setNotice] = useState<CaptureLocaleKey | null>(null)
  const attempt = useRef<AbortController | null>(null)
  useEffect(() => () => { attempt.current?.abort() }, [props.active, props.url])
  const capture = async (): Promise<void> => {
    if (!props.active || attempt.current) return
    const abort = new AbortController()
    attempt.current = abort
    setNotice(null)
    setReading(true)
    try {
      const previous = await props.bridge.status()
      if (abort.signal.aborted) return
      if (previous && previous.phase !== 'failed' && previous.phase !== 'saved') {
        props.showVideoReview()
        return
      }
      if (!props.readable) { setNotice('videoUnavailable'); return }
      const response = await props.read({
        id: brandString<BrowserReadId>(randomUUID()), reader: brandString<BrowserReaderId>('library.video'), input: null,
      }, abort.signal)
      if (response.status === 'read') props.showVideoReview()
      else if (response.status === 'failed') setNotice(videoFailureMessage(response.code))
      else if (response.status === 'unavailable') setNotice('videoUnavailable')
    } catch (_error) {
      if (!abort.signal.aborted) setNotice('videoUnavailable')
    } finally {
      if (attempt.current === abort) {
        attempt.current = null
        setReading(false)
      }
    }
  }
  const label = props.t(reading ? 'videoReading' : 'captureVideo')
  return <>
    <Tooltip label={label} side="top" portal allowPlacement={props.allowToolbarTooltip}>
      <Button size="sm" aria-label={label} disabled={!props.active || reading}
        onClick={() => { void capture() }}><IconPlayOutlineRegular size={14} /></Button>
    </Tooltip>
    {props.active && notice && <span className={css.notice} role="alert">{props.t(notice)}</span>}
  </>
}

function formatBytes(bytes: number): string {
  const unit = bytes >= 1024 * 1024 ? 'megabyte' : 'kilobyte'
  const scale = unit === 'megabyte' ? 1024 * 1024 : 1024
  return new Intl.NumberFormat(undefined, { style: 'unit', unit, maximumFractionDigits: 1 }).format(bytes / scale)
}

function formatDuration(milliseconds: number): string {
  const seconds = Math.round(milliseconds / 1000)
  const minutes = Math.floor(seconds / 60)
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`
}

function folderLabel(folder: LibraryFolder, folders: readonly LibraryFolder[]): string {
  const ancestors = new Map(folders.map(item => [item.id, item]))
  const seen = new Set<LibraryFolderId>([folder.id])
  const labels = [folder.name]
  let parent = folder.parentId
  while (parent && !seen.has(parent)) {
    const entry = ancestors.get(parent)
    if (!entry) break
    seen.add(parent)
    labels.unshift(entry.name)
    parent = entry.parentId
  }
  return labels.join(' / ')
}

function ReviewVideoForm(props: ReviewProps & {
  video: Extract<VideoCaptureStatus, { phase: 'ready' }>
  refreshed: () => Promise<void>
  locate: (uri: string) => Promise<void>
}) {
  const { video, t } = props
  const [title, setTitle] = useState(video.pending?.review.title ?? video.title)
  const [folder, setFolder] = useState<LibraryFolderId | null>(video.pending?.review.folderId ?? null)
  const [folders, setFolders] = useState<LibraryFolder[]>([])
  const [pending, setPending] = useState<VideoCaptureSubmission | undefined>(video.pending)
  const [notice, setNotice] = useState<CaptureLocaleKey | null>(video.pending ? 'videoSaveUnknown' : null)
  const [busy, setBusy] = useState(false)
  const operation = useRef(false)
  const [folderRefresh, setFolderRefresh] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    void props.limits().then((result) => {
      if (controller.signal.aborted) return
      if (result.ok) setFolders(result.value.folders)
      else setNotice(previous => previous ?? 'limitsFailed')
    }, () => {
      if (!controller.signal.aborted) setNotice(previous => previous ?? 'limitsFailed')
    })
    return () => { controller.abort() }
  }, [props.limits, folderRefresh])
  const commit = async (): Promise<void> => {
    if (operation.current || !title.trim()) return
    const submission = pending ?? { commandId: brandString<LibraryCommandId>(randomUUID()), review: { title, folderId: folder } }
    operation.current = true
    setBusy(true)
    setNotice(null)
    setPending(submission)
    try {
      const result = await props.bridge.save(video.id, submission)
      if (result.status === 'saved') {
        await props.refreshed()
        await props.locate(result.uri)
      } else if (result.status === 'unknown') {
        setNotice('videoSaveUnknown')
      } else {
        setPending(undefined)
        setNotice(result.code === 'folderMissing' ? 'videoFolderMissing' : 'videoSaveRejected')
        if (result.code === 'folderMissing') {
          setFolder(null)
          setFolderRefresh(value => value + 1)
        }
      }
    } catch (_error) { setNotice('videoSaveUnknown') }
    finally { operation.current = false; setBusy(false) }
  }
  const discard = async (): Promise<void> => {
    if (operation.current || pending) return
    operation.current = true
    setBusy(true)
    try {
      if (await props.bridge.discard(video.id)) await props.refreshed()
      else setNotice('videoSaveUnknown')
    } catch (_error) { setNotice('videoUnavailable') }
    finally { operation.current = false; setBusy(false) }
  }
  return (
    <form className={css.videoForm} onSubmit={(event) => { event.preventDefault(); void commit() }}>
      <div className={css.summary}>
        <Tag tone="neutral">{t('videoDuration', { duration: formatDuration(video.durationMs) })}</Tag>
        <Tag tone="neutral">{t('videoSize', { size: formatBytes(video.byteLength) })}</Tag>
      </div>
      {notice && <InlineNotice tone="danger">{t(notice)}</InlineNotice>}
      <label>
        {t('videoTitle')}
        <Input
          required
          value={title}
          maxLength={255}
          disabled={busy || !!pending}
          onChange={(event) => { setTitle(event.target.value) }}
        />
      </label>
      <label>
        {t('videoFolder')}
        <DesignSelect
          aria-label={t('videoFolder')}
          showSearch
          value={folder ?? ''}
          disabled={busy || !!pending}
          options={[
            { value: '', label: t('videoUnfiled') },
            ...folders.map(item => ({ value: item.id, label: folderLabel(item, folders) })),
          ]}
          onChange={(next) => {
            setFolder(folders.find(item => item.id === next)?.id ?? null)
          }}
        />
      </label>
      <div className={css.footer}>
        <Button type="button" variant="outline" tone="danger" disabled={busy || !!pending} onClick={() => { void discard() }}>
          {t('discard')}
        </Button>
        <Button type="submit" variant="primary" disabled={busy || !title.trim()}>
          {t(pending ? 'retry' : 'save')}
        </Button>
      </div>
    </form>
  )
}

/** @param props - Desktop stage and Library callbacks. @returns Live progress or confirmed video review. */
export function VideoCaptureReviewPage(props: ReviewProps) {
  const { bridge, t } = props
  const [status, setStatus] = useState<VideoCaptureStatus | null | undefined>(undefined)
  const [notice, setNotice] = useState<CaptureLocaleKey | null>(null)
  const [cancelling, setCancelling] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const update = async (): Promise<void> => {
      try {
        const current = await bridge.status()
        if (controller.signal.aborted) return
        setStatus(current)
        if (current?.phase === 'downloading' || current?.phase === 'verifying')
          timer = setTimeout(() => { void update() }, 500)
      } catch (_error) {
        if (!controller.signal.aborted) setNotice('videoUnavailable')
      }
    }
    void update()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [bridge])
  const refreshed = async (): Promise<void> => { setStatus(await bridge.status()) }
  const locate = async (uri: string): Promise<void> => {
    try {
      const result = await props.openResource(uri)
      if (result.status !== 'opened' && result.status !== 'superseded') setNotice('videoNavigation')
    } catch (_error) { setNotice('videoNavigation') }
  }
  const cancel = async (): Promise<void> => {
    if (!status || cancelling) return
    setCancelling(true)
    try {
      if (await bridge.discard(status.id)) await refreshed()
    } catch (_error) { setNotice('videoUnavailable') }
    finally { setCancelling(false) }
  }
  return (
    <section className={css.page} aria-label={t('reviewVideo')}>
      <div className={css.pageScroll}>
        <div className={css.pageContent}>
          <header className={css.header}>
            <h1>{t('reviewVideo')}</h1>
            <Button size="sm" variant="outline" className={css.headerAction} onClick={props.openLibrary}>
              {t('library')}
            </Button>
          </header>
          <div className={css.content}>
            {notice && (
              <div className={css.bannerNotice}>
                <InlineNotice tone="danger">{t(notice)}</InlineNotice>
              </div>
            )}
            {status === null && <EmptyState icon={<IconPlayOutlineRegular size={22} />} title={t('videoEmpty')} />}
            {status && (
              <>
                <section className={css.source} aria-label={t('source')}>
                  <h2>{status.title}</h2>
                  <p className={css.sourceUrl}>{status.sourceUrl}</p>
                </section>
                {(status.phase === 'downloading' || status.phase === 'verifying') && (
                  <div className={css.statusCard}>
                    <p role="status" className={css.statusTitle}>
                      {t(status.phase === 'verifying' ? 'videoVerifying' : 'videoDownloading')}
                    </p>
                    {status.phase === 'downloading' && (
                      <>
                        <progress
                          className={css.progress}
                          aria-label={t('videoDownloading')}
                          max={status.total || undefined}
                          value={status.total ? Math.min(status.received, status.total) : undefined}
                        />
                        <p className={css.statusMeta}>{t('videoProgress', { size: formatBytes(status.received) })}</p>
                      </>
                    )}
                    <div className={css.statusActions}>
                      <Button size="sm" variant="outline" disabled={cancelling} onClick={() => { void cancel() }}>
                        {t('videoCancel')}
                      </Button>
                    </div>
                  </div>
                )}
                {status.phase === 'failed' && (
                  <div className={css.bannerNotice}>
                    <InlineNotice
                      tone="danger"
                      action={(
                        <Button size="sm" variant="outline" disabled={cancelling} onClick={() => { void cancel() }}>
                          {t('discard')}
                        </Button>
                      )}
                    >
                      {t(videoFailureMessage(status.code))}
                    </InlineNotice>
                  </div>
                )}
                {status.phase === 'ready' && (
                  <ReviewVideoForm key={status.id} {...props} video={status} refreshed={refreshed} locate={locate} />
                )}
                {status.phase === 'saved' && (
                  <div className={css.bannerNotice}>
                    <InlineNotice
                      tone="success"
                      role="status"
                      action={(
                        <Button size="sm" variant="primary" onClick={() => { void locate(status.uri) }}>
                          {t('videoOpenSaved')}
                        </Button>
                      )}
                    >
                      {t('videoSaved')}
                    </InlineNotice>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
