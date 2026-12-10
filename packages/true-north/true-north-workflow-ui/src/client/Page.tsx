/** Native business workflow navigation, execution records and human decisions. */
import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import {
  Button,
  EmptyState,
  IconBranchOutlineRegular,
  IconPlusOutlineRegular,
  IconRefreshOutlineRegular,
  InlineNotice,
  ListSkeleton,
  Modal,
  Tag,
  type TagTone,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { WorkflowActions } from './types.ts'
import type { WorkflowStoreProps } from './store.ts'
import { associationDraftKey } from './store.ts'
import type { WorkflowLocaleKey } from './locales.ts'
import { AssociationForm, ConflictForm, RollbackForm, WorkspaceForm } from './Dialogs.tsx'
import { Editor } from './Editor.tsx'
import { CompositionReview } from './Composition.tsx'
import { EventTimeline } from './EventTimeline.tsx'
import { definitionText } from './definition-text.ts'
import { ResourceSummary } from './ResourcePicker.tsx'
import css from './Workflow.module.css'

type Props = PropsRuntime<'main'> & PropsRenderFactories & PropsRenderSlots<'trueNorth.workflow.header'> & PropsLocale<'trueNorthWorkflow'> & InjectFace<WorkflowActions> & WorkflowStoreProps
type Dialog =
  | { kind: 'association'; key: string }
  | { kind: 'workspace'; id: W.WorkflowWorkspaceId }
  | { kind: 'conflict'; id: W.WorkflowTicketId }
  | { kind: 'rollback'; plan: W.WorkflowPlan }
  | { kind: 'run'; id: W.WorkflowPlanId }
  | { kind: 'composition'; id: W.WorkflowCompositionId }

function planStatusTone(status: string): TagTone {
  switch (status) {
    case 'completed':
      return 'success'
    case 'running':
    case 'waiting_human':
      return 'info'
    case 'waiting_conflict':
    case 'result_unknown':
    case 'rolling_back':
      return 'warning'
    case 'failed':
      return 'danger'
    default:
      return 'neutral'
  }
}

function nodeStatusTone(status: string): TagTone {
  switch (status) {
    case 'completed':
      return 'success'
    case 'running':
    case 'waiting_human':
      return 'info'
    case 'waiting_conflict':
    case 'result_unknown':
    case 'compensating':
      return 'warning'
    case 'failed':
      return 'danger'
    default:
      return 'neutral'
  }
}

/**
 * Reuse the native branch glyph for business workflow navigation.
 * @param props - Sidebar-provided icon size.
 * @returns the existing branch icon.
 */
export function WorkflowIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconBranchOutlineRegular size={size} />
}

/**
 * Present committed business records through one native resource.
 * @param props - Versioned user actions, native observation and retained draft state.
 * @returns workflow definitions, runs, conflict decisions and the event timeline.
 */
