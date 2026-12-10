/** Save an observed Browser page to Library and retain unresolved submissions across tab changes. */
import {
  Button, IconSaveOutlineRegular, IconWarningOutlineRegular, Toast, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { brandString } from '@deepseek-ai/dsh-brand'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { LibraryCommand, LibraryCommandId } from '@deepseek-ai/dsh-true-north-library/types'
import type { CaptureActions } from './types.ts'

type BrowserPage = NonNullable<PropsRuntime<'sidebar.browser.toolbar.action'>['page']>
type Request = {
  command: Extract<LibraryCommand, { kind: 'saveUrlBookmark' }>
  id: LibraryCommandId
}
type ResultKey = 'bookmarkSaved' | 'bookmarkExisting' | 'bookmarkUnknown' | 'bookmarkRefused'
type BookmarkState = {
  pending: Request | null
  saving: boolean
  notice: { key: ResultKey; sequence: number } | null
}
type BookmarkActions = {
  hooks: { bookmark: ObservableSnapshot<BookmarkState> }
  save: (page: BrowserPage | null) => Promise<void>
  dismiss: (sequence: number) => void
}

/**
 * Keep the exact URL, title and command identity until Library acknowledges the write.
 * @param execute - The existing Library mutation operation.
 * @returns Window-local state and actions shared by Browser tabs and shell feedback.
 */
export function createBookmarkActions(execute: CaptureActions['execute']): BookmarkActions {
  const state = createSnapshotStore<BookmarkState>({ pending: null, saving: false, notice: null })
  let sequence = 0
  return {
    hooks: { bookmark: state },
    save: async (page) => {
      const current = state.getSnapshot()
      if (current.saving) return
      const request = current.pending ?? (page && {
        command: { kind: 'saveUrlBookmark' as const, url: page.url, title: page.title },
        id: brandString<LibraryCommandId>(randomUUID()),
      })
      if (!request) return
      state.set({ saving: true, pending: request, notice: null })
      let key: ResultKey = 'bookmarkUnknown'
      try {
        const result = await execute(request.command, request.id)
        if (result.ok) {
          const { status } = result.value
          key = status === 'applied' ? 'bookmarkSaved' : status === 'noop' ? 'bookmarkExisting' : 'bookmarkRefused'
        }
      } catch (_error) {
        // The write can commit before a response reaches this window.
      }
      state.set({
        saving: false,
        pending: key === 'bookmarkUnknown' ? request : null,
        notice: { key, sequence: ++sequence },
      })
    },
    dismiss: (serial) => {
      const current = state.getSnapshot()
      if (current.notice?.sequence === serial) state.set({ ...current, notice: null })
    },
  }
}

/**
 * Save a visible document without reading its body.
 * @param props - Browser-owned metadata and Library's retained write action.
 * @returns An action that sends only the observed URL and title.
 */
export function BookmarkAction(props: PropsRuntime<'sidebar.browser.toolbar.action'>
  & PropsLocale<'trueNorthLibraryCapture'> & InjectFace<BookmarkActions>) {
  const { pending, saving } = props.useBookmark(state => state)
  const label = props.t(saving ? 'bookmarkSaving' : pending ? 'bookmarkRetry' : 'bookmark')
  return <Tooltip label={label} side="top" portal allowPlacement={props.allowToolbarTooltip}>
    <Button size="sm" aria-label={label} disabled={!props.active || saving || !props.page && !pending}
      onClick={() => { if (props.active) void props.save(props.page) }}>
      <IconSaveOutlineRegular size={14} />
    </Button>
  </Tooltip>
}

/**
 * Report bookmark completion even if the user switches tabs while saving.
 * @param props - Bookmark state and dismissal scoped to this message.
 * @returns The current result notification, if any.
 */
export function BookmarkNotice(props: PropsLocale<'trueNorthLibraryCapture'> & InjectFace<BookmarkActions>) {
  const notice = props.useBookmark(state => state.notice)
  if (!notice) return null
  const success = notice.key === 'bookmarkSaved' || notice.key === 'bookmarkExisting'
  return <Toast key={notice.sequence} text={props.t(notice.key)}
    {...success ? { tone: 'success' as const } : { icon: <IconWarningOutlineRegular /> }}
    onDone={() => { props.dismiss(notice.sequence) }} />
}
