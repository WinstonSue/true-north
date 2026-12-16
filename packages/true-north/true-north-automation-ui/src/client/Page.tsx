/** Native automation authoring uses durable remote records and retained local drafts. */
import { useState } from 'react'
import {
  AccentSurface,
  Button,
  Checkbox,
  DesignDateTimePicker,
  DesignSelect,
  EmptyState,
  IconChevronLeftOutlineMedium,
  IconClockOutlineRegular,
  IconLinkOutlineRegular,
  IconPlusOutlineRegular,
  IconSlidersTwoOutlineRegular,
  InlineNotice,
  Input,
  ListSkeleton,
  Modal,
  Tag,
  Textarea,
  type TagTone,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { brandString } from '@deepseek-ai/dsh-brand'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type * as A from '@deepseek-ai/dsh-true-north-automation/types'
import type { AutomationStoreProps, RuleDraft } from './store.ts'
import type { AutomationActions, AutomationText } from './types.ts'
import css from './Automation.module.css'

type Props = PropsRuntime<'main'> & PropsLocale<'trueNorthAutomation'> & PropsRenderSlots<'trueNorth.automation.header' | 'trueNorth.automation.deliveries' | 'trueNorth.workflow.planStatus'> & AutomationStoreProps & InjectFace<AutomationActions>
const values = (text: string): string[] => text.split(/[,，\n]/u).map(value => value.trim()).filter(Boolean)

function executionLabel(value: string, t: AutomationText): string {
  switch (value) {
    case 'not_started': return t('executionNotStarted')
    case 'starting': return t('executionStarting')
    case 'running': return t('executionRunning')
    case 'settled': return t('executionSettled')
    case 'configuration_blocked': return t('executionConfigurationBlocked')
    case 'unknown': return t('executionUnknown')
    case 'pending': case 'completed': case 'cancelled': case 'failed': case 'blocked': return t(`status.${value}`)
    default: return value
  }
}

function problemLabel(value: string, t: AutomationText): string {
  switch (value) {
    case 'protocol-unavailable': return t('protocolUnavailable')
    case 'protocol-incompatible': return t('protocolIncompatible')
    default: return value
  }
}

function operationTagTone(status: A.AutomationOperation['status']): TagTone {
  switch (status) {
    case 'completed': return 'success'
    case 'pending':
    case 'running':
    case 'waiting_external': return 'info'
    case 'waiting_answer':
    case 'waiting_recheck':
    case 'result_unknown':
    case 'cancel_pending': return 'warning'
    case 'failed':
    case 'blocked': return 'danger'
    case 'cancelled': return 'neutral'
  }
}

function connectionTagTone(status: A.AutomationConnection['status']): TagTone {
  switch (status) {
    case 'available': return 'success'
    case 'unavailable': return 'danger'
    case 'unchecked': return 'warning'
    case 'disabled': return 'neutral'
  }
}

function fields(text: string): A.AutomationFields | null {
  try {
    const value: unknown = JSON.parse(text)
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as A.AutomationFields : null
  } catch (_error) { return null }
}

function ruleDraft(rule?: A.AutomationRuleInput): RuleDraft {
  const input = rule ? structuredClone(rule) : {
    id: brandString<A.AutomationRuleId>(randomUUID()), title: '', enabled: false, source: '', eventTypes: [],
    action: { kind: 'assistant' as const, instructions: '', preset: '' }, outputSchema: {}, derivedEventTypes: [], childRuleIds: [], notificationConnectionIds: [],
  }
  return { rule: input, outputText: JSON.stringify(input.outputSchema, null, 2), eventTypesText: input.eventTypes.join(', '), derivedTypesText: input.derivedEventTypes.join(', '), childRulesText: input.childRuleIds.join(', ') }
}

function connectionDraft(): A.AutomationConnection {
  return { id: brandString<A.AutomationConnectionId>(randomUUID()), kind: 'codenote', name: '', enabled: false, provider: 'codenote', endpoint: '', credentialRef: '', destination: '', status: 'unchecked', problem: null }
}

/**
 * Edit the complete rule while preserving unvalidated JSON and frozen submissions.
 * @param props - Human-authored draft, current connections and explicit actions.
 * @returns localized fields for each supported action and follow-up permission.
 */
export function RuleForm({ draft, definitions = [], versions = [], connections, disabled, change, save, close, t }: {
  draft: RuleDraft
  definitions?: { id: string; title: string; currentVersion: number | null }[]
  versions?: { version: number }[]
  connections: A.AutomationConnection[]
  disabled: boolean
  change: (draft: RuleDraft) => void
  save: (rule: A.AutomationRuleInput) => void
  close: () => void
  t: AutomationText
}) {
  const { rule } = draft
  const action = rule.action
  const unavailable = action.kind === 'workflow' && (!action.definitionId || !versions.some(item => item.version === action.definitionVersion))
  const [invalid, setInvalid] = useState(false)
  const edit = (patch: Partial<A.AutomationRuleInput>): void => { change({ ...draft, rule: { ...rule, ...patch } }) }
  return (
    <form className={css.form} onSubmit={(event) => {
      event.preventDefault()
      if (unavailable) return
      const outputSchema = fields(draft.outputText)
      if (!outputSchema) { setInvalid(true); return }
      setInvalid(false)
      save({
        ...rule,
        outputSchema,
        eventTypes: values(draft.eventTypesText),
        derivedEventTypes: values(draft.derivedTypesText),
        childRuleIds: values(draft.childRulesText).map(value => brandString<A.AutomationRuleId>(value)),
      })
    }}>
      <fieldset disabled={disabled}>
        <label>{t('name')}<Input required value={rule.title} onChange={(event) => { edit({ title: event.target.value }) }} /></label>
        <Checkbox label={t('enabled')} checked={rule.enabled} onChange={(enabled) => { edit({ enabled }) }} />
        <label>{t('source')}<Input required value={rule.source} onChange={(event) => { edit({ source: event.target.value }) }} /></label>
        <label>
          {t('eventTypes')}
          <Input value={draft.eventTypesText} onChange={(event) => { change({ ...draft, eventTypesText: event.target.value }) }} />
          <span className={css.help}>{t('eventTypesHelp')}</span>
        </label>
        <label>
          {t('action')}
          <DesignSelect
            aria-label={t('action')}
            disabled={disabled}
            value={rule.action.kind}
            options={(['assistant', 'workflow', 'project'] as const).map(kind => ({ value: kind, label: t(kind) }))}
            onChange={(kind) => {
              edit({
                action: kind === 'workflow'
                  ? { kind, definitionId: brandString<A.WorkflowDefinitionId>(''), definitionVersion: 1 }
                  : kind === 'project'
                    ? { kind, connectionId: brandString<A.AutomationConnectionId>(''), projectId: brandString<A.CodeNoteProjectId>(''), instructions: '' }
                    : { kind: 'assistant', instructions: '', preset: '' },
              })
            }}
          />
        </label>
        {rule.action.kind === 'workflow' && <>
          <label>{t('definitionId')}
            <DesignSelect aria-label={t('definitionId')} showSearch value={rule.action.definitionId}
              options={[{ value: '', label: t('pickWorkflow') }, ...definitions.filter(item => item.currentVersion !== null).map(item => ({ value: item.id, label: item.title }))]}
              onChange={(value) => {
                const definition = definitions.find(item => item.id === value)
                if (definition?.currentVersion && rule.action.kind === 'workflow') edit({ action: { ...rule.action,
                  definitionId: brandString<A.WorkflowDefinitionId>(definition.id), definitionVersion: definition.currentVersion } })
              }} />
          </label>
          <label>{t('definitionVersion')}
            <DesignSelect aria-label={t('definitionVersion')} disabled={!versions.length} value={String(rule.action.definitionVersion)}
              options={versions.map(item => ({ value: String(item.version), label: String(item.version) }))}
              onChange={(value) => { if (rule.action.kind === 'workflow') edit({ action: { ...rule.action, definitionVersion: Number(value) } }) }} />
          </label>
        </>}
        {rule.action.kind === 'assistant' && <label>{t('preset')}<Input required value={rule.action.preset} onChange={(event) => { if (rule.action.kind === 'assistant') edit({ action: { ...rule.action, preset: event.target.value } }) }} /></label>}
        {rule.action.kind === 'project' && <>
          <label>
            {t('connection')}
            <DesignSelect
              aria-label={t('connection')}
              disabled={disabled}
              value={rule.action.connectionId}
              options={[
                { value: '', label: t('chooseConnection') },
                ...connections.filter(row => row.kind === 'codenote').map(row => ({ value: row.id, label: row.name })),
              ]}
              onChange={(next) => {
                if (rule.action.kind === 'project')
                  edit({ action: { ...rule.action, connectionId: brandString<A.AutomationConnectionId>(next) } })
              }}
            />
          </label>
          <label>{t('projectId')}<Input required value={rule.action.projectId} onChange={(event) => { if (rule.action.kind === 'project') edit({ action: { ...rule.action, projectId: brandString<A.CodeNoteProjectId>(event.target.value) } }) }} /></label>
        </>}
        {rule.action.kind !== 'workflow' && <label>{t('instructions')}<Textarea required value={rule.action.instructions} onChange={(event) => { if (rule.action.kind !== 'workflow') edit({ action: { ...rule.action, instructions: event.target.value } }) }} /></label>}
        <details className={css.disclosure}>
          <summary>{t('advanced')}</summary>
          <div className={css.form}>
            <label>{t('outputSchema')}<Textarea value={draft.outputText} onChange={(event) => { change({ ...draft, outputText: event.target.value }) }} /></label>
            <label>{t('derivedTypes')}<Input value={draft.derivedTypesText} onChange={(event) => { change({ ...draft, derivedTypesText: event.target.value }) }} /></label>
            <label>{t('childRules')}<Input value={draft.childRulesText} onChange={(event) => { change({ ...draft, childRulesText: event.target.value }) }} /></label>
            <span className={css.groupLabel}>{t('notificationChannels')}</span>
            {connections.filter(row => row.kind === 'notification').map(row => (
              <Checkbox
                key={row.id}
                label={row.name}
                checked={rule.notificationConnectionIds.includes(row.id)}
                onChange={(checked) => {
                  edit({
                    notificationConnectionIds: checked
                      ? [...rule.notificationConnectionIds, row.id]
                      : rule.notificationConnectionIds.filter(id => id !== row.id),
                  })
                }}
              />
            ))}
          </div>
        </details>
      </fieldset>
      {invalid && <InlineNotice tone="danger">{t('invalidJson')}</InlineNotice>}
      <div className={css.formActions}>
        <Button variant="outline" disabled={disabled} onClick={close}>{t('close')}</Button>
        <Button type="submit" variant="primary" disabled={disabled || unavailable}>{t('save')}</Button>
      </div>
    </form>
  )
}

/**
 * Edit connection metadata without displaying or accepting a secret value.
 * @param props - Retained metadata draft and explicit submission actions.
 * @returns the CodeNote or notification configuration form.
 */
export function ConnectionForm({ draft, disabled, change, save, close, t }: {
  draft: A.AutomationConnection
  disabled: boolean
  change: (draft: A.AutomationConnection) => void
  save: () => void
  close: () => void
  t: AutomationText
}) {
  const edit = (patch: Partial<A.AutomationConnection>): void => { change({ ...draft, ...patch, status: 'unchecked', problem: null }) }
  return (
    <form className={css.form} onSubmit={(event) => { event.preventDefault(); save() }}>
      <fieldset disabled={disabled}>
        <label>{t('name')}<Input required value={draft.name} onChange={(event) => { edit({ name: event.target.value }) }} /></label>
        <Checkbox label={t('enabled')} checked={draft.enabled} onChange={(enabled) => { edit({ enabled }) }} />
        <label>
          {t('connectionKind')}
          <DesignSelect
            aria-label={t('connectionKind')}
            disabled={disabled}
            value={draft.kind}
            options={[
              { value: 'codenote', label: t('codenote') },
              { value: 'notification', label: t('notification') },
            ]}
            onChange={(next) => {
              const kind = next === 'codenote' ? 'codenote' : 'notification'
              edit({ kind, provider: kind === 'codenote' ? 'codenote' : 'desktop', endpoint: '', credentialRef: '' })
            }}
          />
        </label>
        {draft.kind === 'notification' && (
          <label>
            {t('provider')}
            <DesignSelect
              aria-label={t('provider')}
              disabled={disabled}
              value={draft.provider}
              options={(['desktop', 'feishu', 'dingtalk', 'wecom', 'slack', 'discord'] as const).map(provider => ({
                value: provider,
                label: t(`provider.${provider}`),
              }))}
              onChange={(next) => {
                edit({ provider: next as A.AutomationConnection['provider'], endpoint: '', credentialRef: '' })
              }}
            />
          </label>
        )}
        {draft.kind === 'codenote' && <label>{t('descriptor')}<Input required value={draft.endpoint} onChange={(event) => { edit({ endpoint: event.target.value }) }} /></label>}
        {draft.provider === 'feishu' && <label>{t('feishuOrigin')}<Input type="url" value={draft.endpoint} onChange={(event) => { edit({ endpoint: event.target.value }) }} /></label>}
        {draft.provider !== 'desktop' && (
          <label>
            {t('credentialRef')}
            <Input value={draft.credentialRef} onChange={(event) => { edit({ credentialRef: event.target.value }) }} />
            <span className={css.help}>{t(draft.kind === 'notification' && draft.provider !== 'feishu' ? 'webhookCredentialHelp' : 'credentialHelp')}</span>
          </label>
        )}
        <label>{t('destination')}<Input value={draft.destination} onChange={(event) => { edit({ destination: event.target.value }) }} /></label>
      </fieldset>
      <div className={css.formActions}>
        <Button variant="outline" disabled={disabled} onClick={close}>{t('close')}</Button>
        <Button type="submit" variant="primary" disabled={disabled}>{t('save')}</Button>
      </div>
    </form>
  )
}

function Question({ question, disabled, send, t }: { question: A.AutomationQuestion; disabled: boolean; send: AutomationActions['send']; t: AutomationText }) {
  const [answer, setAnswer] = useState('')
  return (
    <form className={css.card} onSubmit={(event) => { event.preventDefault(); void send({ kind: 'answer', questionId: question.id, revision: question.revision, answer }) }}>
      <div className={css.form}>
        <label>
          {question.prompt}
          {question.choices.length
            ? (
              <DesignSelect
                aria-label={question.prompt}
                disabled={disabled || question.status !== 'open'}
                value={answer}
                options={[
                  { value: '', label: t('answer') },
                  ...question.choices.map(choice => ({ value: choice, label: choice })),
                ]}
                onChange={setAnswer}
              />
            )
            : <Textarea required disabled={disabled || question.status !== 'open'} value={question.status === 'answered' ? question.answer ?? '' : answer} onChange={(event) => { setAnswer(event.target.value) }} />}
        </label>
        <p className={css.help}>{t('answerHelp')}</p>
        {question.status === 'open' && <div className={css.actions}><Button type="submit" variant="primary" size="sm" disabled={disabled || !answer.trim()}>{t('answer')}</Button></div>}
      </div>
    </form>
  )
}

/**
 * Present operation evidence and scoped human answers without executing external approvals.
 * @param props - Authoritative operation details and explicit user actions.
 * @returns status, ancestry, external references and retained questions.
 */
export function OperationDetail({ operation, snapshot, disabled, busy, uncertain, notice, send, openExecution, close, t, renderSlot }: {
  operation: A.AutomationOperation
  snapshot: A.AutomationSnapshot
  disabled: boolean
  busy: boolean
  uncertain: boolean
  notice: import('./locales.ts').AutomationLocaleKey | null
  send: AutomationActions['send']
  openExecution: AutomationActions['openExecution']
  close: () => void
  t: AutomationText
  renderSlot: PropsRenderSlots<'trueNorth.automation.deliveries'>['renderSlot']
}) {
  const terminal = ['completed', 'cancelled', 'failed'].includes(operation.status)
  const canRecheck = operation.status === 'waiting_recheck' ||
    operation.status === 'pending' && operation.attempt === 0 && operation.execution === null
  const [recheck, setRecheck] = useState({ at: '', reason: '' })
  const rechecks = snapshot.rechecks.filter(row => row.operationId === operation.id)
  return (
    <section className={css.detail}>
      <div className={css.detailHeader}>
        <Button variant="ghost" size="sm" className={css.backButton} icon={<IconChevronLeftOutlineMedium size={14} />} onClick={close}>{t('close')}</Button>
        <div className={css.detailTitleBlock}>
          <h2>{operation.title}</h2>
          <div className={css.metadata}>
            <Tag tone={operationTagTone(operation.status)}>{t(`status.${operation.status}`)}</Tag>
            <span>{executionLabel(operation.executionStatus, t)}</span>
          </div>
        </div>
      </div>
      {operation.problem && <InlineNotice tone="danger">{problemLabel(operation.problem, t)}</InlineNotice>}
      <section className={css.card}>
        <dl className={css.detailGrid}>
          <dt>{t('waitingReason')}</dt><dd>{operation.waitingReason ?? '—'}</dd>
          <dt>{t('createdAt')}</dt><dd>{new Date(operation.createdAt).toLocaleString()}</dd>
          <dt>{t('updatedAt')}</dt><dd>{new Date(operation.updatedAt).toLocaleString()}</dd>
          <dt>{t('ruleVersion')}</dt><dd>{operation.rule.title} · {operation.rule.revision}</dd>
          <dt>{t('matterKey')}</dt><dd>{operation.matterKey}</dd>
          <dt>{t('parent')}</dt><dd>{operation.parentId ?? '—'}</dd>
          <dt>{t('root')}</dt><dd>{operation.rootId}</dd>
          <dt>{t('depth')}</dt><dd>{operation.depth}</dd>
          <dt>{t('eventIds')}</dt><dd>{operation.eventIds.join(', ') || '—'}</dd>
          {operation.nextCheckAt && <><dt>{t('nextCheck')}</dt><dd>{new Date(operation.nextCheckAt).toLocaleString()}</dd></>}
        </dl>
        <details className={css.disclosure}>
          <summary>{t('diagnostics')}</summary>
          <pre className={css.codeBlock}>
            {JSON.stringify({ executionStatus: operation.executionStatus, problem: operation.problem }, null, 2)}
          </pre>
        </details>
      </section>
      {operation.execution && (
        <section className={css.card}>
          <div className={css.cardHeader}>
            <h3>{t('execution')}</h3>
            {(operation.execution.link || operation.execution.sessionId) && (
              <Button size="sm" variant="outline" onClick={() => { if (operation.execution) openExecution(operation.execution) }}>{t('openExecution')}</Button>
            )}
          </div>
          <p className={css.technical}>{operation.execution.reference}</p>
          <p className={css.help}>{t('externalApproval')}</p>
        </section>
      )}
      {operation.summary && (
        <section className={css.card}>
          <h3>{t('summary')}</h3>
          <p className={css.bodyText}>{operation.summary}</p>
        </section>
      )}
      <section className={css.card}>
        {operation.output && (
          <details className={css.disclosure}>
            <summary>{t('output')}</summary>
            <pre className={css.codeBlock}>{JSON.stringify(operation.output, null, 2)}</pre>
          </details>
        )}
        <details className={css.disclosure}>
          <summary>{t('input')}</summary>
          <pre className={css.codeBlock}>{JSON.stringify(operation.input, null, 2)}</pre>
        </details>
      </section>
      {snapshot.questions.filter(row => row.operationId === operation.id).map(question => <Question key={`${question.id}:${question.revision}`} {...{ question, disabled, send, t }} />)}
      {rechecks.length > 0 && (
        <section className={css.card}>
          <h3>{t('rechecks')}</h3>
          <div className={css.stack}>
            {rechecks.map(row => <p key={row.id} className={css.help}>{new Date(row.at).toLocaleString()} · {row.reason}</p>)}
          </div>
        </section>
      )}
      {renderSlot('trueNorth.automation.deliveries', { operationId: operation.id, disabled, busy, uncertain, notice })}
      {canRecheck && (
        <form className={css.card} onSubmit={(event) => {
          event.preventDefault()
          void send({ kind: 'recheck', operationId: operation.id, at: new Date(recheck.at).toISOString(), reason: recheck.reason })
        }}>
          <div className={css.form}>
            <h3>{t('rechecks')}</h3>
            <label>
              {t('nextCheck')}
              <DesignDateTimePicker
                aria-label={t('nextCheck')}
                disabled={disabled}
                value={recheck.at}
                onChange={(at) => {
                  setRecheck({ ...recheck, at })
                }}
              />
            </label>
            <label>{t('waitingReason')}<Input required disabled={disabled} value={recheck.reason} onChange={(event) => { setRecheck({ ...recheck, reason: event.target.value }) }} /></label>
            <div className={css.actions}>
              <Button type="submit" variant="primary" size="sm" disabled={disabled || !recheck.at || !recheck.reason.trim()}>{t('save')}</Button>
            </div>
          </div>
        </form>
      )}
      {!terminal && (
        <section className={css.card}>
          <div className={css.cardHeader}>
            <p className={css.help}>{t('cancellationHelp')}</p>
            <Button size="sm" variant="outline" tone="danger" disabled={disabled || operation.status === 'cancel_pending'} onClick={() => { void send({ kind: 'cancel', operationId: operation.id }) }}>{t('cancelOperation')}</Button>
          </div>
        </section>
      )}
    </section>
  )
}

/**
 * Render automation sections while preserving the existing scheduled-task launcher.
 * @param props - Resource reads, retained authoring state and lifecycle-owned commands.
 * @returns rule authoring, operation evidence or connection settings.
 */
export function AutomationPage(props: Props) {
  const { t, actions, send } = props
  const tab = props.useStore(state => state.tab), busy = props.useStore(state => state.busy)
  const uncertain = props.useStore(state => state.uncertain)
  const draft = props.useStore(state => state.ruleDraft), connection = props.useStore(state => state.connectionDraft)
  const operationId = props.useStore(state => state.operationId), notice = props.useStore(state => state.notice)
  const resource = props.useResource<'true-north-automation'>(`dsh-resource://true-north-automation/snapshot${operationId ? `?operationId=${encodeURIComponent(operationId)}` : ''}`)
  const snapshot = resource.value, disabled = busy || uncertain
  const workflows = props.useResource<'true-north-workflow'>('dsh-resource://true-north-workflow/snapshot')
  const workflowId = draft?.rule.action.kind === 'workflow' ? draft.rule.action.definitionId : ''
  const versions = props.useResource<'true-north-workflow-versions'>(`dsh-resource://true-north-workflow-versions/versions?id=${encodeURIComponent(workflowId)}`)
  const catalog = props.useCatalog(value => value)
  const [source, setSource] = useState('allRuns')
  const runs = [
    ...(snapshot?.operations ?? []).map(row => ({
      id: 'rule:' + row.id, source: 'rules' as const, at: row.updatedAt, title: row.title, reason: row.waitingReason,
      status: t(`status.${row.status}`), tone: operationTagTone(row.status), open: () => { actions.operation(row.id) },
    })),
    ...(workflows.value?.plans ?? []).map((plan) => {
      const origin = plan.origin
      return {
        id: 'plan:' + plan.id, source: 'workflows' as const, at: plan.completedAt ?? plan.startedAt, reason: null,
        title: origin.kind === 'composition' ? origin.input.title : workflows.value?.definitions.find(item => item.id === origin.definitionId)?.title ?? plan.id,
        status: plan.status, open: () =>{  props.openPlan(plan.id) },
      }
    }),
    ...catalog.records.flatMap((task) => {
      if ('execution' in task || !task.lastDelivery) return []
      const receipt = task.lastDelivery
      return [{ id: 'instruction:' + task.id, source: 'lastInstruction' as const, at: receipt.deliveredAt,
        title: task.title, reason: null, status: t('delivered'), tone: 'neutral' as const, open: () =>{  props.openConversation(receipt.targetSessionId) } }]
    }),
  ].filter(row => source === 'allRuns' || row.source === source).sort((left, right) => Date.parse(right.at) - Date.parse(left.at))
  const operation = snapshot?.operations.find(row => row.id === operationId)
  const [run, setRun] = useState<A.AutomationRule | null>(null), [removing, setRemoving] = useState<A.AutomationRule | null>(null)
  const [start, setStart] = useState({ matterKey: '', input: '{}' })
  const retryOriginal = (): void => {
    void props.retry().then((saved) => { if (saved) { setRun(null); setRemoving(null) } })
  }
  const editingExistingRule = draft !== null && Boolean(snapshot?.rules.some(row => row.id === draft.rule.id))
  const editingExistingConnection = connection !== null && Boolean(snapshot?.connections.some(row => row.id === connection.id))

  return (
    <AccentSurface className={css.page} accent="blue" aria-label={t('title')}>
      {props.renderSlot('trueNorth.automation.header', { active: tab })}
      <div className={css.pageScroll}>
        <div className={css.pageContent}>
          {!(tab === 'operations' && operation) && (
            <header className={css.sectionHeading}>
              <h2>{t(tab)}</h2>
              <div className={css.actions}>
                {tab === 'rules' && (
                  <Button
                    variant="primary"
                    size="sm"
                    className={css.headerAction}
                    icon={<IconPlusOutlineRegular size={13} />}
                    disabled={disabled}
                    onClick={() => { actions.ruleDraft(ruleDraft()) }}
                  >
                    {t('newRule')}
                  </Button>
                )}
                {tab === 'connections' && (
                  <Button
                    variant="primary"
                    size="sm"
                    className={css.headerAction}
                    icon={<IconPlusOutlineRegular size={13} />}
                    disabled={disabled}
                    onClick={() => { actions.connectionDraft(connectionDraft()) }}
                  >
                    {t('newConnection')}
                  </Button>
                )}
              </div>
            </header>
          )}
          <div className={css.feedback}>
            {notice && (
              <InlineNotice
                tone={uncertain ? 'warning' : 'danger'}
                action={uncertain ? <Button size="sm" variant="outline" disabled={busy} onClick={retryOriginal}>{t('retry')}</Button> : undefined}
              >
                {t(notice)}
              </InlineNotice>
            )}
            {!notice && uncertain && (
              <InlineNotice
                tone="warning"
                action={<Button size="sm" variant="outline" disabled={busy} onClick={retryOriginal}>{t('retry')}</Button>}
              >
                {t('unknown')}
              </InlineNotice>
            )}
            {resource.failure && <InlineNotice tone="danger">{t('loadFailed')}</InlineNotice>}
            {snapshot?.problem && <InlineNotice tone="warning">{snapshot.problem}</InlineNotice>}
          </div>
          {!snapshot && !resource.failure && <ListSkeleton label={t('loading')} showIcon />}
          {snapshot && (
            <div className={css.content}>
              {tab === 'rules' && (
                <>
                  {!snapshot.rules.length && (
                    <EmptyState
                      icon={<IconSlidersTwoOutlineRegular size={18} />}
                      title={t('noRecords')}
                      action={
                        <Button
                          variant="outline"
                          size="sm"
                          icon={<IconPlusOutlineRegular size={13} />}
                          disabled={disabled}
                          onClick={() => { actions.ruleDraft(ruleDraft()) }}
                        >
                          {t('newRule')}
                        </Button>
                      }
                    />
                  )}
                  {snapshot.rules.length > 0 && (
                    <div className={css.list}>
                      {snapshot.rules.map(rule => (
                        <article key={rule.id} className={css.row}>
                          <span className={css.rowIcon} aria-hidden="true">
                            <IconSlidersTwoOutlineRegular size={16} />
                          </span>
                          <div className={css.rowBody}>
                            <div className={css.rowTitleLine}>
                              <h3>{rule.title}</h3>
                              <Tag tone={rule.enabled ? 'success' : 'neutral'}>{t(rule.enabled ? 'enabled' : 'paused')}</Tag>
                              <Tag tone="neutral">{t(rule.action.kind)}</Tag>
                            </div>
                            <div className={css.metadata}>
                              <span>{rule.source}{rule.eventTypes.length ? ` · ${rule.eventTypes.join(', ')}` : ''}</span>
                            </div>
                          </div>
                          <div className={css.actions}>
                            <Button size="sm" variant="outline" disabled={disabled} onClick={() => { actions.ruleDraft(ruleDraft(rule)) }}>{t('edit')}</Button>
                            <Button size="sm" variant="outline" disabled={disabled} onClick={() => { void send({ kind: 'enable', id: rule.id, enabled: !rule.enabled }) }}>{t(rule.enabled ? 'pause' : 'resume')}</Button>
                            <Button size="sm" variant="outline" disabled={disabled || !rule.enabled} onClick={() => { setRun(rule); setStart({ matterKey: '', input: '{}' }) }}>{t('run')}</Button>
                            <Button size="sm" variant="outline" tone="danger" disabled={disabled} onClick={() => { setRemoving(rule) }}>{t('remove')}</Button>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </>
              )}
              {tab === 'operations' && (operation
                ? (
                  <OperationDetail
                    {...{ operation, snapshot, disabled, busy, uncertain, notice, send, t }}
                    renderSlot={props.renderSlot}
                    openExecution={props.openExecution}
                    close={() => { actions.operation(null) }}
                  />
                )
                : (
                  <>
                    <DesignSelect aria-label={t('allRuns')} value={source} onChange={setSource}
                      options={(['allRuns', 'rules', 'workflows', 'lastInstruction'] as const).map(value => ({ value, label: t(value) }))} />
                    {(workflows.failure || catalog.status === 'error') && <InlineNotice tone="danger">{t('loadFailed')}</InlineNotice>}
                    {!runs.length && workflows.value && catalog.status === 'ready' && <EmptyState icon={<IconClockOutlineRegular size={22} />} title={t('noRecords')} />}
                    <div className={css.list}>
                      {runs.map(row => (
                        <article key={row.id} className={css.row}>
                          <div className={css.rowBody}>
                            <div className={css.rowTitleLine}>
                              <h3>{row.title}</h3>
                              {row.source === 'workflows'
                                ? props.renderSlot('trueNorth.workflow.planStatus', { status: row.status })
                                : <Tag tone={row.tone}>{row.status}</Tag>}
                            </div>
                            <div className={css.metadata}>
                              <span>{t(row.source)}</span>
                              <span>{new Date(row.at).toLocaleString()}</span>
                              {row.reason && <span>{row.reason}</span>}
                            </div>
                          </div>
                          <Button size="sm" variant="outline" onClick={row.open}>{t('detail')}</Button>
                        </article>
                      ))}
                    </div>
                  </>
                )
              )}
              {tab === 'connections' && (
                <>
                  {!snapshot.connections.length && (
                    <EmptyState
                      icon={<IconLinkOutlineRegular size={18} />}
                      title={t('noRecords')}
                      action={
                        <Button
                          variant="outline"
                          size="sm"
                          icon={<IconPlusOutlineRegular size={13} />}
                          disabled={disabled}
                          onClick={() => { actions.connectionDraft(connectionDraft()) }}
                        >
                          {t('newConnection')}
                        </Button>
                      }
                    />
                  )}
                  {snapshot.connections.length > 0 && (
                    <div className={css.list}>
                      {snapshot.connections.map(row => (
                        <article className={css.row} key={row.id}>
                          <span className={css.rowIcon} aria-hidden="true">
                            <IconLinkOutlineRegular size={16} />
                          </span>
                          <div className={css.rowBody}>
                            <div className={css.rowTitleLine}>
                              <h3>{row.name}</h3>
                              <Tag tone={connectionTagTone(row.status)}>{t(`connection.${row.status}`)}</Tag>
                              <Tag tone="neutral">{t(`provider.${row.provider}`)}</Tag>
                            </div>
                            {row.problem && (
                              <div className={css.rowProblem}>
                                <p className={css.help}>{problemLabel(row.problem, t)}</p>
                                {problemLabel(row.problem, t) !== row.problem && (
                                  <details className={css.disclosure}>
                                    <summary>{t('diagnostics')}</summary>
                                    <p className={css.technical}>{row.problem}</p>
                                  </details>
                                )}
                              </div>
                            )}
                          </div>
                          <div className={css.actions}>
                            <Button size="sm" variant="outline" disabled={disabled} onClick={() => { actions.connectionDraft(structuredClone(row)) }}>{t('edit')}</Button>
                            <Button size="sm" variant="outline" disabled={disabled || !row.enabled} onClick={() => { void send({ kind: 'probe', id: row.id }) }}>{t('probe')}</Button>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
      {snapshot && draft && (
        <Modal
          open
          title={editingExistingRule ? t('edit') : t('newRule')}
          closeLabel={t('close')}
          onClose={() => { if (!disabled) actions.ruleDraft(null) }}
          className={css.formDialog ?? ''}
          contentClassName={css.formDialogContent ?? ''}
        >
          {(workflows.failure || versions.failure) && <InlineNotice tone="danger">{t('loadFailed')}</InlineNotice>}
          <RuleForm
            key={draft.rule.id}
            draft={draft}
            definitions={workflows.value?.definitions ?? []}
            versions={versions.value ?? []}
            connections={snapshot.connections}
            disabled={disabled}
            change={actions.ruleDraft}
            save={(rule) => { void send({ kind: 'saveRule', rule }).then((saved) => { if (saved) actions.ruleDraft(null) }) }}
            close={() => { actions.ruleDraft(null) }}
            t={t}
          />
        </Modal>
      )}
      {snapshot && connection && (
        <Modal
          open
          title={editingExistingConnection ? t('edit') : t('newConnection')}
          closeLabel={t('close')}
          onClose={() => { if (!disabled) actions.connectionDraft(null) }}
          className={css.formDialog ?? ''}
          contentClassName={css.formDialogContent ?? ''}
        >
          <ConnectionForm
            draft={connection}
            disabled={disabled}
            change={actions.connectionDraft}
            save={() => { void send({ kind: 'saveConnection', connection }).then((saved) => { if (saved) actions.connectionDraft(null) }) }}
            close={() => { actions.connectionDraft(null) }}
            t={t}
          />
        </Modal>
      )}
      {run && (
        <Modal open title={run.title} closeLabel={t('close')} onClose={() => { if (!disabled) setRun(null) }} className={css.formDialog ?? ''} contentClassName={css.formDialogContent ?? ''}>
          <form className={css.form} onSubmit={(event) => {
            event.preventDefault()
            const payload = fields(start.input)
            if (!payload) { actions.notice('invalidJson'); return }
            void send({ kind: 'start', ruleId: run.id, payload, matterKey: start.matterKey }).then((saved) => { if (saved) setRun(null) })
          }}>
            <label>{t('matterKey')}<Input required disabled={disabled} value={start.matterKey} onChange={(event) => { setStart({ ...start, matterKey: event.target.value }) }} /></label>
            <label>{t('input')}<Textarea disabled={disabled} value={start.input} onChange={(event) => { setStart({ ...start, input: event.target.value }) }} /></label>
            <p className={css.help}>{t('startHelp')}</p>
            {notice && (
              <InlineNotice
                tone={uncertain ? 'warning' : 'danger'}
                action={uncertain ? <Button size="sm" variant="outline" disabled={busy} onClick={retryOriginal}>{t('retry')}</Button> : undefined}
              >
                {t(notice)}
              </InlineNotice>
            )}
            <div className={css.formActions}>
              <Button variant="outline" disabled={disabled} onClick={() => { setRun(null) }}>{t('close')}</Button>
              <Button type="submit" variant="primary" disabled={disabled}>{t('run')}</Button>
            </div>
          </form>
        </Modal>
      )}
      {removing && (
        <Modal open tone="warning" title={t('remove')} closeLabel={t('close')} onClose={() => { if (!disabled) setRemoving(null) }}>
          <div className={css.form}>
            <p className={css.bodyText}>{t('removeHelp', { name: removing.title })}</p>
            {notice && (
              <InlineNotice
                tone={uncertain ? 'warning' : 'danger'}
                action={uncertain ? <Button size="sm" variant="outline" disabled={busy} onClick={retryOriginal}>{t('retry')}</Button> : undefined}
              >
                {t(notice)}
              </InlineNotice>
            )}
            <div className={css.formActions}>
              <Button variant="outline" disabled={disabled} onClick={() => { setRemoving(null) }}>{t('close')}</Button>
              <Button variant="primary" tone="danger" disabled={disabled} onClick={() => { void send({ kind: 'removeRule', id: removing.id }).then((saved) => { if (saved) setRemoving(null) }) }}>{t('remove')}</Button>
            </div>
          </div>
        </Modal>
      )}
    </AccentSurface>
  )
}
