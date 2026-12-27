/** Mobile Automation & Workflows page: schedules, rules, operations, pending workflow confirmations & conflict resolution. */
import { useEffect, useState } from 'react'
import { en, zh } from '@deepseek-ai/dsh-true-north-client-core/automation'
import { ScheduleManager, WorkflowManager } from './Management.tsx'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ScheduleEntry } from '@deepseek-ai/dsh-schedule/client'
import type {
  AutomationOperation,
  AutomationRequestId,
  AutomationRule,
  AutomationRuleInput,
  AutomationRuleId,
} from '@deepseek-ai/dsh-true-north-automation/types'
import type {
  ConflictAction,
  WorkflowConflictTicket,
  WorkflowWorkspace,
} from '@deepseek-ai/dsh-true-north-workflow/types'
import {
  useMobileApp,
  useDomainTranslator,
  useMobileResource,
  useMobileRuntime,
} from '../../runtime/app-controller.tsx'
import { useMobileNavigation, type AutomationSubTab } from '../../router/navigation.tsx'
import {
  Badge,
  BottomSheet,
  Button,
  EmptyState,
  ErrorBanner,
  SegmentedControl,
  SkeletonList,
  TopBar,
} from '../../ui/Components.tsx'
import { IconWorkflow } from '../../ui/Icons.tsx'