export function WorkflowPage(props: Props) {
  const { t, actions, label } = props
  const tab = props.useStore(state => state.tab),
    editing = props.useStore(state => state.editing)
  const locatedAssociation = props.useStore(state => state.locatedAssociation)
  const locatedReview = props.useStore(state => state.locatedReview)
  const associationDrafts = props.useStore(state => state.associationDrafts)
  const container = useRef<HTMLElement>(null)
  const focusedAssociation = useRef(0)
  const openedReview = useRef(0)
  const language = props.useLocalization(value => value.active)
  props.useLocalization(value => value.revision)
  const [retry, setRetry] = useState(0),
    [dialog, setDialog] = useState<Dialog | null>(null),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState<WorkflowLocaleKey | null>(null)
  const resource = props.useResource<'true-north-workflow'>(
    `dsh-resource://true-north-workflow/snapshot?retry=${retry}`,
  )
  const data = resource.value
  useEffect(() => {
    if (!locatedReview || openedReview.current === locatedReview.request || !data) return
    if (locatedReview.kind === 'workspace') {
      const workspace = data.workspaces.find(value => value.id === locatedReview.id)
      if (!workspace) return
      actions.workspace(workspace)
      setDialog({ kind: 'workspace', id: workspace.id })
    } else if (locatedReview.kind === 'ticket') {
      const ticket = data.tickets.find(value => value.id === locatedReview.id)
      if (!ticket) return
      setDialog({ kind: 'conflict', id: ticket.id })
    } else {
      if (!data.plans.some(plan => plan.id === locatedReview.id)) return
      setDialog({ kind: 'run', id: locatedReview.id })
    }
    openedReview.current = locatedReview.request
  }, [data, locatedReview, actions])
  useEffect(() => {
    if (
      tab !== 'associations' ||
      !locatedAssociation ||
      dialog ||
      focusedAssociation.current === locatedAssociation.request
    )
      return
    const row = [...(container.current?.querySelectorAll<HTMLElement>('[data-association-id]') ?? [])].find(
      element => element.dataset.associationId === locatedAssociation.id,
    )
    const button = row?.querySelector<HTMLButtonElement>('button')
    if (row && button) {
      row.scrollIntoView({ block: 'nearest' })
      button.focus({ preventScroll: true })
      focusedAssociation.current = locatedAssociation.request
    }
  }, [data, tab, dialog, locatedAssociation])
  useEffect(() => {
    if (dialog?.kind === 'association' && !Object.hasOwn(associationDrafts, dialog.key)) setDialog(null)
  }, [associationDrafts, dialog])
  const close = (): void => {
    setDialog(null)
  }
  const reviewedWorkspace =
    dialog?.kind === 'workspace' ? data?.workspaces.find(value => value.id === dialog.id) : undefined
  const reviewedPlan = reviewedWorkspace
    ? data?.plans.find(value => value.id === reviewedWorkspace.planId)
    : undefined
  const reviewedTicket = dialog?.kind === 'conflict' ? data?.tickets.find(value => value.id === dialog.id) : undefined
  const inspectedPlan = dialog?.kind === 'run' ? data?.plans.find(value => value.id === dialog.id) : undefined
  const reviewedComposition =
    dialog?.kind === 'composition' ? data?.compositions.find(value => value.id === dialog.id) : undefined
  const time = (value: string): string => new Date(value).toLocaleString(language)
  const openWorkspace = (workspace: W.WorkflowWorkspace): void => {
    actions.workspace(workspace)
    setDialog({ kind: 'workspace', id: workspace.id })
  }
  const openAssociation = (association: W.WorkflowAssociation | null): void => {
    const key = associationDraftKey(association?.id ?? null)
    actions.association(key, association)
    setDialog({ kind: 'association', key })
  }
  const openTickets = data?.tickets.filter(value => value.status === 'open') ?? []
  const pendingWorkspaces = data?.workspaces.filter(value =>
    ['pending', 'open', 'confirming'].includes(value.status)) ?? []
  const pendingAssociations = Object.entries(associationDrafts).filter(([, draft]) =>
    draft.submission !== null && (draft.id === null || !data?.associations.some(value => value.id === draft.id)))
  const caption = (definition: W.WorkflowDefinition): { title: string; description: string } =>
    definitionText(definition, data?.catalog.templates ?? {}, label)
  const definitionTitle = (id: W.WorkflowDefinitionId, fallback: string = id): string => {
    const definition = data?.definitions.find(value => value.id === id)
    return definition ? caption(definition).title : fallback
  }
  const planTitle = (plan: W.WorkflowPlan): string =>
    plan.origin.kind === 'composition' ? plan.origin.input.title : definitionTitle(plan.origin.definitionId, plan.id)
  const nodeTitle = (plan: W.WorkflowPlan, state: W.WorkflowNodeState): string => {
    if (plan.origin.kind !== 'composition') return state.nodeKey
    const node = plan.graph.nodes.find(value => value.key === state.nodeKey)
    if (!node) return state.nodeKey
    if (node.kind === 'source')
      return (
        state.sourceTitle ??
        plan.origin.input.nodes.find(
          value => value.workspace.id === node.workspace.id && value.workspace.source === node.workspace.source,
        )?.key ??
        state.nodeKey
      )
    const spec =
      node.kind === 'workspace' ? plan.pins.workspaces[node.contributionId] : plan.pins.commands[node.contributionId]
    return props.label(spec?.nameKey, node.contributionId)
  }
  const recover = async (): Promise<void> => {
    setBusy(true)
    setNotice(null)
    try {
      const result = await props.recover()
      setNotice(result.ok ? 'recovering' : 'failed')
    } catch (_error) {
      setNotice('failed')
    } finally {
      setBusy(false)
    }
  }
  const retryDelivery = async (id: W.WorkflowEventId): Promise<void> => {
    setBusy(true)
    try {
      const result = await props.retryDelivery(id)
      if (!result.ok || !result.value) setNotice('failed')
    } catch (_error) {
      setNotice('failed')
    } finally {
      setBusy(false)
    }
  }
  const detach = async (plan: W.WorkflowPlan): Promise<void> => {
    setBusy(true)
    setNotice(null)
    try {
      const result = await props.detach(plan.id, plan.revision)
      if (!result.ok) setNotice('unknown')
      else if (result.value.status !== 'applied' && result.value.status !== 'noop') setNotice('conflict')
      else close()
    } catch (_error) {
      setNotice('unknown')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section ref={container} className={css.page} aria-label={t('title')}>
      {!(editing && data) && props.renderSlot('trueNorth.workflow.header', { active: 'workflows' })}
      <div className={css.pageScroll}>
        <div className={clsx(css.pageContent, editing && data && css.pageContentWide)}>
          {data && resource.failure && (
            <div className={css.bannerNotice}>
              <InlineNotice
                tone="danger"
                action={(
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setRetry(value => value + 1)
                    }}
                  >
                    {t('refresh')}
                  </Button>
                )}
              >
                {t('failed')}
              </InlineNotice>
            </div>
          )}
          {editing && data ? (
            <Editor {...props} snapshot={data} />
          ) : (
            <>
              <header className={css.sectionHeader}>
                <div className={css.sectionHeading}>
                  <h2>{t('title')}</h2>
                  <p>{t('description')}</p>
                </div>
                <div className={css.actions}>
                  <Button
                    size="sm"
                    variant="outline"
                    className={css.headerAction}
                    icon={<IconRefreshOutlineRegular size={13} />}
                    disabled={busy}
                    onClick={() => {
                      setRetry(value => value + 1)
                    }}
                  >
                    {t('refresh')}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className={css.headerAction}
                    disabled={busy || !data}
                    onClick={() => {
                      void recover()
                    }}
                  >
                    {t('recover')}
                  </Button>
                  {tab === 'definitions' && (
                    <Button
                      size="sm"
                      variant="primary"
                      className={css.headerAction}
                      icon={<IconPlusOutlineRegular size={13} />}
                      disabled={!data}
                      onClick={() => {
                        actions.open(null)
                      }}
                    >
                      {t('new')}
                    </Button>
                  )}
                  {tab === 'associations' && (
                    <Button
                      size="sm"
                      variant="primary"
                      className={css.headerAction}
                      icon={<IconPlusOutlineRegular size={13} />}
                      disabled={!data}
                      onClick={() => {
                        openAssociation(null)
                      }}
                    >
                      {t('associate')}
                    </Button>
                  )}
                </div>
              </header>
              <nav className={css.viewTabs} aria-label={t('views')}>
                {(['definitions', 'compositions', 'associations', 'runs', 'issues', 'events'] as const).map((value) => {
                  const issueCount = value === 'issues' ? openTickets.length + pendingWorkspaces.length : 0
                  return (
                    <button
                      key={value}
                      type="button"
                      className={css.viewTab}
                      aria-pressed={tab === value}
                      aria-label={issueCount > 0 ? `${t(value)} · ${issueCount}` : undefined}
                      onClick={() => {
                        actions.tab(value)
                        setNotice(null)
                      }}
                    >
                      <span>{t(value)}</span>
                      {issueCount > 0 && <span className={css.tabBadge} aria-hidden="true">{issueCount}</span>}
                    </button>
                  )
                })}
              </nav>
              {notice && (
                <div className={css.bannerNotice}>
                  <InlineNotice tone={notice === 'recovering' ? 'info' : 'warning'} role="status">
                    {t(notice)}
                  </InlineNotice>
                </div>
              )}
              {data?.recoveryProblem && (
                <div className={css.bannerNotice}>
                  <InlineNotice tone="danger">{t('recoveryFailed')}</InlineNotice>
                </div>
              )}
              <div className={css.content}>
                {!data ? (
                  resource.failure ? (
                    <InlineNotice tone="danger">{t('failed')}</InlineNotice>
                  ) : (
                    <ListSkeleton label={t('loading')} />
                  )
                ) : (
                  <>
                    {tab === 'compositions' && (
                      <>
                        {!data.compositions.length ? (
                          <EmptyState title={t('noCompositions')} />
                        ) : (
                          <div className={css.list}>
                            {data.compositions.map(value => (
                              <article key={value.id} className={css.row}>
                                <div className={css.rowInfo}>
                                  <div className={css.rowTitleLine}>
                                    <h3>{value.title}</h3>
                                    <Tag tone="neutral">{t('draft')}</Tag>
                                  </div>
                                  <div className={css.meta}>
                                    <span>{t('version', { version: value.revision })}</span>
                                    <span>{time(value.updatedAt)}</span>
                                  </div>
                                </div>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    actions.reviewComposition(value)
                                    setDialog({ kind: 'composition', id: value.id })
                                  }}
                                >
                                  {t('review')}
                                </Button>
                              </article>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                    {tab === 'definitions' && (
                      <>
                        {!data.definitions.length ? (
                          <EmptyState title={t('noDefinitions')} />
                        ) : (
                          <div className={css.list}>
                            {data.definitions.map(value => (
                              <article key={value.id} className={css.row}>
                                <div className={css.rowInfo}>
                                  <div className={css.rowTitleLine}>
                                    <h3>{caption(value).title}</h3>
                                    {value.status === 'draft' && <Tag tone="neutral">{t('draft')}</Tag>}
                                    {value.currentVersion !== null && (
                                      <Tag tone="info">{t('version', { version: value.currentVersion })}</Tag>
                                    )}
                                  </div>
                                  {value.description && <p className={css.help}>{caption(value).description}</p>}
                                  <div className={css.meta}>
                                    <span>{time(value.updatedAt)}</span>
                                  </div>
                                </div>
                                <div className={css.actions}>
                                  {value.currentVersion !== null && value.graph.start.eventContributionId === 'schedule.due' && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => { if (value.currentVersion !== null) props.schedule(value.id, value.currentVersion) }}
                                    >
                                      {t('createSchedule')}
                                    </Button>
                                  )}
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => {
                                      actions.open(value)
                                    }}
                                  >
                                    {t('edit')}
                                  </Button>
                                </div>
                              </article>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                    {tab === 'associations' && (
                      <>
                        {!data.associations.length && !pendingAssociations.length ? (
                          <EmptyState title={t('noAssociations')} />
                        ) : (
                          <div className={css.list}>
                            {pendingAssociations.map(([key, draft]) => {
                              const submission = draft.submission
                              if (!submission) return null
                              const owner = submission.input.owner
                              return (
                                <article key={key} className={css.row}>
                                  <div className={css.rowInfo}>
                                    <h3>
                                      <ResourceSummary
                                        {...props}
                                        owner={owner}
                                        generation={retry}
                                        available={Object.hasOwn(data.catalog.resources, `${owner.namespace}.${owner.kind}`)}
                                      />
                                    </h3>
                                    <p className={css.help}>{t('unknown')}</p>
                                  </div>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => { setDialog({ kind: 'association', key }) }}
                                  >
                                    {t('retry')}
                                  </Button>
                                </article>
                              )
                            })}
                            {data.associations.map(value => (
                              <article
                                key={value.id}
                                className={css.row}
                                data-association-id={value.id}
                                aria-current={locatedAssociation?.id === value.id ? 'true' : undefined}
                              >
                                <div className={css.rowInfo}>
                                  <div className={css.rowTitleLine}>
                                    <h3>
                                      <ResourceSummary
                                        {...props}
                                        owner={value.owner}
                                        generation={retry + value.revision}
                                        available={Object.hasOwn(
                                          data.catalog.resources,
                                          `${value.owner.namespace}.${value.owner.kind}`,
                                        )}
                                      />
                                    </h3>
                                    <Tag tone={value.enabled ? 'success' : 'neutral'}>
                                      {t(value.enabled ? 'enabled' : 'disabled')}
                                    </Tag>
                                  </div>
                                  <div className={css.meta}>
                                    <span>{definitionTitle(value.definitionId)}</span>
                                    <span>
                                      {value.versionPolicy === 'pinned'
                                        ? t('version', { version: value.pinnedVersion ?? 0 })
                                        : t('latest')}
                                    </span>
                                  </div>
                                </div>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    openAssociation(value)
                                  }}
                                >
                                  {t('edit')}
                                </Button>
                              </article>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                    {tab === 'runs' && (
                      <>
                        {!data.plans.length ? (
                          <EmptyState title={t('noRuns')} />
                        ) : (
                          <div className={css.list}>
                            {[...data.plans].reverse().map(plan => (
                              <article key={plan.id} className={css.row}>
                                <div className={css.rowInfo}>
                                  <div className={css.rowTitleLine}>
                                    <h3>{planTitle(plan)}</h3>
                                    <Tag tone={planStatusTone(plan.status)}>{t(`status.${plan.status}`)}</Tag>
                                  </div>
                                  <div className={css.meta}>
                                    <span>{time(plan.startedAt)}</span>
                                    <span>
                                      {t('version', {
                                        version:
                                          plan.origin.kind !== 'composition'
                                            ? plan.origin.definitionVersion
                                            : plan.origin.compositionRevision,
                                      })}
                                    </span>
                                  </div>
                                </div>
                                <div className={css.actions}>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => {
                                      setDialog({ kind: 'run', id: plan.id })
                                    }}
                                  >
                                    {t('review')}
                                  </Button>
                                  {data.workspaces
                                    .filter(
                                      value =>
                                        value.planId === plan.id && ['pending', 'open', 'confirming'].includes(value.status),
                                    )
                                    .map(value => (
                                      <Button
                                        key={value.id}
                                        size="sm"
                                        variant="primary"
                                        onClick={() => {
                                          openWorkspace(value)
                                        }}
                                      >
                                        {label(plan.pins.workspaces[value.contributionId]?.nameKey, t('review'))}
                                      </Button>
                                    ))}
                                </div>
                              </article>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                    {tab === 'issues' && (
                      <>
                        {!openTickets.length && !pendingWorkspaces.length && !data.deliveryProblems.length ? (
                          <EmptyState title={t('noIssues')} />
                        ) : (
                          <div className={css.list}>
                            {pendingWorkspaces.map((value) => {
                              const plan = data.plans.find(row => row.id === value.planId)
                              return (
                                <article key={value.id} className={css.row}>
                                  <div className={css.rowInfo}>
                                    <div className={css.rowTitleLine}>
                                      <h3>{plan ? planTitle(plan) : value.planId}</h3>
                                      <Tag tone="warning">
                                        {t(value.status === 'confirming' ? 'status.result_unknown' : 'pending')}
                                      </Tag>
                                    </div>
                                  </div>
                                  <Button
                                    size="sm"
                                    variant="primary"
                                    disabled={!plan}
                                    onClick={() => { openWorkspace(value) }}
                                  >
                                    {label(plan?.pins.workspaces[value.contributionId]?.nameKey, t('review'))}
                                  </Button>
                                </article>
                              )
                            })}
                            {openTickets.map(value => (
                              <article key={value.id} className={css.row}>
                                <div className={css.rowInfo}>
                                  <h3>{label(data.catalog.commands[value.commandId]?.nameKey, value.commandId)}</h3>
                                  <p className={css.help}>{value.nodeKey}</p>
                                </div>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    setDialog({ kind: 'conflict', id: value.id })
                                  }}
                                >
                                  {t('review')}
                                </Button>
                              </article>
                            ))}
                            {data.deliveryProblems.map(value => (
                              <article key={value.eventId} className={css.row}>
                                <div className={css.rowInfo}>
                                  <h3>{t('deliveryFailed')}</h3>
                                  <p className={css.technical}>{value.eventId}</p>
                                </div>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={busy}
                                  onClick={() => {
                                    void retryDelivery(value.eventId)
                                  }}
                                >
                                  {t('retryDelivery')}
                                </Button>
                              </article>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                    {tab === 'events' && (
                      <EventTimeline
                        events={data.events}
                        catalog={data.catalog}
                        t={t}
                        label={label}
                        language={language}
                        openResource={props.openEventResource}
                      />
                    )}
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      {dialog?.kind === 'association' && data && (
        <AssociationForm
          key={dialog.key}
          {...props}
          draftKey={dialog.key}
          associations={data.associations}
          definitions={data.definitions}
          templates={data.catalog.templates}
          resourceKinds={data.catalog.resources}
          close={close}
        />
      )}
      {reviewedComposition && (
        <CompositionReview
          key={reviewedComposition.id}
          {...props}
          value={reviewedComposition}
          close={close}
          activated={(plan) => {
            actions.tab('runs')
            setDialog({ kind: 'run', id: plan.id })
          }}
        />
      )}
      {reviewedWorkspace && reviewedPlan && (
        <WorkspaceForm
          key={reviewedWorkspace.id}
          {...props}
          workspace={reviewedWorkspace}
          plan={reviewedPlan}
          close={close}
        />
      )}
      {reviewedTicket && <ConflictForm key={reviewedTicket.id} {...props} ticket={reviewedTicket} close={close} />}
      {dialog?.kind === 'rollback' && <RollbackForm {...props} plan={dialog.plan} close={close} />}
      {inspectedPlan && (
        <Modal
          open
          title={planTitle(inspectedPlan)}
          closeLabel={t('close')}
          onClose={close}
          className={clsx(css.wideDialog)}
          contentClassName={clsx(css.dialogContent)}
        >
          <div className={css.form}>
            <div className={css.meta}>
              <Tag tone={planStatusTone(inspectedPlan.status)}>{t(`status.${inspectedPlan.status}`)}</Tag>
              <span>{time(inspectedPlan.startedAt)}</span>
            </div>
            {inspectedPlan.origin.kind === 'schedule' && (
              <p className={css.bodyText}>
                {t('scheduleRunSource', {
                  task: inspectedPlan.origin.taskId,
                  version: inspectedPlan.origin.definitionVersion,
                  time: time(inspectedPlan.origin.scheduledAt),
                })}
              </p>
            )}
            {inspectedPlan.origin.kind === 'automation' && (
              <div className={css.actions}>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    if (inspectedPlan.origin.kind === 'automation') {
                      void props.openEventResource(
                        `tn://automation/operations/${encodeURIComponent(inspectedPlan.origin.operationId)}`,
                      )
                    }
                  }}
                >
                  {t('automationRunSource')}
                </Button>
              </div>
            )}
            <p className={css.technical}>
              {inspectedPlan.origin.kind === 'composition'
                ? t('version', { version: inspectedPlan.origin.compositionRevision })
                : inspectedPlan.id}
            </p>
            {notice && <InlineNotice tone="danger">{t(notice)}</InlineNotice>}
            <div className={css.list}>
              {data?.nodes
                .filter(value => value.planId === inspectedPlan.id)
                .map(value => (
                  <article key={value.nodeKey} className={css.row}>
                    <div className={css.rowInfo}>
                      <div className={css.rowTitleLine}>
                        <h3>{nodeTitle(inspectedPlan, value)}</h3>
                        <Tag tone={nodeStatusTone(value.status)}>{t(`node.${value.status}`)}</Tag>
                      </div>
                      {value.sourceProblem && (
                        <div className={css.scheduleNotice}>
                          <InlineNotice tone="danger">{t(`source.${value.sourceProblem.code}`)}</InlineNotice>
                        </div>
                      )}
                      {value.externalProblem && (
                        <div className={css.scheduleNotice}>
                          <InlineNotice tone="danger">{value.externalProblem}</InlineNotice>
                        </div>
                      )}
                      {value.externalReference && (
                        <div className={css.actions}>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              if (value.externalReference) void props.openEventResource(value.externalReference)
                            }}
                          >
                            {t('externalReference')}
                          </Button>
                        </div>
                      )}
                      {value.resource && (
                        <p className={css.technical}>
                          {value.resource.uri} · {value.resource.revision}
                        </p>
                      )}
                    </div>
                    {data.workspaces
                      .filter(row => row.planId === inspectedPlan.id && row.nodeKey === value.nodeKey)
                      .map(row => (
                        <Button
                          key={row.id}
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            openWorkspace(row)
                          }}
                        >
                          {t('review')}
                        </Button>
                      ))}
                  </article>
                ))}
            </div>
            <div className={css.footer}>
              {inspectedPlan.origin.kind !== 'schedule' && (
                <Button
                  variant="outline"
                  disabled={busy || inspectedPlan.sourceDetachedAt !== null}
                  onClick={() => {
                    void detach(inspectedPlan)
                  }}
                >
                  {t('detach')}
                </Button>
              )}
              <Button
                variant="outline"
                tone="danger"
                disabled={
                  inspectedPlan.status === 'rolled_back' ||
                  inspectedPlan.status === 'result_unknown' ||
                  data?.nodes.some(value => value.planId === inspectedPlan.id && value.status === 'running')
                }
                onClick={() => {
                  setDialog({ kind: 'rollback', plan: inspectedPlan })
                }}
              >
                {t('rollback')}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  )
}
