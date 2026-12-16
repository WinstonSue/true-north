/** Explicit resource associations, reviewed commands and conflict decisions. */
import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { Button, Checkbox, DesignSelect, InlineNotice, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { WorkflowConflictSuggestion } from '@deepseek-ai/dsh-true-north-workflow-assist/types'
import type { WorkflowActions } from './types.ts'
import { withReviewDefaults } from './store.ts'
import type { WorkflowStoreProps } from './store.ts'
import type { WorkflowLocaleKey } from './locales.ts'
import { Inputs } from './Fields.tsx'
import { definitionText } from './definition-text.ts'
import { ResourcePicker } from './ResourcePicker.tsx'
import css from './Workflow.module.css'

type Common = InjectFace<WorkflowActions> & PropsLocale<'trueNorthWorkflow'> & { close: () => void }
function resultNoticeKey(value: W.WorkflowCommandResult): WorkflowLocaleKey | null {
  switch (value.status) {
    case 'applied':
    case 'noop':
      return null
    case 'conflict':
      return 'conflict'
    case 'notFound':
      return 'notFound'
    case 'rejected':
      return 'validation'
    case 'unavailable':
      return 'unavailable'
    case 'unconfirmed':
      return 'unknown'
    default:
      return assertNever(value)
  }
}

/**
 * Select the published definition used by a resource's future events.
 * @param props - Retained selection and request, current published choices and root-owned submission.
 * @returns an association form that keeps unknown requests frozen for exact retry across navigation.
 */
export function AssociationForm(
  props: Common & WorkflowStoreProps &
    Pick<PropsRuntime<'main'>, 'useResource'> & {
      draftKey: string
      associations: W.WorkflowAssociation[]
      definitions: W.WorkflowDefinition[]
      templates: W.WorkflowCatalogSnapshot['templates']
      resourceKinds: W.WorkflowCatalogSnapshot['resources']
    },
) {
  const { t, draftKey } = props
  const fields = props.useStore(state => state.associationDrafts[draftKey])
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  if (!fields) return null
  const { owner, busy, notice: error } = fields
  const frozen = fields.submission !== null
  const version = Number(fields.version)
  const validVersion = fields.policy !== 'pinned' || (Number.isSafeInteger(version) && version > 0)
  const current = owner
    ? props.associations.find(
      value =>
        value.owner.namespace === owner.namespace && value.owner.kind === owner.kind && value.owner.id === owner.id,
    )
    : undefined
  const changed = (current?.revision ?? null) !== fields.revision
  const reload = (): void => {
    props.actions.reloadAssociation(draftKey, current ?? null)
  }
  const submit = async (): Promise<void> => {
    if (busy || !frozen && (!owner || !fields.definition || !validVersion || changed || error === 'conflict')) return
    if (await props.associate(draftKey) && mounted.current) props.close()
  }
  return (
    <Modal
      open
      title={t('associate')}
      onClose={() => {
        if (!busy) props.close()
      }}
      closeLabel={t('close')}
      className={clsx(css.dialog)}
      contentClassName={clsx(css.dialogContent)}
    >
      <form
        className={css.form}
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <fieldset disabled={busy || frozen}>
          <ResourcePicker
            {...props}
            kinds={props.resourceKinds}
            owner={owner}
            choose={(owner) => { props.actions.editAssociation(draftKey, { owner }) }}
            locked={fields.id !== null || fields.revision !== null || frozen}
            disabled={busy || frozen}
          />
          <label>
            {t('workflow')}
            <DesignSelect
              aria-label={t('workflow')}
              showSearch
              disabled={busy || frozen}
              value={fields.definition}
              options={[
                { value: '', label: t('workflow') },
                ...(fields.definition &&
                  !props.definitions.some(value => value.id === fields.definition && value.currentVersion !== null)
                  ? [{ value: fields.definition, label: `${t('unavailable')} · ${fields.definition}` }]
                  : []),
                ...props.definitions
                  .filter(value => value.currentVersion !== null)
                  .map(value => ({
                    value: value.id,
                    label: definitionText(value, props.templates, props.label).title,
                  })),
              ]}
              onChange={(next) => {
                props.actions.editAssociation(draftKey, { definition: next as W.WorkflowDefinitionId | '' })
              }}
            />
          </label>
          <label>
            {t('policy')}
            <DesignSelect
              aria-label={t('policy')}
              disabled={busy || frozen}
              value={fields.policy}
              options={[
                { value: 'latest_published', label: t('latest') },
                { value: 'pinned', label: t('pinned') },
              ]}
              onChange={(next) => {
                props.actions.editAssociation(draftKey, { policy: next === 'pinned' ? 'pinned' : 'latest_published' })
              }}
            />
          </label>
          {fields.policy === 'pinned' && (
            <label>
              {t('versionNumber')}
              <Input
                type="number"
                min={1}
                step={1}
                value={fields.version}
                onChange={(event) => {
                  props.actions.editAssociation(draftKey, { version: event.target.value })
                }}
              />
            </label>
          )}
          <Checkbox
            className={css.checkOption}
            label={t('enabled')}
            checked={fields.enabled}
            onChange={(enabled) => {
              props.actions.editAssociation(draftKey, { enabled })
            }}
          />
        </fieldset>
        {error && error !== 'unknown' && (
          <InlineNotice tone="danger">{t(error)}</InlineNotice>
        )}
        {frozen && !busy && (
          <InlineNotice tone="warning" role="status">{t('unknown')}</InlineNotice>
        )}
        {!frozen && (changed || error === 'conflict') && (
          <div className={css.form}>
            <p className={css.help}>{t(current && fields.revision === null ? 'associationExists' : 'conflict')}</p>
            <p className={css.help}>{t('reloadHelp')}</p>
            <div className={css.actions}>
              <Button size="sm" variant="outline" disabled={busy} onClick={reload}>
                {t('reload')}
              </Button>
            </div>
          </div>
        )}
        <div className={css.footer}>
          <Button variant="outline" disabled={busy} onClick={props.close}>
            {t('cancel')}
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={busy || !frozen && (!owner || !fields.definition || !validVersion || changed || error === 'conflict')}
          >
            {t(frozen ? 'retry' : 'saveAssociation')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

/**
 * Review a frozen plan's paired command using its pinned field declarations.
 * @param props - Durable confirmation state and renderer-owned unsubmitted field drafts.
 * @returns an explicit confirmation form; unknown outcomes retain the exact submitted input.
 */
export function WorkspaceForm(
  props: Common & WorkflowStoreProps & { workspace: W.WorkflowWorkspace; plan: W.WorkflowPlan },
) {
  const { workspace, plan, t } = props
  const draft = props.useStore(state => state.workspaceDrafts[workspace.id])
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useState<WorkflowLocaleKey | null>(null)
  if (!draft) return null
  const frozen = workspace.status === 'confirming' || draft.submission !== null
  const finished = !['pending', 'open', 'confirming'].includes(workspace.status)
  const schema =
    plan.pins.commands[workspace.commandId]?.inputSchema ??
    plan.pins.workspaces[workspace.contributionId]?.inputSchema ??
    {}
  const fields =
    frozen || finished ? (workspace.submittedInput ?? draft.submission?.fields ?? workspace.state) : draft.fields
  const invalid = Object.values(draft.raw).some(value => value.error)
  const submit = async (confirm: boolean): Promise<void> => {
    setBusy(true)
    setNotice(null)
    try {
      if (confirm) {
        props.actions.submitWorkspace(workspace.id, fields)
        const result = await props.confirm(workspace.id, draft.submission?.revision ?? draft.revision, fields)
        if (!result.ok) {
          setNotice('unknown')
          return
        }
        if (result.value.status !== 'unconfirmed') props.actions.settleWorkspace(workspace.id)
        const message = resultNoticeKey(result.value)
        if (!message) props.close()
        else setNotice(message)
      } else {
        const result = await props.saveWorkspace(workspace.id, draft.revision, fields)
        if (!result.ok) {
          setNotice('unknown')
          return
        }
        if (result.value.status === 'updated') {
          props.actions.reloadWorkspace(result.value.value)
          setNotice('saved')
        } else setNotice(result.value.status === 'conflict' ? 'conflict' : 'notFound')
      }
    } catch (_error) {
      setNotice('unknown')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      open
      title={t('reviewTitle')}
      onClose={() => {
        if (!busy) props.close()
      }}
      closeLabel={t('close')}
      className={clsx(css.dialog)}
      contentClassName={clsx(css.dialogContent)}
    >
      <div className={css.form}>
        <p className={css.bodyText}>{props.label(plan.pins.workspaces[workspace.contributionId]?.nameKey, workspace.contributionId)}</p>
        {frozen && (
          <InlineNotice tone="info" role="status">{t('confirming')}</InlineNotice>
        )}
        <Inputs
          schema={schema}
          fields={fields}
          t={t}
          label={props.label}
          disabled={busy || frozen || finished}
          change={(value) => {
            props.actions.workspaceFields(workspace.id, value)
          }}
          raw={frozen || finished ? {} : draft.raw}
          stage={(path, value) => {
            props.actions.workspaceRaw(workspace.id, path, value)
          }}
        />
        {notice && (
          <InlineNotice tone={notice === 'saved' ? 'success' : 'danger'} role="alert">
            {t(notice)}
          </InlineNotice>
        )}
        {workspace.revision !== draft.revision && !frozen && !finished && (
          <div className={css.form}>
            <p className={css.help}>{t('conflict')}</p>
            <p className={css.help}>{t('reloadHelp')}</p>
            <div className={css.actions}>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  props.actions.reloadWorkspace(withReviewDefaults(workspace,plan))
                  setNotice(null)
                }}
              >
                {t('reload')}
              </Button>
            </div>
          </div>
        )}
        <div className={css.footer}>
          <Button variant="outline" disabled={busy} onClick={props.close}>
            {t('close')}
          </Button>
          {!frozen && (
            <Button
              variant="outline"
              disabled={busy || invalid || finished}
              onClick={() => {
                void submit(false)
              }}
            >
              {t('saveReview')}
            </Button>
          )}
          <Button
            variant="primary"
            disabled={busy || (invalid && !frozen) || finished}
            onClick={() => {
              void submit(true)
            }}
          >
            {t(frozen ? 'retry' : 'confirm')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}

/**
 * Apply one supported decision to the exact conflict the user reviewed.
 * @param props - Current ticket and revision-checked resolution operation.
 * @returns an explicit decision form with no preselected destructive action.
 */
export function ConflictForm(
  props: InjectFace<Pick<WorkflowActions, 'resolve' | 'label' | 'investigate'>> &
    PropsLocale<'trueNorthWorkflow'> & {
      close: () => void
      ticket: W.WorkflowConflictTicket
      suggestion?: WorkflowConflictSuggestion
    },
) {
  const { ticket, t } = props
  const [reviewed, setReviewed] = useState(ticket)
  const [useSuggestion, setUseSuggestion] = useState(props.suggestion !== undefined)
  const initial =
    props.suggestion?.ticketId === ticket.id &&
    props.suggestion.ticketRevision === ticket.revision &&
    ticket.allowedActions.includes(props.suggestion.action)
      ? props.suggestion
      : undefined
  const [action, setAction] = useState<W.ConflictAction | ''>(initial?.action ?? ''),
    [revision, setRevision] = useState(
      initial?.expectedRevision ?? (ticket.result.status === 'conflict' ? (ticket.result.actualRevision ?? '') : ''),
    )
  const [activity, setActivity] = useState<'decision' | 'investigation' | null>(null),
    [notice, setNotice] = useState<WorkflowLocaleKey | null>(null)
  const busy = activity !== null
  const changed =
    reviewed.id !== ticket.id ||
    reviewed.revision !== ticket.revision ||
    Boolean(
      useSuggestion &&
        props.suggestion &&
        (props.suggestion.ticketId !== reviewed.id || props.suggestion.ticketRevision !== reviewed.revision),
    )
  const disabled = busy || changed || ticket.status !== 'open'
  const submit = async (): Promise<void> => {
    if (disabled || !action || !reviewed.allowedActions.includes(action)) return
    setActivity('decision')
    setNotice(null)
    try {
      const result = await props.resolve({
        ticketId: reviewed.id,
        revision: reviewed.revision,
        action,
        ...(revision ? { expectedRevision: revision } : {}),
      })
      if (!result.ok) setNotice('unknown')
      else {
        const message = resultNoticeKey(result.value)
        if (message) setNotice(message)
        else props.close()
      }
    } catch (_error) {
      setNotice('unknown')
    } finally {
      setActivity(null)
    }
  }
  const investigate = async (): Promise<void> => {
    if (disabled) return
    setActivity('investigation')
    setNotice(null)
    try {
      const result = await props.investigate({ ticketId: reviewed.id, revision: reviewed.revision })
      if (!result.ok) setNotice('unknown')
      else {
        switch (result.value.status) {
          case 'started':
          case 'existing':
            props.close()
            break
          case 'conflict':
            setNotice('conflict')
            break
          case 'unavailable':
            setNotice('unavailable')
            break
          default:
            assertNever(result.value)
        }
      }
    } catch (_error) {
      setNotice('unknown')
    } finally {
      setActivity(null)
    }
  }
  return (
    <Modal
      open
      title={t('conflictTitle')}
      closeLabel={t('close')}
      onClose={() => {
        if (!busy) props.close()
      }}
      className={clsx(css.dialog)}
      contentClassName={clsx(css.dialogContent)}
    >
      <div className={css.form}>
        <p>
          {props.label(undefined, reviewed.commandId)} · {reviewed.nodeKey}
        </p>
        <pre className={css.json}>{JSON.stringify(reviewed.diagnostic, null, 2)}</pre>
        {props.suggestion && (
          <div className={css.form}>
            <p>
              {t('suggestedDecision')}: {t(props.suggestion.action)}
            </p>
            <p className={css.help}>{props.suggestion.reason}</p>
          </div>
        )}
        <label>
          {t('decide')}
          <DesignSelect
            aria-label={t('decide')}
            value={action}
            disabled={disabled}
            options={[
              { value: '', label: t('decide') },
              ...reviewed.allowedActions.map(value => ({ value, label: t(value) })),
            ]}
            onChange={(next) => {
              setAction(next as W.ConflictAction | '')
            }}
          />
        </label>
        {(action === 'retryWithRevision' || action === 'acceptCurrent') && (
          <label>
            {t('reviewedRevision')}
            <Input
              value={revision}
              disabled={disabled}
              onChange={(event) => {
                setRevision(event.target.value)
              }}
            />
          </label>
        )}
        {notice && <InlineNotice tone="danger">{t(notice)}</InlineNotice>}
        {changed && (
          <div className={css.form}>
            <InlineNotice tone="warning" role="status">{t('conflict')}</InlineNotice>
            <p className={css.help}>{t('reloadHelp')}</p>
            <div className={css.actions}>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setReviewed(ticket)
                  setUseSuggestion(false)
                  setAction('')
                  setRevision(ticket.result.status === 'conflict' ? (ticket.result.actualRevision ?? '') : '')
                  setNotice(null)
                }}
              >
                {t('reload')}
              </Button>
            </div>
          </div>
        )}
        <p className={css.help}>{t('investigationHelp')}</p>
        <div className={css.footer}>
          <Button variant="outline" disabled={busy} onClick={props.close}>
            {t('cancel')}
          </Button>
          <Button
            variant="outline"
            disabled={disabled}
            onClick={() => {
              void investigate()
            }}
          >
            {t(activity === 'investigation' ? 'openingInvestigation' : 'investigate')}
          </Button>
          <Button
            variant="primary"
            disabled={disabled || !action}
            onClick={() => {
              void submit()
            }}
          >
            {t('decide')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}

/**
 * Compensate only after explicit review of the selected execution revision.
 * @param props - Reviewed plan and native inverse-operation admission.
 * @returns the confirmation dialog with version conflicts and unknown outcomes retained visibly.
 */
export function RollbackForm(props: Common & { plan: W.WorkflowPlan }) {
  const { plan, t } = props
  const [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState<WorkflowLocaleKey | null>(null)
  const submit = async (): Promise<void> => {
    setBusy(true)
    setNotice(null)
    try {
      const result = await props.rollback(plan.id, plan.revision)
      if (!result.ok) setNotice('unknown')
      else {
        const message = resultNoticeKey(result.value)
        if (message) setNotice(message)
        else props.close()
      }
    } catch (_error) {
      setNotice('unknown')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      open
      tone="warning"
      title={t('rollbackTitle')}
      closeLabel={t('close')}
      onClose={() => {
        if (!busy) props.close()
      }}
      className={clsx(css.dialog)}
      contentClassName={clsx(css.dialogContent)}
    >
      <div className={css.form}>
        <p className={css.bodyText}>{t('rollbackHelp')}</p>
        <p className={css.technical}>
          {plan.origin.kind === 'composition' ? plan.origin.input.title : plan.id} · {t(`status.${plan.status}`)}
        </p>
        <Checkbox
          className={css.checkOption}
          label={t('rollbackConfirm')}
          checked={confirmed}
          disabled={busy}
          onChange={setConfirmed}
        />
        {notice && <InlineNotice tone="danger">{t(notice)}</InlineNotice>}
        <div className={css.footer}>
          <Button variant="outline" disabled={busy} onClick={props.close}>
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            tone="danger"
            disabled={busy || !confirmed}
            onClick={() => {
              void submit()
            }}
          >
            {t('rollback')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
