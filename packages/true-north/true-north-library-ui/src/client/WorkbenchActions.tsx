/** Edit an exact Library record in the workbench without replacing the main page. */
import { useState } from 'react'
import { Button, InlineNotice, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { TrueNorthEntityTarget } from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import { LibraryRecordFields, submitLibraryEditor } from './LibraryPage.tsx'
import type { LibraryEditor, LibraryStoreProps } from './store.ts'
import type { LibraryActions } from './types.ts'
import type {} from './resource.ts'
import css from './LibraryPage.module.css'

/** Current exact editor read and revision-checked Library writes. */
export interface LibraryWorkbenchActions {
  readEditor: (target: TrueNorthEntityTarget, signal: AbortSignal) => Promise<LibraryEditor | null>
  execute: LibraryActions['execute']
}

/**
 * Review and submit one exact Library record independently of the main page.
 * @param props - Exact record lifetime, retained form, and existing Library operations.
 * @returns An Edit action and its workbench-owned form.
 */
export function LibraryWorkbenchEditor(props: PropsRuntime<'trueNorth.workbench.recordActions'>
  & PropsLocale<'trueNorthLibrary'> & LibraryStoreProps & InjectFace<LibraryWorkbenchActions>) {
  const { actions, signal, t } = props
  const [loading, setLoading] = useState(false)
  const [resultNotice, setResultNotice] = useState<'notFound' | 'loadFailed' | 'saved' | null>(null)
  const state = props.useStore(value => value)
  const selected = state.editor
  const editor = selected && (selected.kind === 'bookmark' || selected.kind === 'folder' || selected.kind === 'rename')
      && String(props.target.id) === selected.record?.id
    ? selected
    : null
  const locked = state.busy || state.pending !== null
  const folders = props.useResource<'true-north-library'>('dsh-resource://true-north-library/snapshot').value?.folders ?? []
  const aborted = (): boolean => signal.aborted
  const read = async (): Promise<void> => {
    if (loading || locked || aborted()) return
    setLoading(true)
    setResultNotice(null)
    try {
      const next = await props.readEditor(props.target, signal)
      if (aborted()) return
      if (next) actions.open(next)
      else setResultNotice('notFound')
    } catch (_error) {
      if (!aborted()) setResultNotice('loadFailed')
    } finally {
      if (!aborted()) setLoading(false)
    }
  }
  const save = async (): Promise<void> => {
    if (aborted() || state.busy || !editor) return
    if (await submitLibraryEditor(editor, state.pending, actions, props.execute) && !aborted()) {
      setResultNotice('saved')
      await props.reload()
    }
  }
  const notice = editor ? resultNotice ?? state.notice : resultNotice
  return <>
    <Button size="sm" variant="outline" disabled={loading || locked} onClick={() => { void read() }}>{t('edit')}</Button>
    {!editor && locked && <InlineNotice>{t('finishPreviousEdit')}</InlineNotice>}
    {notice && !editor && <InlineNotice tone={notice === 'saved' ? 'success' : 'danger'}>{t(notice)}</InlineNotice>}
    {props.visible && editor && (
      <Modal open title={t(editor.kind === 'folder' ? 'editFolder' : editor.kind === 'rename' ? 'rename' : 'edit')}
        closeLabel={t('close')} onClose={() => { if (!loading && !locked) actions.close() }}
        className={css.dialog ?? ''} contentClassName={css.dialogContent ?? ''}>
        <form className={css.form} onSubmit={(event) => { event.preventDefault(); void save() }}>
          <fieldset disabled={locked}>
            <LibraryRecordFields editor={editor} t={t} folders={folders} change={actions.edit} />
          </fieldset>
          {notice && <InlineNotice tone="danger">{t(notice)}</InlineNotice>}
          {state.notice === 'conflict' && !state.pending && (
            <Button size="sm" variant="outline" disabled={loading || locked} onClick={() => { void read() }}>{t('reload')}</Button>
          )}
          <div className={css.footer}>
            <Button variant="outline" disabled={loading || locked} onClick={actions.close}>{t('cancel')}</Button>
            <Button type="submit" variant="primary" disabled={loading || state.busy}>{t(state.pending ? 'retry' : 'save')}</Button>
          </div>
        </form>
      </Modal>
    )}
  </>
}
