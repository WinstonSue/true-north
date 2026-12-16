/** Overview, route, purchase, and action tab sections for the Travel workbench page. */
import {
  Button,
  EmptyState,
  IconPlusOutlineRegular,
  InlineNotice,
  Tag,
  type TagTone,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type * as T from '@deepseek-ai/dsh-true-north-travel/types'
import { editorFor } from './commands.ts'
import type { TravelLocaleKey } from './locales.ts'
import type { TravelEditor } from './store.ts'
import css from './Travel.module.css'

/** Summary counts and linked expense amount computed from one trip detail. */
export interface TripTotals {
  purchaseSecured: number
  purchaseTotal: number
  actionDone: number
  actionTotal: number
  linkedAmount: number
}

/**
 * Compute secured purchases, completed actions, and linked expense total for one trip.
 * @param trip - Optional trip detail snapshot.
 * @returns aggregated progress metrics.
 */
export function tripTotals(trip: T.TravelTripDetail | undefined): TripTotals {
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

/**
 * Map a travel status string to its semantic primitive tag tone.
 * @param value - Status discriminant value.
 * @returns matching TagTone.
 */
export function travelTagTone(value: string): TagTone {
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
      return 'info'
    case 'pending':
    case 'conflict':
      return 'warning'
    case 'error':
      return 'danger'
    default:
      return 'neutral'
  }
}

interface CommonSectionProps extends PropsLocale<'trueNorthTravel'> {
  trip: T.TravelTripDetail
  status: (value: string) => string
  money: (amount: number) => string
  clock: (value: string | undefined) => string
  syncError: (reason: string) => string
  open: (value: TravelEditor) => void
  decision: (title: TravelLocaleKey, record: T.TravelRecord, command: T.TravelCommand) => void
  request: (record: T.TravelAction | T.TravelPurchase, kind: 'action' | 'purchase') => void
  navigate: (uri: string) => Promise<void>
  hasWorkflowSnapshot: boolean
}

/**
 * Render the trip overview metrics, next leg, upcoming actions, and sync issues.
 * @param props - Active trip, derived totals, and localized formatting helpers.
 * @returns overview card grid.
 */
export function TripOverviewSection({
  trip,
  t,
  status,
  money,
  clock,
  syncError,
}: Pick<CommonSectionProps, 'trip' | 't' | 'status' | 'money' | 'clock' | 'syncError'>) {
  const selectedTotals = tripTotals(trip)
  const nextLeg = trip.legs.find(value => value.status === 'planned') ?? trip.legs[0]
  const upcoming = trip.actions.filter(value => value.status === 'pending').slice(0, 5)
  const problems = [
    ...trip.actions.filter(value => value.syncState === 'error' || value.syncState === 'conflict'),
    ...trip.purchases.filter(value => value.accountingState === 'error' || value.accountingState === 'conflict'),
  ]
  return (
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
            {nextLeg.origin} → {nextLeg.destination} · <span className={css.departure}>{clock(nextLeg.departAt)}</span>{' '}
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
              <span className={css.due}>{clock(value.dueAt)}</span> · {value.title}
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
            <p key={value.id} data-problem={'syncState' in value ? value.syncState : value.accountingState}>
              {value.title}
              {value.lastSyncError ? ` · ${syncError(value.lastSyncError)}` : ''}
            </p>
          ))
        ) : (
          <p className={css.help}>{t('none')}</p>
        )}
      </article>
    </div>
  )
}

/**
 * Render the transport legs and itinerary activities sections for the Route tab.
 * @param props - Active trip and editor/decision callbacks.
 * @returns route sections.
 */
export function TripRouteSection({
  trip,
  t,
  status,
  clock,
  open,
  decision,
}: Pick<CommonSectionProps, 'trip' | 't' | 'status' | 'clock' | 'open' | 'decision'>) {
  return (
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
  )
}

/**
 * Render the purchases tab with procurement, payment, and accounting workflow actions.
 * @param props - Active trip, formatting helpers, and workflow/editor callbacks.
 * @returns purchases list section.
 */
export function TripPurchasesSection({
  trip,
  t,
  status,
  money,
  syncError,
  open,
  decision,
  request,
  navigate,
  hasWorkflowSnapshot,
}: Omit<CommonSectionProps, 'clock'>) {
  return (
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
                  disabled={row.paymentStatus !== 'paid' || !!row.externalUri || !hasWorkflowSnapshot}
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
  )
}

/**
 * Render the trip actions tab with completion, restoration, and workflow dispatch controls.
 * @param props - Active trip, formatting helpers, and workflow/editor callbacks.
 * @returns actions list section.
 */
export function TripActionsSection({
  trip,
  t,
  status,
  clock,
  syncError,
  open,
  decision,
  request,
  navigate,
  hasWorkflowSnapshot,
}: Omit<CommonSectionProps, 'money'>) {
  return (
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
                  disabled={!!row.externalUri || !hasWorkflowSnapshot}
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
  )
}