function newAutoRequestId(): AutomationRequestId {
  return brandString<AutomationRequestId>(
    `mob-auto-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
  )
}

export function AutomationPage({
  initialSubTab = 'workflows',
}: {
  readonly initialSubTab?: AutomationSubTab | undefined
}) {
  const { t, pushToast } = useMobileApp()
  const runtime = useMobileRuntime()
  const { pop, push } = useMobileNavigation()

  const [subTab, setSubTab] = useState<AutomationSubTab>(initialSubTab)
  const [schedules, setSchedules] = useState<readonly ScheduleEntry[]>([])
  const [generation, refresh] = useState(0)
  const [schedulesLoading, setSchedulesLoading] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)

  const autoSnap = useMobileResource('true-north-automation', 'dsh-resource://true-north-automation/snapshot')
  const wfSnap = useMobileResource('true-north-workflow', 'dsh-resource://true-north-workflow/snapshot')

  useEffect(() => {
    if (!runtime || subTab !== 'schedules') return
    setSchedulesLoading(true)
    void runtime.ctx.remote.schedule
      .catalog()
      .then((res) => {
        if (res.ok) setSchedules(res.value)
      })
      .finally(() => {
        setSchedulesLoading(false)
      })
  }, [runtime, subTab, generation])

  const handleRunSchedule = async (entry: ScheduleEntry): Promise<void> => {
    if (!runtime) return
    setBusyKey(`sched:${entry.id}`)
    try {
      const res = await runtime.ctx.remote.schedule.run({ id: entry.id })
      if (!res.ok) throw new Error(res.error.message)
      pushToast(t('settingsSavedToast'), 'success')
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
    } finally {
      setBusyKey(null)
    }
  }

  const ta = useDomainTranslator(en, zh)
  const [ruleDraft, setRuleDraft] = useState<AutomationRuleInput | null>(null)
  const [revision, setRevision] = useState<number | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [request, setRequest] = useState(newAutoRequestId)
  const [events, setEvents] = useState('')
  function editRule(row?: AutomationRule) {
    setRevision(row?.revision ?? null)
    setEvents(row?.eventTypes.join(', ') ?? '')
    setDeleting(false)
    setRequest(newAutoRequestId())
    setRuleDraft(
      row
        ? {
          id: row.id,
          title: row.title,
          enabled: row.enabled,
          source: row.source,
          eventTypes: row.eventTypes,
          action: row.action,
          outputSchema: row.outputSchema,
          derivedEventTypes: row.derivedEventTypes,
          childRuleIds: row.childRuleIds,
          notificationConnectionIds: row.notificationConnectionIds,
        }
        : {
          id: brandString<AutomationRuleId>(newAutoRequestId().toString()),
          title: '',
          enabled: false,
          source: '',
          eventTypes: [],
          action: { kind: 'assistant', instructions: '', preset: '' },
          outputSchema: {},
          derivedEventTypes: [],
          childRuleIds: [],
          notificationConnectionIds: [],
        },
    )
  }
  async function saveRule() {
    if (!runtime || !ruleDraft) return
    if (revision !== null && autoSnap.value?.rules.find(row => row.id === ruleDraft.id)?.revision !== revision) {
      pushToast(t('recordConflict'), 'danger')
      return
    }
    setBusyKey('save')
    try {
      const service = runtime.ctx.remote.trueNorthAutomation
      const result = deleting
        ? await service.removeRule({ id: ruleDraft.id, requestId: request })
        : await service.saveRule({
          requestId: request,
          rule: {
            ...ruleDraft,
            eventTypes: events
              .split(/[,，\n]/u)
              .map(v => v.trim())
              .filter(Boolean),
          },
        })
      if (!result.ok) throw new Error(result.error.message)
      setRuleDraft(null)
      pushToast(t('settingsSavedToast'), 'success')
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
    } finally {
      setBusyKey(null)
    }
  }

  const handleToggleRule = async (rule: AutomationRule): Promise<void> => {
    if (!runtime) return
    setBusyKey(`rule:${rule.id}`)
    try {
      const res = await runtime.ctx.remote.trueNorthAutomation.setRuleEnabled({
        requestId: newAutoRequestId(),
        id: rule.id,
        enabled: !rule.enabled,
      })
      if (!res.ok) throw new Error(res.error.message)
      pushToast(t('settingsSavedToast'), 'success')
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
    } finally {
      setBusyKey(null)
    }
  }

  const handleStartRule = async (rule: AutomationRule): Promise<void> => {
    if (!runtime) return
    setBusyKey(`start:${rule.id}`)
    try {
      const res = await runtime.ctx.remote.trueNorthAutomation.start({
        requestId: newAutoRequestId(),
        ruleId: rule.id,
        payload: {},
        matterKey: `manual-${Date.now().toString(36)}`,
      })
      if (!res.ok) throw new Error(res.error.message)
      pushToast(t('settingsSavedToast'), 'success')
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
    } finally {
      setBusyKey(null)
    }
  }

  const handleCancelOperation = async (op: AutomationOperation): Promise<void> => {
    if (!runtime) return
    setBusyKey(`cancel:${op.id}`)
    try {
      const res = await runtime.ctx.remote.trueNorthAutomation.cancel({
        requestId: newAutoRequestId(),
        operationId: op.id,
      })
      if (!res.ok) throw new Error(res.error.message)
      pushToast(t('settingsSavedToast'), 'success')
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
    } finally {
      setBusyKey(null)
    }
  }

  const handleConfirmWorkspace = async (ws: WorkflowWorkspace): Promise<void> => {
    if (!runtime) return
    setBusyKey(`ws:${ws.id}`)
    try {
      const res = await runtime.ctx.remote.trueNorthWorkflow.confirmWorkspace(ws.id, ws.revision, ws.state)
      if (!res.ok) throw new Error(res.error.message)
      pushToast(t('settingsSavedToast'), 'success')
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
    } finally {
      setBusyKey(null)
    }
  }

  const handleResolveTicket = async (ticket: WorkflowConflictTicket, action: ConflictAction): Promise<void> => {
    if (!runtime) return
    setBusyKey(`ticket:${ticket.id}:${action}`)
    try {
      const res = await runtime.ctx.remote.trueNorthWorkflow.resolveConflict({
        ticketId: ticket.id,
        revision: ticket.revision,
        action,
      })
      if (!res.ok) throw new Error(res.error.message)
      pushToast(t('settingsSavedToast'), 'success')
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
    } finally {
      setBusyKey(null)
    }
  }

  const handleOpenAssist = async (ticket: WorkflowConflictTicket): Promise<void> => {
    if (!runtime) return
    setBusyKey(`assist:${ticket.id}`)
    try {
      const res = await runtime.ctx.remote.trueNorthWorkflowAssist.open({
        ticketId: ticket.id,
        revision: ticket.revision,
      })
      if (!res.ok) throw new Error(res.error.message)
      if (res.value.status === 'started' || res.value.status === 'existing') {
        push({ kind: 'chat-detail', sessionId: res.value.sessionId })
      } else {
        pushToast(t('settingsOperationFailed'), 'danger')
      }
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
    } finally {
      setBusyKey(null)
    }
  }

  const pendingWorkspaces = (wfSnap.value?.workspaces ?? []).filter(
    ws => ws.status === 'pending' || ws.status === 'open',
  )
  const openTickets = (wfSnap.value?.tickets ?? []).filter(ticket => ticket.status === 'open')

  return (
    <div className="tnm-shell tnm-page" data-dsw-accent={subTab === 'workflows' ? 'indigo' : 'blue'}>
      <TopBar title={t('hubAutomation')} onBack={pop} />

      <div className="tnm-scroll">
        <div className="tnm-stack">
          <SegmentedControl
            value={subTab}
            options={[
              {
                value: 'workflows',
                label: t('autoTabWorkflows'),
                count: pendingWorkspaces.length + openTickets.length,
              },
              { value: 'schedules', label: t('autoTabSchedules') },
              { value: 'rules', label: t('autoTabRules') },
              { value: 'operations', label: t('autoTabOperations') },
            ]}
            onChange={setSubTab}
          />

          {subTab === 'workflows' ? (
            <div className="tnm-stack-lg">
              {wfSnap.status === 'failed' && wfSnap.failure ? <ErrorBanner message={wfSnap.failure.message} /> : null}
              {wfSnap.status === 'loading' && !wfSnap.value ? (
                <SkeletonList count={3} />
              ) : (
                <>
                  {wfSnap.value && <WorkflowManager data={wfSnap.value} />}
                  {pendingWorkspaces.length > 0 ? (
                    <section className="tnm-stack">
                      <div className="tnm-section-header">
                        <h2 className="tnm-section-title">{t('autoPendingReviews')}</h2>
                        <Badge tone="warning">{String(pendingWorkspaces.length)}</Badge>
                      </div>
                      {pendingWorkspaces.map(ws => (
                        <div key={ws.id} className="tnm-card tnm-stack">
                          <div className="tnm-row-between">
                            <span className="tnm-title-md">{ws.nodeKey}</span>
                            <Badge tone="warning">{ws.status}</Badge>
                          </div>
                          <div className="tnm-meta tnm-mono">{ws.commandId}</div>
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={busyKey === `ws:${ws.id}`}
                            onClick={() => {
                              void handleConfirmWorkspace(ws)
                            }}
                          >
                            {t('autoConfirmPlan')}
                          </Button>
                        </div>
                      ))}
                    </section>
                  ) : null}

                  {openTickets.length > 0 ? (
                    <section className="tnm-stack">
                      <div className="tnm-section-header">
                        <h2 className="tnm-section-title">{t('autoConflictTickets')}</h2>
                        <Badge tone="danger">{String(openTickets.length)}</Badge>
                      </div>
                      {openTickets.map(ticket => (
                        <div key={ticket.id} className="tnm-card tnm-stack">
                          <div className="tnm-row-between">
                            <span className="tnm-title-md">{ticket.nodeKey}</span>
                            <Badge tone="danger">{ticket.phase}</Badge>
                          </div>
                          <div className="tnm-meta tnm-mono">{ticket.commandId}</div>
                          <div className="tnm-row-wrap">
                            {ticket.allowedActions.map(action => (
                              <Button
                                key={action}
                                size="sm"
                                variant="secondary"
                                disabled={busyKey === `ticket:${ticket.id}:${action}`}
                                onClick={() => {
                                  void handleResolveTicket(ticket, action)
                                }}
                              >
                                {action}
                              </Button>
                            ))}
                            <Button
                              size="sm"
                              variant="primary"
                              disabled={busyKey === `assist:${ticket.id}`}
                              onClick={() => {
                                void handleOpenAssist(ticket)
                              }}
                            >
                              {t('autoOpenAssist')}
                            </Button>
                          </div>
                        </div>
                      ))}
                    </section>
                  ) : null}

                  {!wfSnap.value?.definitions.length &&
                  !wfSnap.value?.plans.length &&
                  pendingWorkspaces.length === 0 &&
                  openTickets.length === 0 ? (
                      <EmptyState icon={<IconWorkflow size={22} />} title={t('autoEmptyWorkflows')} />
                    ) : null}
                </>
              )}
            </div>
          ) : null}

          {subTab === 'schedules' ? (
            <div className="tnm-stack">
              <ScheduleManager entries={schedules} refresh={() => refresh(value => value + 1)} />
              {schedulesLoading ? (
                <SkeletonList count={3} />
              ) : schedules.length === 0 ? (
                <EmptyState title={t('autoEmptySchedules')} />
              ) : (
                schedules.map(entry => (
                  <div key={entry.id} className="tnm-card tnm-row-between">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="tnm-title-md">{entry.title || entry.id}</div>
                      <div className="tnm-row-wrap" style={{ marginTop: 4 }}>
                        <Badge tone={entry.status === 'active' ? 'success' : 'neutral'}>{entry.status}</Badge>
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={busyKey === `sched:${entry.id}`}
                      onClick={() => {
                        void handleRunSchedule(entry)
                      }}
                    >
                      {t('autoRunNow')}
                    </Button>
                  </div>
                ))
              )}
            </div>
          ) : null}

          {subTab === 'rules' ? (
            <div className="tnm-stack">
              <Button onClick={() => editRule()}>{ta('newRule')}</Button>
              <BottomSheet
                open={!!ruleDraft}
                title={revision === null ? ta('newRule') : ta('edit')}
                onClose={() => setRuleDraft(null)}
              >
                {ruleDraft && (
                  <div className="tnm-stack" onChange={() => setRequest(newAutoRequestId())}>
                    <label>
                      {ta('name')}
                      <input
                        className="tnm-input"
                        value={ruleDraft.title}
                        onChange={e => setRuleDraft({ ...ruleDraft, title: e.target.value })}
                      />
                    </label>
                    <label>
                      {ta('source')}
                      <input
                        className="tnm-input"
                        value={ruleDraft.source}
                        onChange={e => setRuleDraft({ ...ruleDraft, source: e.target.value })}
                      />
                    </label>
                    <label>
                      {ta('eventTypes')}
                      <input className="tnm-input" value={events} onChange={e => setEvents(e.target.value)} />
                    </label>
                    {ruleDraft.action.kind === 'assistant' && (
                      <label>
                        {ta('preset')}
                        <input
                          className="tnm-input"
                          value={ruleDraft.action.preset}
                          onChange={(e) => {
                            if (ruleDraft.action.kind === 'assistant')
                              setRuleDraft({ ...ruleDraft, action: { ...ruleDraft.action, preset: e.target.value } })
                          }}
                        />
                      </label>
                    )}
                    {ruleDraft.action.kind !== 'workflow' && (
                      <label>
                        {ta('instructions')}
                        <textarea
                          className="tnm-textarea"
                          value={ruleDraft.action.instructions}
                          onChange={(e) => {
                            if (ruleDraft.action.kind !== 'workflow')
                              setRuleDraft({
                                ...ruleDraft,
                                action: { ...ruleDraft.action, instructions: e.target.value },
                              })
                          }}
                        />
                      </label>
                    )}
                    <strong>{ta('notificationChannels')}</strong>
                    {autoSnap.value?.connections
                      .filter(c => c.kind === 'notification')
                      .map(c => (
                        <label key={c.id}>
                          <input
                            type="checkbox"
                            disabled={!c.enabled && !ruleDraft.notificationConnectionIds.includes(c.id)}
                            checked={ruleDraft.notificationConnectionIds.includes(c.id)}
                            onChange={e =>
                              setRuleDraft({
                                ...ruleDraft,
                                notificationConnectionIds: e.target.checked
                                  ? [...ruleDraft.notificationConnectionIds, c.id]
                                  : ruleDraft.notificationConnectionIds.filter(id => id !== c.id),
                              })
                            }
                          />
                          {c.name} · {ta(('connection.' + c.status) as `connection.${typeof c.status}`)}
                        </label>
                      ))}
                    {revision !== null && (
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setDeleting(!deleting)
                          setRequest(newAutoRequestId())
                        }}
                      >
                        {deleting ? t('cancel') : ta('remove')}
                      </Button>
                    )}
                    <Button
                      disabled={!!busyKey}
                      variant={deleting ? 'danger' : 'primary'}
                      onClick={() => {
                        void saveRule()
                      }}
                    >
                      {deleting ? t('confirmDelete') : ta('save')}
                    </Button>
                  </div>
                )}
              </BottomSheet>
              {autoSnap.status === 'failed' && autoSnap.failure ? (
                <ErrorBanner message={autoSnap.failure.message} />
              ) : null}
              {autoSnap.status === 'loading' && !autoSnap.value ? (
                <SkeletonList count={3} />
              ) : !autoSnap.value || autoSnap.value.rules.length === 0 ? (
                <EmptyState title={t('autoEmptyRules')} />
              ) : (
                autoSnap.value.rules.map(rule => (
                  <div key={rule.id} className="tnm-card tnm-stack">
                    <div className="tnm-row-between">
                      <span className="tnm-title-md">{rule.title}</span>
                      <Badge tone={rule.enabled ? 'success' : 'neutral'}>
                        {rule.enabled ? t('autoEnabled') : t('autoDisabled')}
                      </Badge>
                    </div>
                    <div className="tnm-meta">{rule.source}</div>
                    <Button size="sm" variant="ghost" onClick={() => editRule(rule)}>
                      {t('edit')}
                    </Button>
                    <div className="tnm-row-wrap">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busyKey === `rule:${rule.id}`}
                        onClick={() => {
                          void handleToggleRule(rule)
                        }}
                      >
                        {rule.enabled ? t('autoDisabled') : t('autoEnabled')}
                      </Button>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busyKey === `start:${rule.id}`}
                        onClick={() => {
                          void handleStartRule(rule)
                        }}
                      >
                        {t('autoStartRule')}
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>
          ) : null}

          {subTab === 'operations' ? (
            <div className="tnm-stack">
              {autoSnap.status === 'loading' && !autoSnap.value ? (
                <SkeletonList count={3} />
              ) : !autoSnap.value || autoSnap.value.operations.length === 0 ? (
                <EmptyState title={t('autoEmptyOperations')} />
              ) : (
                autoSnap.value.operations.slice(0, 30).map(op => (
                  <div key={op.id} className="tnm-card tnm-stack">
                    <div className="tnm-row-between">
                      <span className="tnm-title-md">{op.title}</span>
                      <Badge
                        tone={
                          op.status === 'completed'
                            ? 'success'
                            : op.status === 'failed' || op.status === 'result_unknown'
                              ? 'danger'
                              : 'warning'
                        }
                      >
                        {op.status}
                      </Badge>
                    </div>
                    {op.summary || op.problem ? <p className="tnm-subtitle">{op.summary || op.problem}</p> : null}
                    {op.status === 'running' || op.status === 'pending' || op.status === 'waiting_answer' ? (
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={busyKey === `cancel:${op.id}`}
                        onClick={() => {
                          void handleCancelOperation(op)
                        }}
                      >
                        {t('autoCancelRun')}
                      </Button>
                    ) : null}
                  </div>
                ))
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
