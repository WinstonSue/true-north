import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { LibraryFolder, LibraryFolderId } from '@deepseek-ai/dsh-true-north-library/types'
import { useMobileApp, useMobileRuntime, useDomainTranslator } from '../../runtime/app-controller.tsx'
import { Button, BottomSheet, SegmentedControl } from '../../ui/Components.tsx'

const en = {
  capture: 'Capture on desktop',
  article: 'Article',
  video: 'Video',
  submit: 'Start capture',
  waiting: 'Waiting for desktop',
  capturing: 'Capturing on desktop…',
  saving: 'Saving…',
  saved: 'Saved to Library',
  discard: 'Discard',
  title: 'Title',
  failed: 'Capture failed. Try again.',
  network: 'The desktop could not load this public page.',
  login: 'Sign in or complete verification in the desktop browser, then retry.',
  empty: 'No readable article found.',
  play: 'Open the page on your Mac and manually play a single video.',
  unsupported: 'This video format or stream is unsupported.',
  upgrade: 'Update the desktop app to capture pages. You can still add bookmarks.',
  offline: 'Cannot verify the result. Reconnect and check this request again.',
  expired: 'Capture expired or the desktop restarted. Start again.',
  images: 'Images unavailable',
  retry: 'Check again',
  invalid: 'Check the public URL, title or folder.',
  busy: 'Desktop capture is busy. Please retry later.',
  review: 'Review before saving',
  folder: 'Folder',
}
const zh: Record<keyof typeof en, string> = {
  capture: '在电脑上采集',
  article: '文章',
  video: '视频',
  submit: '开始采集',
  waiting: '等待电脑接收',
  capturing: '电脑正在采集…',
  saving: '正在保存…',
  saved: '已保存到资料库',
  discard: '丢弃',
  title: '标题',
  failed: '采集失败，请重试。',
  network: '电脑无法加载此公开网页。',
  login: '请在电脑的知止浏览器中登录或完成验证，再重试。',
  empty: '未找到可阅读的正文。',
  play: '请在 Mac 上打开网页，手动播放单个视频后采集。',
  unsupported: '暂不支持此视频格式或直播流。',
  upgrade: '请更新电脑端知止后再采集。现在仍可添加书签。',
  offline: '暂时无法确认结果。请重连后再次查询本次请求。',
  expired: '采集已过期或电脑端已重启，请重新采集。',
  images: '图片加载失败',
  retry: '再次查询',
  invalid: '请检查公开网址、标题或文件夹。',
  busy: '电脑采集任务已满，请稍后再试。',
  review: '审阅后保存',
  folder: '文件夹',
}
const response = z.object({
  retry: z
    .strictObject({
      action: z.literal('save'),
      id: z.uuid(),
      version: z.uuid(),
      title: z.string(),
      folderId: z.string().nullable(),
    })
    .optional(),
  state: z.enum(['capturing', 'review', 'saving', 'saved', 'discarded', 'failed']),
  version: z.uuid().optional(),
  title: z.string().optional(),
  url: z.string().optional(),
  body: z.string().optional(),
  durationMs: z.number().optional(),
  byteLength: z.number().optional(),
  failures: z.number().optional(),
  error: z.enum(['network', 'login', 'failed', 'empty', 'play', 'unsupported']).optional(),
})
type Review = z.infer<typeof response>
type Request =
  | { action: 'start'; mode: 'article' | 'video'; url: string; id: string }
  | { action: 'status' | 'discard'; id: string }
  | { action: 'save'; id: string; version: string; title: string; folderId: string | null }

