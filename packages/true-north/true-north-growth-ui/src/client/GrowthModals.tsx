/** Reviewed mutation, workflow-plan confirmation, and batch-completion dialogs for Growth. */
import { Button, InlineNotice, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsStore } from '@deepseek-ai/dsh-client-store'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type * as G from '@deepseek-ai/dsh-true-north-growth/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { GrowthLocaleKey } from './locales.ts'
import type { GrowthEditor } from './model.ts'
import type { createGrowthUiStore, GrowthRequest } from './store.ts'
import type { GrowthPageActions } from './types.ts'
import { CompletionTime } from './CompletionTime.tsx'
import { GrowthForm } from './GrowthForm.tsx'
import { AssociationRecovery } from './WorkflowFields.tsx'
import css from './Growth.module.css'

type StoreActions = PropsStore<ReturnType<typeof createGrowthUiStore>>['actions']
type Text = PropsLocale<'trueNorthGrowth'>['t']

/** Pending workflow plan decision surfaced before overwriting or deleting a linked Growth item. */
export interface GrowthWorkflowReview {
  request: GrowthRequest
  plans: { id: W.WorkflowPlanId; revision: number }[]
}

/**
 * Render the Growth record editor/confirmation modal and batch-complete modal.
 * @param props - Active editor, pending request, review state, batch state, and submission callbacks.
 * @returns Fragment containing both Growth dialogs.
 */
export function GrowthModals({
  editor,
  isDelete,
  data,
  workflowData,
  workflowFailure,
  workflowLabel,
  reviewAssociation,
  review,
  setReview,
  preparing,
  busy,
  request,
  error,
  batch,
  setBatch,
  selectedCount,
  actions,
  decide,
  prepare,
  submit,
  batchRun,
  t,
}: {
  editor: GrowthEditor | null
  isDelete: boolean
  data: G.GrowthSnapshot | undefined
  workflowData: W.WorkflowSnapshot | undefined
  workflowFailure: boolean
  workflowLabel: GrowthPageActions['workflow']['label']
  reviewAssociation: GrowthPageActions['reviewAssociation']
  review: GrowthWorkflowReview | null
  setReview: (next: GrowthWorkflowReview | null) => void
  preparing: boolean
  busy: boolean
  request: GrowthRequest | null
  error: GrowthLocaleKey | null
  batch: boolean
  setBatch: (next: boolean) => void
  selectedCount: number
  actions: StoreActions
  decide: (choice: 'keep' | 'rollback') => void
  prepare: (pending: GrowthRequest) => Promise<unknown>
  submit: () => Promise<unknown>
  batchRun: () => Promise<unknown>
  t: Text
}) {
  return (
    <>
      <Modal
        open={editor !== null}
        {...(isDelete ? { tone: 'warning' as const } : {})}
        title={
          review
            ? t('workflowPlansTitle')
            : editor?.action === 'edit'
              ? t(editor.record ? 'edit' : 'add')
              : t('confirmAction')
        }
        closeLabel={t('close')}
        onClose={() => {
          if (!preparing) {
            setReview(null)
            actions.edit(null)
          }
        }}
      >
        {review ? (
          <div className={css.form}>
            <p>{t('workflowPlansHelp')}</p>
            <p>{review.plans.length}</p>
            <div className={css.formActions}>
              <Button
                variant="outline"
                onClick={() => {
                  setReview(null)
                }}
              >
                {t('cancel')}
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  decide('keep')
                }}
              >
                {t('workflowKeep')}
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  decide('rollback')
                }}
              >
                {t('workflowRollback')}
              </Button>
            </div>
          </div>
        ) : (
          editor &&
          data && (
            <form
              className={css.form}
              onSubmit={(event) => {
                event.preventDefault()
                void submit()
              }}
            >
              {editor.action === 'edit' ? (
                <GrowthForm
                  editor={editor}
                  data={data}
                  workflowData={workflowData}
                  workflowFailure={workflowFailure}
                  workflowLabel={workflowLabel}
                  disabled={busy || preparing || request !== null}
                  onChange={actions.change}
                  t={t}
                />
              ) : (
                <p>
                  {editor.name} ·{' '}
                  {t(
                    editor.action === 'delete'
                      ? editor.collection === 'repeats'
                        ? 'workflowRepeatDelete'
                        : editor.record &&
                            'planDate' in editor.record &&
                            editor.record.source.kind === 'repeat' &&
                            editor.record.status === 'todo'
                          ? 'deleteRepeatOccurrenceDescription'
                          : 'deleteDescription'
                      : editor.action,
                  )}
                </p>
              )}
              {editor.completionTime !== 'default' && (editor.collection === 'todos' || editor.collection === 'habits') && editor.action === 'complete' && (
                <CompletionTime
                  editor={editor}
                  disabled={busy || preparing || request !== null}
                  change={actions.change}
                  t={t}
                />
              )}
              {request?.domainReceipt && (
                <InlineNotice tone="success" role="status">
                  {t('workflowDomainSaved')}
                </InlineNotice>
              )}
              {request?.association?.result &&
                request.association.result.status !== 'updated' &&
                workflowData &&
                !busy && (
                <AssociationRecovery
                  key={request.association.id}
                  association={request.association}
                  command={request.command}
                  data={workflowData}
                  label={workflowLabel}
                  review={reviewAssociation}
                  t={t}
                />
              )}
              {request?.decision?.failure && request.decision.failure !== 'unknown' && !busy && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void prepare(request)
                  }}
                >
                  {t('workflowPlansTitle')}
                </Button>
              )}
              {error && (
                <InlineNotice
                  tone="danger"
                  action={
                    error === 'conflict' && editor.record ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          const current = data[editor.collection].find(row => row.id === editor.record?.id)
                          if (current) actions.change({ ...editor, record: current })
                        }}
                      >
                        {t('reviewLatest')}
                      </Button>
                    ) : undefined
                  }
                >
                  {t(error)}
                </InlineNotice>
              )}
              <div className={css.formActions}>
                <Button
                  variant="outline"
                  disabled={busy || preparing || request !== null}
                  onClick={() => {
                    actions.edit(null)
                  }}
                >
                  {t('cancel')}
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  {...(isDelete ? { tone: 'danger' as const } : {})}
                  disabled={busy || preparing || (editor.completionTime === 'custom' && !Number.isFinite(Date.parse(editor.doneAt)))}
                >
                  {t(request ? 'retry' : editor.action === 'edit' ? 'save' : 'confirmAction')}
                </Button>
              </div>
            </form>
          )
        )}
      </Modal>
      <Modal
        open={batch}
        title={t('batchComplete')}
        closeLabel={t('close')}
        onClose={() => {
          if (!busy && !request) setBatch(false)
        }}
      >
        <div className={css.form}>
          <p>{t('selectedCount', { count: selectedCount })}</p>
          {error && <InlineNotice tone="danger">{t(error)}</InlineNotice>}
          <div className={css.formActions}>
            <Button
              variant="outline"
              disabled={busy || request !== null}
              onClick={() => {
                setBatch(false)
              }}
            >
              {t('cancel')}
            </Button>
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => {
                void batchRun()
              }}
            >
              {t(request ? 'retry' : 'confirmAction')}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  )
}
