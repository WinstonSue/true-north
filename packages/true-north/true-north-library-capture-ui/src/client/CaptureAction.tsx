/** Explicit native Browser gesture; no capture starts merely because navigation changed. */
import { useEffect, useLayoutEffect, useRef } from 'react'
import { brandString } from '@deepseek-ai/dsh-brand'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { Button, IconCloseOutlineRegular, IconDownloadOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { BrowserReadId, BrowserReaderId } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import type { LibraryCommandId } from '@deepseek-ai/dsh-true-north-library/types'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-browser/client'
import type { CaptureActions } from './types.ts'
import type { CaptureStoreProps } from './store.ts'
import type { CaptureLocaleKey } from './locales.ts'
import { decodeCapture } from './decode.ts'
import css from './Capture.module.css'

type Props = PropsRuntime<'sidebar.browser.toolbar.action'> & PropsLocale<'trueNorthLibraryCapture'>
  & CaptureStoreProps & InjectFace<CaptureActions>
/**
 * Capture only through the originating Browser's active-document callback.
 * @param props - Owner-supplied admission and root-owned review state.
 * @returns one localized explicit read or review action.
 */
export function CaptureAction(props: Props) {
  const reading = props.useStore(state => state.reading), review = props.useStore(state => state.review)
  const notice = props.useStore(state => state.notice)
  const current = useRef<{ id: BrowserReadId; abort: AbortController; url: string | null } | null>(null)
  useEffect(() => () => { current.current?.abort.abort() }, [])
  useLayoutEffect(() => {
    if (!props.active || !props.readable || current.current && current.current.url !== props.url) current.current?.abort.abort()
  }, [props.active, props.readable, props.url])
  const capture = async (): Promise<void> => {
    if (!props.active) return
    if (review) { props.showReview(); return }
    if (reading || !props.readable) return
    const id = brandString<BrowserReadId>(randomUUID()), abort = new AbortController(), read = props.read
    current.current = { id, abort, url: props.url }
    props.actions.start(id)
    let notice: CaptureLocaleKey | null = null
    try {
      const response = await props.limits()
      if (abort.signal.aborted) return
      if (!response.ok) { notice = 'limitsFailed'; return }
      const limits = response.value.limits
      const policy = {
        maxDocumentBytes: limits.maxDocumentBytes, maxCaptureBytes: limits.maxCaptureBytes,
        maxCaptureAssets: limits.maxCaptureAssets,
      }
      const result = await read({ id, reader: brandString<BrowserReaderId>('library.capture'), input: policy }, abort.signal)
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- Selection can abort while the native read is pending.
      if (abort.signal.aborted) return
      switch (result.status) {
        case 'read': {
          const value = decodeCapture(result.value, policy)
          if (!value || value.document.url !== result.source.url || result.source.url !== props.url) { notice = 'invalid'; return }
          props.actions.received({ id, source: result.source, value, commandId: brandString<LibraryCommandId>(randomUUID()) })
          props.showReview()
          return
        }
        case 'cancelled': return
        case 'unavailable': notice = 'inactive'; return
        case 'failed':
          notice = result.code === 'LIBRARY_EXTRACTION_UNSUPPORTED' ? 'unsupported'
            : result.code === 'LIBRARY_CAPTURE_DOCUMENT_LIMIT' || result.code === 'BROWSER_READ_RESULT_LIMIT' ? 'limit' : 'failed'
          return
        default: return assertNever(result)
      }
    } catch (_error) { if (!abort.signal.aborted) notice = 'failed' }
    finally {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- A later gesture can finish while this cancelled read drains.
      if (current.current?.id === id) current.current = null
      props.actions.stopped(id, notice)
    }
  }
  const ownRead = reading !== null && current.current?.id === reading
  const label = props.t(review ? 'review' : ownRead ? 'stop' : reading ? 'reading' : 'capture')
  return <><Tooltip label={label} side="top" portal allowPlacement={props.allowToolbarTooltip}><Button size="sm" aria-label={label}
    disabled={!props.active || !review && (!props.readable || reading !== null && !ownRead)} onClick={() => {
      if (ownRead) {
        current.current?.abort.abort()
        props.actions.stopped(reading, null)
      } else void capture()
    }}>{ownRead ? <IconCloseOutlineRegular size={14} /> : <IconDownloadOutlineRegular size={14} />}</Button></Tooltip>
  {props.active && !review && notice && <span className={css.notice} role="alert">{props.t(notice)}</span>}</>
}