/** Keep unconfirmed content in memory and retain only the opaque request ID across navigation. */
export function Capture({ folders, folder }: { folders: LibraryFolder[]; folder: LibraryFolderId | null }) {
  const { t, pushToast } = useMobileApp()
  const tc = useDomainTranslator(en, zh)
  const runtime = useMobileRuntime()
  const key = 'tn.capture.' + runtime?.host.id
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<'article' | 'video'>('article')
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const [target, setTarget] = useState<string | null>(folder)
  const [item, setItem] = useState<Review | null>(null)
  const [error, setError] = useState<keyof typeof en | null>(null)
  const [pending, setPending] = useState<Request | null>(null)
  const [id, setId] = useState(() => sessionStorage.getItem(key))
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  function forget() {
    sessionStorage.removeItem(key)
    setId(null)
    setItem(null)
    setPending(null)
    setError(null)
    setTitle('')
  }
  async function send(input: Request) {
    if (inFlight.current || !runtime?.deviceFetch) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    setPending(input)
    if (input.action === 'start') {
      setId(input.id)
      sessionStorage.setItem(key, input.id)
    }
    try {
      const res = await runtime.deviceFetch('/api/library-capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
        cache: 'no-store',
        redirect: 'error',
      })
      if (!alive.current) return
      if (!res.ok) {
        if (res.status === 404 || res.status === 405 || res.status === 429 || res.status === 400) {
          forget()
          setError(
            res.status === 429
              ? 'busy'
              : res.status === 400
                ? 'invalid'
                : input.action === 'start'
                  ? 'upgrade'
                  : 'expired',
          )
        } else if (res.status === 422) {
          setError('invalid')
          setPending(null)
        } else setError('offline')
        return
      }
      const row = response.parse(await res.json())
      if (!alive.current) return
      setPending(null)
      if (row.state === 'saved' || row.state === 'discarded') {
        forget()
        setOpen(false)
        setUrl('')
        if (row.state === 'saved') pushToast(tc('saved'), 'success')
        return
      }
      if (row.state === 'failed') {
        forget()
        setError(row.error ?? 'failed')
        return
      }
      if (row.retry) {
        setPending(row.retry)
        setError('offline')
        setTitle(row.retry.title)
        setTarget(row.retry.folderId)
      } else if (row.state === 'review' && row.version !== item?.version) setTitle(row.title ?? '')
      setItem(row)
    } catch (_error) {
      if (alive.current) setError('offline')
    } finally {
      inFlight.current = false
      if (alive.current) setBusy(false)
    }
  }
  useEffect(() => {
    if (!open || !id || busy || error || item?.state === 'review') return
    const timer = setTimeout(
      () => {
        void send({ action: 'status', id })
      },
      item ? 1600 : 0,
    )
    return () => clearTimeout(timer)
  }, [open, id, busy, error, item])
  return (
    <>
      <Button
        size="sm"
        onClick={() => {
          if (!id) setTarget(folder)
          setOpen(true)
        }}
      >
        {tc(id ? 'retry' : 'capture')}
      </Button>
      <BottomSheet
        open={open}
        title={tc(item?.state === 'review' ? 'review' : 'capture')}
        onClose={() => setOpen(false)}
      >
        <div className="tnm-stack">
          {error && <p role="alert">{tc(error)}</p>}
          {!id && (
            <>
              <SegmentedControl
                value={mode}
                onChange={setMode}
                options={(['article', 'video'] as const).map(value => ({ value, label: tc(value) }))}
              />
              <input
                type="url"
                className="tnm-input"
                placeholder="https://…"
                value={url}
                onChange={e => setUrl(e.target.value)}
              />
              <Button
                disabled={busy || !url.trim()}
                onClick={() => {
                  void send({ action: 'start', mode, url: url.trim(), id: randomUUID() })
                }}
              >
                {tc('submit')}
              </Button>
            </>
          )}
          {id && !error && item?.state !== 'review' && (
            <span role="status">{tc(item?.state === 'saving' ? 'saving' : item ? 'capturing' : 'waiting')}</span>
          )}
          {id && error === 'offline' && (
            <Button
              disabled={busy}
              onClick={() => {
                void send(pending ?? { action: 'status', id })
              }}
            >
              {tc('retry')}
            </Button>
          )}
          {id && item?.state === 'review' && (
            <>
              <div className="tnm-meta" style={{ overflowWrap: 'anywhere' }}>
                {item.url}
              </div>
              <label>
                {tc('title')}
                <input
                  className="tnm-input"
                  disabled={!!pending}
                  maxLength={255}
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                />
              </label>
              <label>
                {tc('folder')}
                <select
                  className="tnm-input"
                  disabled={!!pending}
                  value={target ?? ''}
                  onChange={e => setTarget(e.target.value || null)}
                >
                  <option value="">{t('libraryUnfiled')}</option>
                  {folders.map(row => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </select>
              </label>
              {item.body && <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{item.body}</div>}
              {!!item.failures && (
                <span>
                  {tc('images')} · {item.failures}
                </span>
              )}
              {item.durationMs && item.byteLength && (
                <span>
                  {Math.round(item.durationMs / 1000)} s · {(item.byteLength / 1048576).toFixed(1)} MB
                </span>
              )}
              <Button
                disabled={!!pending || busy || !title.trim() || !item.version}
                onClick={() => {
                  if (item.version)
                    void send({ action: 'save', id, title: title.trim(), folderId: target, version: item.version })
                }}
              >
                {t('save')}
              </Button>
            </>
          )}
          {id && item?.state !== 'saving' && pending?.action !== 'save' && (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                void send({ action: 'discard', id })
              }}
            >
              {tc('discard')}
            </Button>
          )}
        </div>
      </BottomSheet>
    </>
  )
}
