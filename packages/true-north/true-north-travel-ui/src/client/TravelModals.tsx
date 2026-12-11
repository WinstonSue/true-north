/** Editor, decision, workflow-request, and itinerary-paste modals for the Travel page. */
import { Button, DesignSelect, InlineNotice, Modal, Textarea } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { BusinessFields } from '@deepseek-ai/dsh-true-north-business/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { EditorFields } from './Fields.tsx'
import type { TravelLocaleKey } from './locales.ts'
import type { TravelEditor, TravelSubmission } from './store.ts'
import css from './Travel.module.css'

/**
 * Render the versioned record editor, confirmation decision, or workflow request modal.
 * @param props - Active editor state, available workflow choices, and submission callbacks.
 * @returns modal dialog for the active travel command.
 */
export function TravelEditorModal({
  editor,
  busy,
  pending,
  notice,
  choices,
  t,
  onClose,
  onFields,
  onWorkflow,
  onReload,
  onSave,
}: PropsLocale<'trueNorthTravel'> & {
  editor: TravelEditor
  busy: boolean
  pending: TravelSubmission | null
  notice: TravelLocaleKey | null
  choices: readonly W.WorkflowDefinition[]
  onClose: () => void
  onFields: (fields: BusinessFields) => void
  onWorkflow: (definitionId: string) => void
  onReload: () => void
  onSave: () => void
}) {
  const isDelete = Boolean(editor.intent?.kind.startsWith('delete'))
  return (
    <Modal
      open
      {...(isDelete ? { tone: 'warning' as const } : {})}
      title={t(editor.title)}
      closeLabel={t('close')}
      onClose={() => {
        if (!busy) onClose()
      }}
      className={css.dialog ?? ''}
      contentClassName={css.dialogContent ?? ''}
    >
      <form
        className={css.form}
        onSubmit={(event) => {
          event.preventDefault()
          onSave()
        }}
      >
        <fieldset disabled={busy || pending !== null}>
          {editor.kind !== 'decision' && editor.kind !== 'request' && (
            <EditorFields editor={editor} t={t} disabled={busy || pending !== null} change={onFields} />
          )}
          {editor.kind === 'decision' && (
            <p className={css.bodyText}>
              {t(
                isDelete
                  ? 'deleteHelp'
                  : editor.intent?.kind === 'applyPurchaseTemplates'
                    ? 'templateHelp'
                    : 'completionHelp',
              )}
            </p>
          )}
          {editor.intent?.kind === 'deleteTrip' && (
            <p className={css.help}>
              {t('deleteCounts', {
                count:
                  (editor.trip?.actions.filter(row => row.externalUri).length ?? 0) +
                  (editor.trip?.purchases.filter(row => row.externalUri).length ?? 0),
              })}
            </p>
          )}
          {editor.workflow && (
            <>
              <p className={css.bodyText}>{t('requestHelp')}</p>
              <label>
                {t('workflow')}
                <DesignSelect
                  aria-label={t('workflow')}
                  showSearch
                  disabled={busy || pending !== null}
                  value={editor.workflow.definitionId}
                  options={[
                    { value: '', label: t('chooseWorkflow') },
                    ...(editor.workflow.definitionId &&
                      !choices.some(value => value.id === editor.workflow?.definitionId)
                      ? [{
                        value: editor.workflow.definitionId,
                        label: `${t('unavailableWorkflow')} · ${editor.workflow.definitionId}`,
                      }]
                      : []),
                    ...choices.map(value => ({ value: value.id, label: value.title })),
                  ]}
                  onChange={onWorkflow}
                />
              </label>
              {choices.length === 0 && (
                <InlineNotice tone="info" role="status">
                  {t('noWorkflow')}
                </InlineNotice>
              )}
            </>
          )}
        </fieldset>
        {notice && <InlineNotice tone="danger">{t(notice)}</InlineNotice>}
        {notice && !pending && (
          <div className={css.actions}>
            <Button size="sm" variant="outline" disabled={busy} onClick={onReload}>
              {t('reload')}
            </Button>
          </div>
        )}
        <div className={css.footer}>
          <Button variant="outline" disabled={busy || pending !== null} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            type="submit"
            variant="primary"
            {...(isDelete ? { tone: 'danger' as const } : {})}
            disabled={busy || (!!editor.workflow && !editor.workflow.definitionId)}
          >
            {t(pending ? 'retry' : editor.workflow ? 'startWorkflow' : 'confirm')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

/**
 * Render the modal that sends pasted raw itinerary text to the assistant for structured extraction.
 * @param props - Draft text state and submit/close callbacks.
 * @returns itinerary paste modal dialog.
 */
export function TravelPasteModal({
  pasted,
  onChange,
  onClose,
  onSubmit,
  t,
}: PropsLocale<'trueNorthTravel'> & {
  pasted: string
  onChange: (value: string) => void
  onClose: () => void
  onSubmit: () => void
}) {
  return (
    <Modal open title={t('pasteItinerary')} closeLabel={t('close')} onClose={onClose}>
      <div className={css.form}>
        <p className={css.bodyText}>{t('pasteHelp')}</p>
        <label>
          {t('pasteText')}
          <Textarea
            rows={8}
            value={pasted}
            onChange={(event) => {
              onChange(event.target.value)
            }}
          />
        </label>
        <div className={css.footer}>
          <Button variant="outline" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" disabled={!pasted.trim()} onClick={onSubmit}>
            {t('sendToAssistant')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
