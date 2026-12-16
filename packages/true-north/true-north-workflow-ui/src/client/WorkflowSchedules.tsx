/** Retained scheduling forms reuse the authoritative task catalog and native workflow records. */
import { useEffect, useRef, useState } from 'react'
import { defineStore } from '@deepseek-ai/dsh-client-store'
import { brandString } from '@deepseek-ai/dsh-brand'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import {
  AccentSurface,
  Button,
  DesignSelect,
  IconBranchOutlineRegular,
  IconPlusOutlineRegular,
  IconRefreshOutlineRegular,
  InlineNotice,
  Input,
  Modal, Menu,
  Tag,
  type TagTone,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { TimingDraft, ScheduleUi } from '@deepseek-ai/dsh-client-ui-schedule/client'
import type { ScheduleEntry, ScheduleExecutionEntry, ScheduleExecutionCreateRequest, ScheduleRequestId, ScheduleInvocationId, ScheduleEditRequest, ScheduleEditResult, ScheduleRunResult } from '@deepseek-ai/dsh-schedule/client'
import type { WorkflowDefinitionId } from '@deepseek-ai/dsh-true-north-workflow/types'
import type { WorkflowLocaleKey } from './locales.ts'
import { PlanStatus } from './PlanStatus.tsx'
import css from './Workflow.module.css'

interface Draft {
  title: string
  definitionId: WorkflowDefinitionId | ''
  definitionVersion: number
  timing: TimingDraft
  base: ScheduleExecutionEntry | null
  submission: ScheduleExecutionCreateRequest | Extract<ScheduleEditRequest, { action: 'update' }> | null
}
interface State {
  selected: string | null
  drafts: Record<string, Draft>
  requests: Record<string, ScheduleRequestId>
  notice: WorkflowLocaleKey | null
}

function scheduleTagTone(status: ScheduleExecutionEntry['status']): TagTone {
  switch (status) {
    case 'active': return 'success'
    case 'paused': return 'neutral'
    case 'ended': return 'neutral'
  }
}

/**
 * Retain only user intent and exact unresolved submissions across navigation.
 * @returns Renderer-owned form state, independent of task records.
 */
export function createWorkflowScheduleStore() {
  return defineStore({
    init: (): State => ({ selected: null, drafts: {}, requests: {}, notice: null }),
    actions: {
      open: (state: State, key: string, draft: Draft) => { state.selected = key; state.drafts[key] ??= draft; state.notice = null },
      edit: (state: State, key: string, patch: Partial<Draft>) => {
        const draft = state.drafts[key]
        if (draft && !draft.submission) Object.assign(draft, patch)
      },
      submit: (state: State, key: string, value: Draft['submission']) => { const draft = state.drafts[key]; if (draft) draft.submission = value },
      saved: (state: State, key: string) => { Reflect.deleteProperty(state.drafts, key); state.selected = null; state.notice = null },
      notice: (state: State, value: WorkflowLocaleKey | null) => { state.notice = value },
      close: (state: State) => { state.selected = null },
      request: (state: State, id: string, value: ScheduleRequestId | null) => {
        if (value) state.requests[id] = value; else Reflect.deleteProperty(state.requests, id)
      },
    },
  })
}

/** Native callbacks injected by the product-owned automation integration. */
export interface WorkflowScheduleActions {
  hooks: { catalog: ScheduleUi['catalog'] }
  refresh: ScheduleUi['refresh']
  timingFromDraft: ScheduleUi['timingFromDraft']
  defaultTiming: ScheduleUi['defaultTiming']
  timingFromRecord: ScheduleUi['timingFromRecord']
  createTask: (input: ScheduleExecutionCreateRequest) => Promise<RemoteResult<ScheduleEntry>>
  editTask: (input: ScheduleEditRequest) => Promise<RemoteResult<ScheduleEditResult>>
  runTask: (id: ScheduleExecutionEntry['id'], requestId: ScheduleRequestId | undefined, retryInvocationId?: ScheduleInvocationId) => Promise<RemoteResult<ScheduleRunResult>>
  openRun: (reference: string) => void
}
type Props = PropsRuntime<'schedule.manager.executions'> & PropsLocale<'trueNorthWorkflow'> & PropsRenderFactories
  & PropsStore<ReturnType<typeof createWorkflowScheduleStore>> & InjectFace<WorkflowScheduleActions>

/**
 * Build an unsubmitted form with a fixed published selection.
 * @param timing - Current timing draft.
 * @param definitionId - Optional published definition selected from its editor.
 * @param definitionVersion - Explicit published version, or zero before selection.
 * @returns A user-owned form without business-record copies except its reviewed revision.
 */
export function workflowScheduleDraft(timing: TimingDraft, definitionId: WorkflowDefinitionId | '' = '', definitionVersion = 0): Draft {
  return { title: '', definitionId, definitionVersion, timing, base: null, submission: null }
}

/**
 * Present saved workflow plans beside existing scheduled instructions.
 * @param props - Framework state, shared catalog, native resource queries and actions.
 * @returns Fixed-version task creation, editing, admission history and run links.
 */
export function WorkflowSchedules(props: Props) {
  const { t, actions } = props
  const catalog = props.useCatalog(value => value)
  const selected = props.useStore(state => state.selected)
  const draft = props.useStore(state => state.selected ? state.drafts[state.selected] : undefined)
  const requests = props.useStore(state => state.requests)
  const notice = props.useStore(state => state.notice)
  const [busy, setBusy] = useState(false)
  const [remove, setRemove] = useState<ScheduleExecutionEntry | null>(null)
  const live = useRef(true)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  const workflow = props.useResource<'true-north-workflow'>('dsh-resource://true-north-workflow/snapshot')
  const versions = props.useResource<'true-north-workflow-versions'>(
    `dsh-resource://true-north-workflow-versions/versions?id=${encodeURIComponent(draft?.definitionId ?? '')}`)
  const [historyCursor, setHistoryCursor] = useState('')
  useEffect(() => { setHistoryCursor('') }, [selected])
  const history = props.useResource<'true-north-workflow-schedule-history'>(
    `dsh-resource://true-north-workflow-schedule-history/history?id=${encodeURIComponent(draft?.base?.id ?? '')}&before=${encodeURIComponent(historyCursor)}&revision=${catalog.readSettled}`)
  const tasks = catalog.records.filter((row): row is ScheduleExecutionEntry => 'execution' in row && row.execution.kind === 'true-north-workflow')
  const eligible = versions.value?.filter(version => version.graph.start.eventContributionId === 'schedule.due') ?? []
  const versionChoice = draft?.definitionVersion || Math.max(0, ...eligible.map(item => item.version))
  const open = (task: ScheduleExecutionEntry): void => {
    const payload = task.execution.payload
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) || typeof payload.definitionId !== 'string' || typeof payload.definitionVersion !== 'number') return
    actions.open(task.id, {
      title: task.title,
      definitionId: brandString<WorkflowDefinitionId>(payload.definitionId),
      definitionVersion: payload.definitionVersion,
      timing: props.timingFromRecord(task),
      base: task,
      submission: null,
    })
  }
  const submit = async (): Promise<void> => {
    if (!draft || !selected || busy) return
    let input = draft.submission
    if (!input) {
      const execution = { kind: 'true-north-workflow', payload: { definitionId: draft.definitionId, definitionVersion: versionChoice } }
      const timing = props.timingFromDraft(draft.timing, true)
      input = draft.base
        ? { id: draft.base.id, action: 'update', expectedUpdatedAt: draft.base.updatedAt, patch: { title: draft.title, timing, execution } }
        : { title: draft.title, timing, execution, requestId: brandString<ScheduleRequestId>(randomUUID()) }
      actions.submit(selected, input)
    }
    setBusy(true)
    actions.notice(null)
    try {
      const result = 'action' in input ? await props.editTask(input) : await props.createTask(input)
      if (!live.current) return
      if (result.ok && !('code' in result.value)) { actions.saved(selected); await props.refresh() }
      else if (result.ok || ['schedule/input-invalid', 'business-workflow/invalid-input', 'schedule/executor-unavailable'].includes(result.error.code)) {
        actions.submit(selected, null); actions.notice(result.ok ? 'conflict' : 'scheduleFailed')
      } else actions.notice('unknown')
    } catch (_error) {
      // Preserve the exact submission while transport leaves its outcome unknown.
      if (live.current) actions.notice('unknown')
    } finally { if (live.current) setBusy(false) }
  }
  const run = async (task: ScheduleExecutionEntry): Promise<void> => {
    const retry = task.pending && !task.pendingRequestId ? task.pendingInvocationId : undefined
    const requestId = retry ? undefined : requests[task.id] ?? task.pendingRequestId ?? brandString<ScheduleRequestId>(randomUUID())
    if (requestId) actions.request(task.id, requestId)
    setBusy(true)
    try {
      const result = await props.runTask(task.id, requestId, retry)
      if (!live.current) return
      if (result.ok && !('code' in result.value)) actions.request(task.id, null)
      else actions.notice('scheduleFailed')
      await props.refresh()
    } catch (_error) {
      // Retain the original immediate-run identity for an unchanged retry.
      if (live.current) actions.notice('unknown')
    } finally { if (live.current) setBusy(false) }
  }
  const change = async (task: ScheduleExecutionEntry, deletion = false): Promise<void> => {
    setBusy(true)
    try {
      const result = await props.editTask(deletion
        ? { id: task.id, action: 'delete', expectedUpdatedAt: task.updatedAt }
        : { id: task.id, action: 'update', expectedUpdatedAt: task.updatedAt, patch: { active: task.status !== 'active' } })
      if (!live.current) return
      if (!result.ok || 'code' in result.value) actions.notice('scheduleFailed')
      else { if (deletion) { actions.saved(task.id); setRemove(null) }; await props.refresh() }
    } catch (_error) {
      // The visible row remains until the authoritative catalog confirms the change.
      if (live.current) actions.notice('unknown')
    } finally { if (live.current) setBusy(false) }
  }
  const runStatus = (reference: string) => {
    const plan = workflow.value?.plans.find(value => `tn://workflow/plans/${value.id}` === reference)
    return plan ? <PlanStatus status={plan.status} t={t} /> : t('scheduleAccepted')
  }
  const { instructions } = props
  const [kind, setKind] = useState('all')
  const [creating, setCreating] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const query = instructions?.search.trim().toLocaleLowerCase() ?? ''
  const matching = tasks.filter(task => kind !== 'ai' && (!instructions || instructions.filter === 'all' || task.status === instructions.filter)
    && task.title.toLocaleLowerCase().includes(query))
  const rows = [...(kind === 'workflow' ? [] : instructions?.rows ?? []), ...matching.map(task => ({
    time: task.scheduledAt, content: (
      <li key={task.id}><article className={css.row}>
        <span className={css.rowIcon} aria-hidden="true">
          <IconBranchOutlineRegular size={16} />
        </span>
        <div className={css.rowInfo}>
          <div className={css.rowTitleLine}>
            <h3>{task.title}</h3>
            <Tag tone={scheduleTagTone(task.status)}>{t(task.status === 'active' ? 'scheduleActive' : task.status === 'paused' ? 'schedulePaused' : 'scheduleEnded')}</Tag>
          </div>
          <div className={css.meta}>
            <span>{t('workflowTask')}</span><span>{new Date(task.scheduledAt).toLocaleString()}</span>
            {task.lastDelivery && (
              <Button size="sm" variant="ghost" className={css.inlineLinkButton} onClick={() => { if (task.lastDelivery) props.openRun(task.lastDelivery.reference) }}>
                {runStatus(task.lastDelivery.reference)}
              </Button>
            )}
          </div>
          {task.problem && (
            <div className={css.scheduleNotice}>
              <InlineNotice tone="danger">
                <span>{t('scheduleDeliveryFailed')}</span>
                <details className={css.scheduleProblemDetails}>
                  <summary>{t('scheduleFailureDetails')}</summary>
                  <p className={css.technical}>{task.problem}</p>
                </details>
              </InlineNotice>
            </div>
          )}
        </div>
        <div className={css.actions}>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => { open(task) }}>{t('edit')}</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => { void run(task) }}>{t(requests[task.id] || task.pending ? 'retry' : 'runNow')}</Button>
          <Button size="sm" variant="outline" disabled={busy || task.status === 'ended'} onClick={() => { void change(task) }}>{t(task.status === 'active' ? 'pauseSchedule' : 'resumeSchedule')}</Button>
          <Button size="sm" variant="outline" tone="danger" disabled={busy} onClick={() => { setRemove(task) }}>{t('deleteSchedule')}</Button>
        </div>
      </article></li>
    ),
  }))].sort((a, b) => Date.parse(a.time) - Date.parse(b.time))
  return (
    <AccentSurface accent="blue" aria-label={t('scheduledTasks')} className={css.scheduleSection}>
      <header className={css.scheduleHeading}>
        <DesignSelect aria-label={t('taskType')} value={kind} onChange={setKind} options={[
          { value: 'all', label: t('allTasks') }, { value: 'ai', label: t('aiTask') }, { value: 'workflow', label: t('workflowTask') },
        ]} />
        {instructions?.controls}
        <div className={css.actions}>
          <Button size="sm" variant="ghost" aria-label={t('refreshSchedules')} disabled={busy} onClick={() => { void props.refresh() }}><IconRefreshOutlineRegular size={15} /></Button>
          <Menu open={creating} onClose={() => { setCreating(false) }} align="end" portal autoFocus
            anchor={<Button ref={trigger} variant="primary" size="sm" icon={<IconPlusOutlineRegular size={13} />}
              aria-haspopup="menu" aria-expanded={creating} onClick={() => { setCreating(!creating) }}>{t('newTask')}</Button>}
            items={[{ id: 'ai', label: t('aiTask') }, { id: 'workflow', label: t('workflowTask') }, { id: 'chat', label: t('chatTask') }]}
            onSelect={(id) => {
              setCreating(false)
              if (id === 'chat') instructions?.chat()
              else if (id === 'ai') { setKind('all'); instructions?.create(trigger.current) }
              else { setKind('all'); actions.open('new', workflowScheduleDraft(props.defaultTiming())) }
            }} />
        </div>
      </header>
      <div role="tabpanel" id={instructions?.panelId} aria-labelledby={instructions?.labelId}>
        {instructions?.feedback}
        {!draft && notice && <InlineNotice tone="warning">{t(notice)}</InlineNotice>}
        {catalog.status === 'ready' && !rows.length && <p className={css.noTasks}>{t(query || kind !== 'all' || instructions?.filter !== 'all' ? 'noMatches' : 'noTasks')}</p>}
        <ul className={css.scheduleRows}>{rows.map(row => row.content)}</ul>
      </div>
      {draft && selected && (
        <Modal open className={css.scheduleDraftCard as string} title={t(draft.base ? 'edit' : 'createSchedule')} closeLabel={t('close')} onClose={() => { if (!busy) actions.close() }}>
          {notice && <InlineNotice tone="warning">{t(notice)}</InlineNotice>}
          {workflow.failure && <InlineNotice tone="danger">{t('loadFailed')}</InlineNotice>}
          <div className={css.form}>
            <label>
              {t('scheduleName')}
              <Input
                disabled={busy || !!draft.submission}
                value={draft.title}
                maxLength={120}
                onChange={(event) => { actions.edit(selected, { title: event.target.value }) }}
              />
            </label>
            <div className={css.pair}>
              <label>
                {t('scheduleWorkflow')}
                <DesignSelect
                  aria-label={t('scheduleWorkflow')}
                  showSearch
                  disabled={busy || !!draft.submission}
                  value={draft.definitionId}
                  options={[
                    { value: '', label: t('chooseWorkflow') },
                    ...(workflow.value?.definitions
                      .filter(value => value.currentVersion !== null)
                      .map(value => ({ value: value.id, label: value.title })) ?? []),
                  ]}
                  onChange={(next) => {
                    actions.edit(selected, {
                      definitionId: brandString<WorkflowDefinitionId>(next),
                      definitionVersion: 0,
                    })
                  }}
                />
              </label>
              <label>
                {t('scheduleVersion')}
                <DesignSelect
                  aria-label={t('scheduleVersion')}
                  disabled={busy || !!draft.submission}
                  value={String(versionChoice)}
                  options={[
                    ...(!eligible.length ? [{ value: '0', label: t('chooseVersion') }] : []),
                    ...eligible.map(version => ({
                      value: String(version.version),
                      label: t('version', { version: version.version }),
                    })),
                  ]}
                  onChange={(next) => {
                    actions.edit(selected, { definitionVersion: Number(next) })
                  }}
                />
              </label>
            </div>
            <p className={css.help}>{t('scheduleVersionHelp')}</p>
            {versions.failure && <InlineNotice tone="danger">{t('loadFailed')}</InlineNotice>}
            {props.renderFactorySlot('schedule.timing-editor', {
              draft: draft.timing,
              disabled: busy || !!draft.submission,
              ...(draft.base ? { original: draft.base } : {}),
              onChange: (timing) => { actions.edit(selected, { timing }) },
            })}
            <div className={css.footer}>
              <Button variant="outline" disabled={busy} onClick={() => { actions.close() }}>{t('close')}</Button>
              {draft.base && notice === 'conflict' && (
                <Button variant="outline" disabled={busy} onClick={() => { const current = tasks.find(task => task.id === draft.base?.id); if (current) { actions.saved(selected); open(current) } }}>
                  {t('reloadSchedule')}
                </Button>
              )}
              <Button
                variant="primary"
                disabled={
                  busy ||
                  (!draft.submission &&
                    (!draft.title.trim() || !eligible.some(version => version.version === versionChoice)))
                }
                onClick={() => { void submit() }}
              >
                {t(draft.submission ? 'retrySubmission' : 'saveSchedule')}
              </Button>
            </div>
            {draft.base && (
              <section aria-label={t('scheduleHistory')} className={css.scheduleHistory}>
                <h3>{t('scheduleHistory')}</h3>
                {history.failure && <InlineNotice tone="danger">{t('loadFailed')}</InlineNotice>}
                {history.value?.records.map(receipt => (
                  <div key={receipt.id} className={css.row}>
                    <span>{new Date(receipt.scheduledAt).toLocaleString()}</span>
                    <Button size="sm" variant="outline" onClick={() => { props.openRun(receipt.reference) }}>{runStatus(receipt.reference)}</Button>
                  </div>
                ))}
                {history.value?.nextBefore && (
                  <div className={css.actions}>
                    <Button size="sm" variant="outline" onClick={() => { if (history.value?.nextBefore) setHistoryCursor(history.value.nextBefore) }}>{t('moreHistory')}</Button>
                  </div>
                )}
              </section>
            )}
          </div>
        </Modal>
      )}
      {remove && (
        <Modal open tone="warning" title={t('deleteSchedule')} closeLabel={t('close')} onClose={() => { if (!busy) setRemove(null) }}>
          <div className={css.form}>
            <p className={css.bodyText}>{t('deleteScheduleHelp', { title: remove.title })}</p>
            <div className={css.footer}>
              <Button variant="outline" disabled={busy} onClick={() => { setRemove(null) }}>{t('cancel')}</Button>
              <Button variant="primary" tone="danger" disabled={busy} onClick={() => { void change(remove, true) }}>{t('deleteSchedule')}</Button>
            </div>
          </div>
        </Modal>
      )}
    </AccentSurface>
  )
}
