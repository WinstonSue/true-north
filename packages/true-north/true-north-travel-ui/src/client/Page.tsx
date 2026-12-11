/** Native travel planning and explicit, revision-bound business decisions. */
import { useEffect, useRef, useState } from 'react'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import {
  Button,
  DesignSelect,
  EmptyState,
  IconChevronLeftOutlineMedium,
  IconGlobeOutlineRegular,
  IconPlusOutlineRegular,
  IconSearchOutlineRegular,
  InlineNotice,
  Input,
  ListSkeleton,
  Modal,
  PanelHeader,
  Tag,
  Textarea,
  type TagTone,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type * as T from '@deepseek-ai/dsh-true-north-travel/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { TravelActions } from './types.ts'
import type { TravelEditor, TravelStoreProps } from './store.ts'
import { decisionFor, editorFor } from './commands.ts'
import { EditorFields } from './Fields.tsx'
import type { TravelLocaleKey } from './locales.ts'
import type {} from './resource.ts'
import css from './Travel.module.css'
type Props = PropsRuntime<'main'> & PropsRenderFactories & PropsLocale<'trueNorthTravel'> & InjectFace<TravelActions> & TravelStoreProps
function ownerEqual(left: W.WorkflowResourceOwner, right: W.WorkflowResourceOwner): boolean {
  return left.namespace === right.namespace
        && left.kind === right.kind
        && left.id === right.id
}

function tripTotals(trip: T.TravelTripDetail | undefined) {
  const purchases = trip?.purchases ?? []
  const actions = trip?.actions ?? []
  return {
    purchaseSecured: purchases.filter(value => value.procurementStatus === 'secured').length,
    purchaseTotal: purchases.length,
    actionDone: actions.filter(value => value.status === 'done').length,
    actionTotal: actions.length,
    linkedAmount: purchases
      .filter(value => value.accountingState === 'linked')
      .reduce((total, value) => total + (value.amount ?? 0), 0),
  }
}

function travelTagTone(value: string): TagTone {
  switch (value) {
    case 'completed':
    case 'done':
    case 'secured':
    case 'paid':
    case 'linked':
    case 'synced':
      return 'success'
    case 'in_progress':
    case 'upcoming':
    case 'ordering':
    case 'syncing':
    case 'pending':
      return 'info'
    case 'conflict':
    case 'estimated':
    case 'skipped':
      return 'warning'
    case 'cancelled':
    case 'error':
    case 'refunded':
      return 'danger'
    default:
      return 'neutral'
  }
}
/**
 * Reuse the native globe glyph in the travel sidebar.
 * @param props - Sidebar-owned icon sizing.
 * @returns the existing globe glyph.
 */
export function TravelIcon({ size }: PropsRuntime<'sidebar.panellist'>) { return <IconGlobeOutlineRegular size={size}/> }
/**
 * Present native committed travel data and keep uncertain submissions frozen across remounts.
 * @param props - Framework resources, retained drafts and plain domain operations.
 * @returns trip planning, reviewed completion and explicit cross-domain request forms.
 */
export function TravelPage(props: Props) {
  const { t, actions } = props, language = props.useLanguage(value => value)

  const
    selected = props.useStore(state => state.selected),
    tab = props.useStore(state => state.tab),
    editor = props.useStore(state => state.editor),
    pending = props.useStore(state => state.pending),
    busy = props.useStore(state => state.submitting),
    notice = props.useStore(state => state.notice)

  const
    target = props.useStore(state => state.target),
    locationVersion = props.useStore(state => state.locationVersion),
    content = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState(''), [retry, setRetry] = useState(0)
  const [pasteOpen, setPasteOpen] = useState(false), [pasted, setPasted] = useState('')
  const [navigationNotice, setNavigationNotice] = useState<TravelLocaleKey | null>(null), navigationVersion = useRef(0)

  const
    resource = props.useResource<'true-north-travel'>(`dsh-resource://true-north-travel/snapshot?retry=${retry}`),
    workflow = props.useResource<'true-north-travel-workflow'>(`dsh-resource://true-north-travel-workflow/snapshot?retry=${retry}`)
  const data = resource.value, trip = data?.trips.find(value => value.id === selected), snapshot = workflow.value
  const selectedTotals = tripTotals(trip)
  const nextLeg = trip?.legs.find(value => value.status === 'planned') ?? trip?.legs[0]
  const upcoming = trip?.actions.filter(value => value.status === 'pending').slice(0, 5) ?? []
  const problems = [
    ...(trip?.actions.filter(value => value.syncState === 'error' || value.syncState === 'conflict') ?? []),
    ...(trip?.purchases.filter(value => value.accountingState === 'error' || value.accountingState === 'conflict') ?? []),
  ]
  const syncError = (reason: string): string => reason === 'travel.sync.stale' ? t('syncStale') : t('syncReason', { reason })
  useEffect(() => {
    if (!target || !content.current)
      return
    const row = [
      ...content.current.querySelectorAll<HTMLElement>('[data-travel-record]'),
    ].find(value => value.dataset.travelRecord === target)
    if (row) {
      row.focus({ preventScroll: true })
      row.scrollIntoView({ block: 'nearest' })
    }
  }, [target, locationVersion, tab, data])
  const choices = snapshot?.definitions.filter(value => value.status === 'published'
        && value.currentVersion !== null
        && value.graph.start.eventContributionId === `travel.${editor?.workflow?.event}`)
        ?? []
  const open = (value: TravelEditor): void => { actions.open(value) }
  const navigate = async (uri: string): Promise<void> => {
    const version = ++navigationVersion.current
    setNavigationNotice(null)
    try {
      const result = await props.navigate(uri)
      if (version !== navigationVersion.current)
        return
      switch (result.status) {
        case 'opened':
        case 'superseded': return
        case 'invalid':
          setNavigationNotice('invalidLink')
          return
        case 'unavailable':
          setNavigationNotice('unavailableLink')
          return
        case 'notFound':
          setNavigationNotice('missingLink')
          return
        default: return assertNever(result.status)
      }
    }
    catch (_error) {
      if (version === navigationVersion.current)
        setNavigationNotice('navigationFailed')
    }
  }
  const decision = (title: TravelLocaleKey, record: T.TravelRecord, command: T.TravelCommand): void => {
    if (trip)
      open(decisionFor(title, trip, record, command))
  }
  const request = (record: T.TravelAction | T.TravelPurchase, kind: 'action' | 'purchase'): void => {
    if (!trip || !snapshot)
      return
    const owner: W.WorkflowResourceOwner = { namespace: 'travel', kind, id: String(record.id) as W.WorkflowOwnerResourceId }
    const association = snapshot.associations.find(value => ownerEqual(value.owner, owner)) ?? null
    const event = kind === 'action' ? 'actionDispatchRequested' : 'purchasePostingRequested'
    const available = snapshot.definitions.filter(value => value.status === 'published'
            && value.currentVersion !== null
            && value.graph.start.eventContributionId === `travel.${event}`)
    const chosen = association && available.some(value => value.id === association.definitionId) ? association.definitionId : ''
    const intent: T.TravelCommand = kind === 'action'
      ? {
        kind: 'requestActionDispatch',
        id: record.id,
        expectedRevision: record.revision,
      }
      : {
        kind: 'requestPurchasePosting',
        id: record.id,
        expectedRevision: record.revision,
      }
    open({
      ...decisionFor(kind === 'action'
        ? 'dispatch'
        : 'post', trip, record, intent),
      kind: 'request',
      workflow: {
        event,
        owner,
        association,
        definitionId: chosen,
      },
    })
  }
  const save = (): void => { void props.submit() }
  const reload = (): void => {
    if (!editor || pending || busy || !data)
      return
    if (editor.kind === 'newTrip')
      return
    const fresh = data.trips.find(value => value.id === editor.trip?.id)
    if (!fresh) {
      actions.notice(editor.commandId, 'missing', true)
      return
    }
    if (editor.kind === 'trip') {
      open(editorFor('trip', fresh))
      return
    }
    if (editor.kind === 'leg' || editor.kind === 'activity' || editor.kind === 'purchase' || editor.kind === 'action') {
      const records = editor.kind === 'leg'
        ? fresh.legs
        : editor.kind === 'activity'
          ? fresh.activities
          : editor.kind === 'purchase'
            ? fresh.purchases
            : fresh.actions
      const record = records.find(value => value.id === editor.record?.id)
      if (editor.record && !record) {
        actions.notice(editor.commandId, 'missing', true)
        return
      }
      const next = editorFor(editor.kind, fresh, record)
      open(editor.record ? next : { ...next, fields: editor.fields })
      return
    }
    actions.close()
  }
  const status = (value: string): string => t(value as TravelLocaleKey)
  const money = (amount: number): string => new Intl.NumberFormat(language, { style: 'currency', currency: 'CNY' }).format(amount)
  const clock = (value: string | undefined): string => value?.replace('T', ' ') ?? ''
  const isDelete = Boolean(editor?.intent?.kind.startsWith('delete'))
  return (
    <section className={css.page} aria-label={t('title')}>
      <PanelHeader
        back={props.renderFactorySlot('trueNorth.plugins.back', { onBack: props.backToPlugins })}
        title={trip?.title ?? t('title')}
        subtitle={trip
          ? `${trip.origin} → ${trip.destination} · ${clock(trip.startAt)} — ${clock(trip.endAt)}`
          : undefined}
        actions={trip ? (
          <>
            <Button
              size="sm"
              variant="outline"
              className={css.headerAction}
              icon={<IconChevronLeftOutlineMedium size={14} />}
              onClick={() => {
                actions.select(null)
              }}
            >
              {t('back')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              className={css.headerAction}
              onClick={() => {
                open(editorFor('trip', trip))
              }}
            >
              {t('editTrip')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              tone="danger"
              className={css.headerAction}
              onClick={() => {
                decision('deleteTitle', trip, {
                  kind: 'deleteTrip',
                  id: trip.id,
                  expectedRevision: trip.revision,
                })
              }}
            >
              {t('remove')}
            </Button>
          </>
        ) : (
          <>
            <Button
              size="sm"
              variant="outline"
              className={css.headerAction}
              onClick={() => {
                setPasteOpen(true)
              }}
            >
              {t('pasteItinerary')}
            </Button>
            <Button
              size="sm"
              variant="primary"
              className={css.headerAction}
              icon={<IconPlusOutlineRegular size={13} />}
              onClick={() => {
                open(editorFor('newTrip', null))
              }}
            >
              {t('newTrip')}
            </Button>
          </>
        )}
      />
      <div className={css.pageScroll} ref={content}>
        <div className={css.pageContent}>
          {resource.failure && (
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
                    {t('reload')}
                  </Button>
                )}
              >
                {t('failed')}
              </InlineNotice>
            </div>
          )}
          {navigationNotice && (
            <div className={css.bannerNotice}>
              <InlineNotice tone="danger">{t(navigationNotice)}</InlineNotice>
            </div>
          )}
          {!trip && (
            <div className={css.searchBar}>
              <Input
                icon={<IconSearchOutlineRegular size={14} />}
                aria-label={t('search')}
                placeholder={t('search')}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value)
                }}
              />
            </div>
          )}
          {trip && (
            <nav className={css.viewTabs} aria-label={t('views')}>
              {(['overview', 'route', 'purchases', 'actions'] as const).map(value => (
                <button
                  key={value}
                  type="button"
                  className={css.viewTab}
                  aria-pressed={tab === value}
                  onClick={() => {
                    actions.tab(value)
                  }}
                >
                  {t(value)}
                </button>
              ))}
            </nav>
          )}
          <div className={css.content}>
            {!data && !resource.failure ? (
              <ListSkeleton label={t('title')} />
            ) : !trip ? (
              data?.trips.length === 0 ? (
                <EmptyState icon={<IconGlobeOutlineRegular size={22} />} title={t('noTrips')} />
              ) : (
                <div className={css.rows}>
                  {data?.trips
                    .filter(value =>
                      `${value.title} ${value.origin} ${value.destination}`.toLowerCase().includes(query.toLowerCase()),
                    )
                    .map((value) => {
                      const totals = tripTotals(value)
                      return (
                        <article key={value.id} className={css.row}>
                          <div className={css.details}>
                            <div className={css.rowTitleLine}>
                              <h2>{value.title}</h2>
                              <Tag tone={travelTagTone(value.status)}>{status(value.status)}</Tag>
                            </div>
                            <p>
                              {value.origin} → {value.destination}
                            </p>
                            <p className={css.numericText}>
                              {clock(value.startAt)} — {clock(value.endAt)}
                            </p>
                            <div className={css.meta}>
                              <span>{t('purchaseProgress', { done: totals.purchaseSecured, total: totals.purchaseTotal })}</span>
                              <span>{t('actionProgress', { done: totals.actionDone, total: totals.actionTotal })}</span>
                              <span>{t('listedLinkedAmount', { amount: money(totals.linkedAmount) })}</span>
                            </div>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              actions.select(value.id)
                            }}
                          >
                            {t('overview')}
                          </Button>
                        </article>
                      )
                    })}
                </div>
              )
            ) : tab === 'overview' ? (
              <div className={css.overview}>
                <article className={css.card} data-travel-record={trip.id} tabIndex={-1}>
                  <h2>{t('trip')}</h2>
                  <p>
                    <Tag tone={travelTagTone(trip.status)}>{status(trip.status)}</Tag>
                  </p>
                  {trip.notes && <p>{trip.notes}</p>}
                  <p className={css.help}>{t('localTime')}</p>
                </article>
                <article className={css.card}>
                  <h2>{t('purchases')}</h2>
                  <p className={css.cardFigure}>
                    {selectedTotals.purchaseSecured} / {selectedTotals.purchaseTotal}
                  </p>
                  <p className={css.help}>
                    {t('linkedAmount')}:{' '}
                    {money(selectedTotals.linkedAmount)}
                  </p>
                </article>
                <article className={css.card}>
                  <h2>{t('actions')}</h2>
                  <p className={css.cardFigure}>
                    {selectedTotals.actionDone} / {selectedTotals.actionTotal}
                  </p>
                </article>
                <article className={css.card}>
                  <h2>{t('nextLeg')}</h2>
                  {nextLeg ? (
                    <p>
                      {nextLeg.origin} → {nextLeg.destination} · {clock(nextLeg.departAt)}{' '}
                      <Tag tone={travelTagTone(nextLeg.status)}>{status(nextLeg.status)}</Tag>
                    </p>
                  ) : (
                    <p className={css.help}>{t('none')}</p>
                  )}
                </article>
                <article className={css.card}>
                  <h2>{t('upcomingActions')}</h2>
                  {upcoming.length ? (
                    upcoming.map(value => (
                      <p key={value.id}>
                        {clock(value.dueAt)} · {value.title}
                      </p>
                    ))
                  ) : (
                    <p className={css.help}>{t('none')}</p>
                  )}
                </article>
                <article className={css.card}>
                  <h2>{t('syncProblems')}</h2>
                  {problems.length ? (
                    problems.map(value => (
                      <p key={value.id}>
                        {value.title}
                        {value.lastSyncError ? ` · ${syncError(value.lastSyncError)}` : ''}
                      </p>
                    ))
                  ) : (
                    <p className={css.help}>{t('none')}</p>
                  )}
                </article>
              </div>
            ) : tab === 'route' ? (
              <>
                <section className={css.section}>
                  <header className={css.sectionHeader}>
                    <h2 className={css.sectionTitle}>{t('sectionLegs')}</h2>
                    <Button
                      size="sm"
                      variant="outline"
                      icon={<IconPlusOutlineRegular size={13} />}
                      onClick={() => {
                        open(editorFor('leg', trip))
                      }}
                    >
                      {t('addLeg')}
                    </Button>
                  </header>
                  <div className={css.rows}>
                    {trip.legs.map(row => (
                      <article key={row.id} className={css.row} data-travel-record={row.id} tabIndex={-1}>
                        <div className={css.details}>
                          <div className={css.rowTitleLine}>
                            <h2>
                              {row.origin} → {row.destination}
                            </h2>
                            <Tag tone="neutral">{status(row.mode)}</Tag>
                            <Tag tone={travelTagTone(row.status)}>{status(row.status)}</Tag>
                          </div>
                          <p className={css.numericText}>
                            {clock(row.departAt)} — {clock(row.arriveAt)}
                          </p>
                        </div>
                        <div className={css.actions}>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              open(editorFor('leg', trip, row))
                            }}
                          >
                            {t('edit')}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              decision('moveUp', row, {
                                kind: 'moveLeg',
                                id: row.id,
                                expectedRevision: row.revision,
                                direction: 'up',
                              })
                            }}
                          >
                            {t('moveUp')}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              decision('moveDown', row, {
                                kind: 'moveLeg',
                                id: row.id,
                                expectedRevision: row.revision,
                                direction: 'down',
                              })
                            }}
                          >
                            {t('moveDown')}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            tone="danger"
                            onClick={() => {
                              decision('deleteTitle', row, {
                                kind: 'deleteLeg',
                                id: row.id,
                                expectedRevision: row.revision,
                              })
                            }}
                          >
                            {t('remove')}
                          </Button>
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
                <section className={css.section}>
                  <header className={css.sectionHeader}>
                    <h2 className={css.sectionTitle}>{t('sectionActivities')}</h2>
                    <Button
                      size="sm"
                      variant="outline"
                      icon={<IconPlusOutlineRegular size={13} />}
                      onClick={() => {
                        open(editorFor('activity', trip))
                      }}
                    >
                      {t('addActivity')}
                    </Button>
                  </header>
                  <div className={css.rows}>
                    {trip.activities.map(row => (
                      <article key={row.id} className={css.row} data-travel-record={row.id} tabIndex={-1}>
                        <div className={css.details}>
                          <div className={css.rowTitleLine}>
                            <h2>{row.title}</h2>
                            <Tag tone="neutral">{status(row.kind)}</Tag>
                            <Tag tone={travelTagTone(row.status)}>{status(row.status)}</Tag>
                          </div>
                          <p className={css.numericText}>
                            {clock(row.startAt)} — {clock(row.endAt)}
                          </p>
                          {row.location && <p>{row.location}</p>}
                          {row.description && <p>{row.description}</p>}
                        </div>
                        <div className={css.actions}>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              open(editorFor('activity', trip, row))
                            }}
                          >
                            {t('edit')}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              decision('moveUp', row, {
                                kind: 'moveActivity',
                                id: row.id,
                                expectedRevision: row.revision,
                                direction: 'up',
                              })
                            }}
                          >
                            {t('moveUp')}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              decision('moveDown', row, {
                                kind: 'moveActivity',
                                id: row.id,
                                expectedRevision: row.revision,
                                direction: 'down',
                              })
                            }}
                          >
                            {t('moveDown')}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            tone="danger"
                            onClick={() => {
                              decision('deleteTitle', row, {
                                kind: 'deleteActivity',
                                id: row.id,
                                expectedRevision: row.revision,
                              })
                            }}
                          >
                            {t('remove')}
                          </Button>
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
              </>
            ) : tab === 'purchases' ? (
              <section>
                <header className={css.sectionHeader}>
                  <h2 className={css.sectionTitle}>{t('sectionPurchases')}</h2>
                  <Button
                    size="sm"
                    variant="outline"
                    icon={<IconPlusOutlineRegular size={13} />}
                    onClick={() => {
                      open(editorFor('purchase', trip))
                    }}
                  >
                    {t('addPurchase')}
                  </Button>
                </header>
                {trip.purchases.length === 0 ? (
                  <EmptyState title={t('noRecords')} />
                ) : (
                  <div className={css.rows}>
                    {trip.purchases.map(row => (
                      <article key={row.id} className={css.row} data-travel-record={row.id} tabIndex={-1}>
                        <div className={css.details}>
                          <h2>{row.title}</h2>
                          {(row.provider || row.confirmationNo) && (
                            <p>
                              {row.provider} · {row.confirmationNo}
                            </p>
                          )}
                          {row.amount !== undefined && <p className={css.numericText}>{money(row.amount)}</p>}
                          {row.notes && <p>{row.notes}</p>}
                          <div className={css.meta}>
                            <Tag tone={travelTagTone(row.procurementStatus)}>{status(row.procurementStatus)}</Tag>
                            <Tag tone={travelTagTone(row.paymentStatus)}>{status(row.paymentStatus)}</Tag>
                            <Tag tone={travelTagTone(row.accountingState)}>{status(row.accountingState)}</Tag>
                          </div>
                          {row.externalUri && (
                            <p className={css.externalRow}>
                              <span>
                                {row.externalUri} · {row.externalRevision}
                              </span>{' '}
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  if (row.externalUri) void navigate(row.externalUri)
                                }}
                              >
                                {t('openExternal')}
                              </Button>
                            </p>
                          )}
                          {row.lastSyncError && (
                            <div className={css.rowNotice}>
                              <InlineNotice tone="warning" role="status">
                                {syncError(row.lastSyncError)}
                              </InlineNotice>
                            </div>
                          )}
                        </div>
                        <div className={css.actions}>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              open(editorFor('purchase', trip, row))
                            }}
                          >
                            {t('edit')}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              decision('templates', row, {
                                kind: 'applyPurchaseTemplates',
                                id: row.id,
                                expectedRevision: row.revision,
                              })
                            }}
                          >
                            {t('templates')}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={row.paymentStatus !== 'paid' || !!row.externalUri || !snapshot}
                            onClick={() => {
                              request(row, 'purchase')
                            }}
                          >
                            {t('post')}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            tone="danger"
                            onClick={() => {
                              decision('deleteTitle', row, {
                                kind: 'deletePurchase',
                                id: row.id,
                                expectedRevision: row.revision,
                              })
                            }}
                          >
                            {t('remove')}
                          </Button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            ) : (
              <section>
                <header className={css.sectionHeader}>
                  <h2 className={css.sectionTitle}>{t('sectionActions')}</h2>
                  <Button
                    size="sm"
                    variant="outline"
                    icon={<IconPlusOutlineRegular size={13} />}
                    onClick={() => {
                      open(editorFor('action', trip))
                    }}
                  >
                    {t('addAction')}
                  </Button>
                </header>
                {trip.actions.length === 0 ? (
                  <EmptyState title={t('noRecords')} />
                ) : (
                  <div className={css.rows}>
                    {trip.actions.map(row => (
                      <article key={row.id} className={css.row} data-travel-record={row.id} tabIndex={-1}>
                        <div className={css.details}>
                          <h2>{row.title}</h2>
                          {row.dueAt && <p className={css.numericText}>{clock(row.dueAt)}</p>}
                          {row.description && <p>{row.description}</p>}
                          <p>{status(row.completionEffect)}</p>
                          <div className={css.meta}>
                            <Tag tone={travelTagTone(row.status)}>{status(row.status)}</Tag>
                            <Tag tone={travelTagTone(row.syncState)}>{status(row.syncState)}</Tag>
                          </div>
                          {row.externalUri && (
                            <p className={css.externalRow}>
                              <span>
                                {row.externalUri} · {row.externalRevision}
                              </span>{' '}
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  if (row.externalUri) void navigate(row.externalUri)
                                }}
                              >
                                {t('openExternal')}
                              </Button>
                            </p>
                          )}
                          {row.lastSyncError && (
                            <div className={css.rowNotice}>
                              <InlineNotice tone="warning" role="status">
                                {syncError(row.lastSyncError)}
                              </InlineNotice>
                            </div>
                          )}
                        </div>
                        <div className={css.actions}>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              open(editorFor('action', trip, row))
                            }}
                          >
                            {t('edit')}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={row.status !== 'pending' || !!row.externalUri}
                            onClick={() => {
                              decision('complete', row, {
                                kind: 'completeAction',
                                id: row.id,
                                expectedRevision: row.revision,
                              })
                            }}
                          >
                            {t('complete')}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!row.effectSnapshot || row.status !== 'done'}
                            onClick={() => {
                              decision('restore', row, {
                                kind: 'restoreAction',
                                id: row.id,
                                expectedRevision: row.revision,
                              })
                            }}
                          >
                            {t('restore')}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!!row.externalUri || !snapshot}
                            onClick={() => {
                              request(row, 'action')
                            }}
                          >
                            {t('dispatch')}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            tone="danger"
                            onClick={() => {
                              decision('deleteTitle', row, {
                                kind: 'deleteAction',
                                id: row.id,
                                expectedRevision: row.revision,
                              })
                            }}
                          >
                            {t('remove')}
                          </Button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>
        </div>
      </div>
      {editor && (
        <Modal
          open
          {...(isDelete ? { tone: 'warning' as const } : {})}
          title={t(editor.title)}
          closeLabel={t('close')}
          onClose={() => {
            if (!busy) actions.close()
          }}
          className={css.dialog ?? ''}
          contentClassName={css.dialogContent ?? ''}
        >
          <form
            className={css.form}
            onSubmit={(event) => {
              event.preventDefault()
              save()
            }}
          >
            <fieldset disabled={busy || pending !== null}>
              {editor.kind !== 'decision' && editor.kind !== 'request' && (
                <EditorFields editor={editor} t={t} disabled={busy || pending !== null} change={actions.fields} />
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
                      onChange={(next) => {
                        actions.workflow(next)
                      }}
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
                <Button size="sm" variant="outline" disabled={busy} onClick={reload}>
                  {t('reload')}
                </Button>
              </div>
            )}
            <div className={css.footer}>
              <Button
                variant="outline"
                disabled={busy || pending !== null}
                onClick={() => {
                  actions.close()
                }}
              >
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
      )}
      {pasteOpen && (
        <Modal
          open
          title={t('pasteItinerary')}
          closeLabel={t('close')}
          onClose={() => {
            setPasteOpen(false)
          }}
        >
          <div className={css.form}>
            <p className={css.bodyText}>{t('pasteHelp')}</p>
            <label>
              {t('pasteText')}
              <Textarea
                rows={8}
                value={pasted}
                onChange={(event) => {
                  setPasted(event.target.value)
                }}
              />
            </label>
            <div className={css.footer}>
              <Button
                variant="outline"
                onClick={() => {
                  setPasteOpen(false)
                }}
              >
                {t('cancel')}
              </Button>
              <Button
                variant="primary"
                disabled={!pasted.trim()}
                onClick={() => {
                  props.paste(pasted.trim())
                  setPasted('')
                  setPasteOpen(false)
                }}
              >
                {t('sendToAssistant')}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  )
}
