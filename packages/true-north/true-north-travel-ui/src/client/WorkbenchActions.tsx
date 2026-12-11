/** Edit exactly the selected itinerary record without opening its main page. */
import { useState } from 'react'
import { Button, InlineNotice, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { TravelTripDetail } from '@deepseek-ai/dsh-true-north-travel/types'
import type { TrueNorthEntityTarget } from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import { editorFor } from './commands.ts'
import { EditorFields } from './Fields.tsx'
import type { TravelEditor, TravelStoreProps } from './store.ts'
import css from './Travel.module.css'

/** Resolve a reviewed editor for exactly the selected trip or child. */
export interface TravelWorkbenchActions {
  readEditor: (target: TrueNorthEntityTarget, signal: AbortSignal) => Promise<TravelEditor | null>
  submit: () => Promise<boolean>
}

/**
 * Build the original domain form for an exact selected resource.
 * @param trip - Authoritative current aggregate.
 * @param target - The user's exact workbench selection.
 * @returns The reviewed editor, or null if the selected child is absent.
 */
export function travelWorkbenchEditor(trip: TravelTripDetail, target: TrueNorthEntityTarget): TravelEditor | null {
  const find = <T extends { id: string }>(rows: readonly T[]) => rows.find(row => row.id === String(target.id))
  switch (target.collection) {
    case 'trips':
      return String(target.id) === trip.id ? editorFor('trip', trip) : null
    case 'legs': {
      const record = find(trip.legs)
      return record ? editorFor('leg', trip, record) : null
    }
    case 'activities': {
      const record = find(trip.activities)
      return record ? editorFor('activity', trip, record) : null
    }
    case 'purchases': {
      const record = find(trip.purchases)
      return record ? editorFor('purchase', trip, record) : null
    }
    case 'actions': {
      const record = find(trip.actions)
      return record ? editorFor('action', trip, record) : null
    }
    default: return null
  }
}

/**
 * Keep the review specific to the selected record and independent of the full Travel page.
 * @param props - Exact selection lifetime, retained editor and domain operations.
 * @returns The workbench edit action and its revision-bound form.
 */
export function TravelWorkbenchEditor(props: PropsRuntime<'trueNorth.workbench.recordActions'>
  & PropsLocale<'trueNorthTravel'> & TravelStoreProps & InjectFace<TravelWorkbenchActions>) {
  const { actions, signal, t } = props
  const [loading, setLoading] = useState(false)
  const [readNotice, setReadNotice] = useState<'failed' | 'missing' | null>(null)
  const state = props.useStore(value => value)
  const selected = state.editor
  const editor = String(props.target.id) === (selected?.record?.id ?? selected?.trip?.id) ? selected : null
  const locked = state.submitting || state.pending !== null
  const aborted = (): boolean => signal.aborted
  const read = async (): Promise<void> => {
    if (loading || locked || aborted()) return
    setLoading(true)
    setReadNotice(null)
    try {
      const next = await props.readEditor(props.target, signal)
      if (aborted()) return
      if (next) actions.open(next)
      else setReadNotice('missing')
    } catch (_error) {
      if (!aborted()) setReadNotice('failed')
    } finally {
      if (!aborted()) setLoading(false)
    }
  }
  const save = async (): Promise<void> => {
    if (aborted() || !editor) return
    if (await props.submit() && !aborted()) await props.reload()
  }
  return <>
    <Button size="sm" variant="outline" disabled={loading || locked} onClick={() => { void read() }}>{t('edit')}</Button>
    {!editor && locked && <InlineNotice>{t('finishPreviousEdit')}</InlineNotice>}
    {readNotice && !editor && <InlineNotice tone="danger">{t(readNotice)}</InlineNotice>}
    {props.visible && editor && (
      <Modal open title={t(editor.title)} closeLabel={t('close')} onClose={() => { if (!loading && !locked) actions.close() }}
        className={css.dialog ?? ''} contentClassName={css.dialogContent ?? ''}>
        <form className={css.form} onSubmit={(event) => { event.preventDefault(); void save() }}>
          <fieldset disabled={locked}>
            <EditorFields editor={editor} t={t} disabled={locked} change={actions.fields} />
          </fieldset>
          {state.notice && <InlineNotice tone="danger">{t(state.notice)}</InlineNotice>}
          {readNotice && <InlineNotice tone="danger">{t(readNotice)}</InlineNotice>}
          {state.notice && !state.pending && (
            <Button size="sm" variant="outline" disabled={loading || locked} onClick={() => { void read() }}>{t('reload')}</Button>
          )}
          <div className={css.footer}>
            <Button variant="outline" disabled={loading || locked} onClick={actions.close}>{t('cancel')}</Button>
            <Button type="submit" variant="primary" disabled={loading || state.submitting}>
              {t(state.pending ? 'retry' : 'confirm')}
            </Button>
          </div>
        </form>
      </Modal>
    )}
  </>
}
