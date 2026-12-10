/** Exact Growth record editing in the workbench uses an independent form store. */
import { brandString } from '@deepseek-ai/dsh-brand'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { Button, InlineNotice, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsStore } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { GrowthCollection, GrowthCommandId } from '@deepseek-ai/dsh-true-north-growth/types'
import type {} from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import { GrowthForm } from './GrowthForm.tsx'
import { editGrowth, editorCommand } from './model.ts'
import { AssociationRecovery } from './WorkflowFields.tsx'
import type { createGrowthUiStore } from './store.ts'
import type { GrowthUiActions } from './types.ts'
import type { GrowthWorkflowPorts, GrowthWorkflowSelection } from './workflow.ts'
import css from './Growth.module.css'

/** Domain and Workflow review operations for the workbench form store alone. */
export interface WorkbenchGrowthActions {
  collections: readonly GrowthCollection[]
  dispatch: GrowthUiActions['dispatch']
  workflowLabel: GrowthWorkflowPorts['label']
  reviewAssociation: (selection: GrowthWorkflowSelection) => void
}

/**
 * @param props - Exact tab occurrence, independent draft store and committed domain resources.
 * @returns A reviewed edit form for the record displayed in the workbench.
 */
export function WorkbenchRecordActions({
  t, target, signal, visible, reload, collections, useResource, useStore, actions, dispatch, workflowLabel, reviewAssociation,
}: PropsRuntime<'trueNorth.workbench.recordActions'> &
  PropsLocale<'trueNorthGrowth'> &
  PropsRenderFactories &
  PropsStore<ReturnType<typeof createGrowthUiStore>> &
  InjectFace<WorkbenchGrowthActions>) {
  const editor = useStore(state => state.editor)
  const request = useStore(state => state.request)
  const busy = useStore(state => state.busy)
  const error = useStore(state => state.error)
  const resource = useResource<'true-north-growth'>('dsh-resource://true-north-growth/snapshot')
  const workflows = useResource<'true-north-workflow'>('dsh-resource://true-north-workflow/snapshot')
  const data = resource.value
  const collection = collections.find(item => item === target.collection)
  const record = collection && data?.[collection].find(row => String(row.id) === String(target.id))
  const currentEditor = editor && collection === editor.collection && String(editor.record?.id) === String(target.id)
    ? editor : null
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={!record || busy || (request !== null && currentEditor === null)}
        onClick={() => {
          if (collection && record && !signal.aborted && !currentEditor) actions.edit(editGrowth(collection, record))
        }}
      >
        {t('edit')}
      </Button>
      <Modal
        open={visible && currentEditor !== null}
        title={t('edit')}
        closeLabel={t('close')}
        onClose={() => {
          actions.edit(null)
        }}
      >
        {currentEditor && data && (
          <form
            className={css.form}
            onSubmit={(event) => {
              event.preventDefault()
              if (busy || signal.aborted) return
              try {
                const next = request ?? {
                  id: brandString<GrowthCommandId>(randomUUID()),
                  command: editorCommand(currentEditor),
                  ...(currentEditor.workflow && { workflow: currentEditor.workflow }),
                }
                void dispatch(next, 'editor', Date.now()).then(async (saved) => {
                  if (saved && !signal.aborted) await reload()
                }).catch(() => {
                  if (!signal.aborted) actions.invalid('loadFailed')
                })
              } catch (_error) {
                actions.invalid('invalidInput')
              }
            }}
          >
            <GrowthForm
              editor={currentEditor}
              data={data}
              workflowData={workflows.value}
              workflowFailure={workflows.failure !== undefined}
              workflowLabel={workflowLabel}
              disabled={busy || request !== null}
              onChange={actions.change}
              t={t}
            />
            {request?.domainReceipt && <InlineNotice tone="success">{t('workflowDomainSaved')}</InlineNotice>}
            {request?.association?.result && request.association.result.status !== 'updated' && workflows.value && !busy && (
              <AssociationRecovery
                key={request.association.id}
                association={request.association}
                command={request.command}
                data={workflows.value}
                review={reviewAssociation}
                label={workflowLabel}
                t={t}
              />
            )}
            {error && (
              <InlineNotice
                tone="danger"
                action={error === 'conflict' && record && (
                  <Button size="sm" variant="outline" onClick={() => {
                    actions.change({ ...currentEditor, record })
                  }}>
                    {t('reviewLatest')}
                  </Button>
                )}
              >
                {t(error)}
              </InlineNotice>
            )}
            <div className={css.formActions}>
              <Button variant="outline" disabled={busy || request !== null} onClick={() => { actions.edit(null) }}>
                {t('cancel')}
              </Button>
              <Button type="submit" variant="primary" disabled={busy}>
                {t(request ? 'retry' : 'save')}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </>
  )
}
