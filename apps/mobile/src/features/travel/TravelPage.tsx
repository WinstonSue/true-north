/** Mobile Travel page: trips overview, create trip sheet, and trip detail (legs, activities, purchases, checklist). */
import { useRef, useState } from 'react'
import { en, zh, editorFor, commandFor, text, type TravelEditor } from '@deepseek-ai/dsh-true-north-client-core/travel'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { TravelCommand, TravelCommandId, TravelId } from '@deepseek-ai/dsh-true-north-travel/types'
import {
  useMobileApp,
  useDomainTranslator,
  useMobileResource,
  useMobileRuntime,
} from '../../runtime/app-controller.tsx'
import { useMobileNavigation } from '../../router/navigation.tsx'
import { Badge, BottomSheet, Button, EmptyState, ErrorBanner, SkeletonList, TopBar } from '../../ui/Components.tsx'
import { IconCheck, IconPlus, IconTravel } from '../../ui/Icons.tsx'

function newTravelCommandId(): TravelCommandId {
  return brandString<TravelCommandId>(`mob-trv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`)
}

export function TravelPage({ focusId }: { readonly focusId?: string | undefined }) {
  const { t, pushToast } = useMobileApp()
  const tt = useDomainTranslator(en, zh)
  const [draft, setDraft] = useState<TravelEditor | null>(null)
  const [remove, setRemove] = useState(false)
  const runtime = useMobileRuntime()
  const { pop } = useMobileNavigation()

  const snap = useMobileResource('true-north-travel', 'dsh-resource://true-north-travel/snapshot')
  const data = snap.value

  const [selectedTripId, setSelectedTripId] = useState<TravelId | null>(focusId ? brandString<TravelId>(focusId) : null)
  const attempts = useRef(new Map<string, ReturnType<typeof newTravelCommandId>>())
  const [busy, setBusy] = useState(false)

  // Add checklist action sheet
  const [showAddAction, setShowAddAction] = useState(false)
  const [actionTitle, setActionTitle] = useState('')

  // New trip sheet
  const [showNewTrip, setShowNewTrip] = useState(false)
  const [tripTitle, setTripTitle] = useState('')
  const [tripOrigin, setTripOrigin] = useState('')
  const [tripDest, setTripDest] = useState('')
  const [tripStart, setTripStart] = useState('')
  const [tripEnd, setTripEnd] = useState('')

  const execute = async (command: TravelCommand): Promise<boolean> => {
    if (!runtime) return false
    setBusy(true)
    try {
      const key = JSON.stringify(command)
      const request = attempts.current.get(key) ?? newTravelCommandId()
      attempts.current.set(key, request)
      const res = await runtime.ctx.remote.trueNorthTravel.execute(command, request)
      if (!res.ok) throw new Error(res.error.message)
      attempts.current.delete(key)
      if (res.value.status === 'rejected') throw new Error(res.value.reason)
      if (res.value.status === 'notFound') throw new Error(t('noData'))
      if (res.value.status === 'conflict') throw new Error(t('recordConflict'))
      return true
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
      return false
    } finally {
      setBusy(false)
    }
  }

  const activeTrip = selectedTripId && data ? (data.trips.find(trip => trip.id === selectedTripId) ?? null) : null

  const handleCreateTrip = async (): Promise<void> => {
    if (!tripTitle.trim() || !tripOrigin.trim() || !tripDest.trim() || !tripStart || !tripEnd) return
    const ok = await execute({
      kind: 'createTrip',
      input: {
        title: tripTitle.trim(),
        legs: [
          {
            origin: tripOrigin.trim(),
            destination: tripDest.trim(),
            mode: 'flight',
            departAt: `${tripStart}T09:00`,
            arriveAt: `${tripEnd}T18:00`,
          },
        ],
      },
    })
    if (ok) {
      setShowNewTrip(false)
      setTripTitle('')
      setTripOrigin('')
      setTripDest('')
      pushToast(t('settingsSavedToast'), 'success')
    }
  }

  const handleAddAction = async (): Promise<void> => {
    if (!activeTrip || !actionTitle.trim()) return
    const ok = await execute({
      kind: 'createAction',
      tripId: activeTrip.id,
      expectedTripRevision: activeTrip.revision,
      input: {
        title: actionTitle.trim(),
        scheduleMode: 'absolute',
        absoluteDueAt: activeTrip.startAt,
      },
    })
    if (ok) {
      setShowAddAction(false)
      setActionTitle('')
      pushToast(t('settingsSavedToast'), 'success')
    }
  }

  if (activeTrip) {
    const fields =
      draft?.kind === 'leg'
        ? (['origin', 'destination', 'departAt', 'arriveAt'] as const)
        : draft?.kind === 'activity'
          ? (['title', 'location', 'startAt', 'endAt'] as const)
          : (['title', 'provider', 'confirmationNo', 'amount', 'occurredAt'] as const)
    function close() {
      setDraft(null)
      setRemove(false)
    }
    async function submit() {
      if (!draft) return
      const row = draft.record
      const command: TravelCommand =
        remove && row
          ? {
            kind:
                draft.kind === 'leg' ? 'deleteLeg' : draft.kind === 'activity' ? 'deleteActivity' : 'deletePurchase',
            id: row.id,
            expectedRevision: row.revision,
          }
          : commandFor(draft)
      if (await execute(command)) close()
    }
    return (
      <div className="tnm-shell tnm-page" data-dsw-accent="teal">
        <TopBar
          title={activeTrip.title}
          subtitle={`${activeTrip.origin} → ${activeTrip.destination}`}
          onBack={() => {
            setSelectedTripId(null)
          }}
          right={
            <button
              type="button"
              className="tnm-icon-btn"
              aria-label={t('travelAddAction')}
              onClick={() => {
                setShowAddAction(true)
              }}
            >
              <IconPlus size={22} />
            </button>
          }
        />

        <div className="tnm-scroll">
          <div className="tnm-stack-lg">
            <div className="tnm-row-wrap">
              {(['leg', 'activity', 'purchase'] as const).map(kind => (
                <Button size="sm" key={kind} onClick={() => setDraft(editorFor(kind, activeTrip))}>
                  + {tt(kind)}
                </Button>
              ))}
            </div>
            <BottomSheet open={!!draft} title={draft ? tt(draft.title) : ''} onClose={close}>
              {draft && (
                <div className="tnm-stack">
                  {fields.map(key => (
                    <label key={key}>
                      {tt(key === 'title' ? 'titleField' : key)}
                      <input
                        className="tnm-input"
                        type={key.endsWith('At') ? 'datetime-local' : key === 'amount' ? 'number' : 'text'}
                        value={text(draft.fields, key)}
                        disabled={remove}
                        onChange={e => setDraft({ ...draft, fields: { ...draft.fields, [key]: e.target.value } })}
                      />
                    </label>
                  ))}
                  {draft.kind !== 'leg' && (
                    <label>
                      {tt('leg')}
                      <select
                        disabled={remove}
                        className="tnm-input"
                        value={text(draft.fields, 'legId')}
                        onChange={e => setDraft({ ...draft, fields: { ...draft.fields, legId: e.target.value } })}
                      >
                        <option value="">—</option>
                        {activeTrip.legs.map(leg => (
                          <option key={leg.id} value={leg.id}>
                            {leg.origin} → {leg.destination}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {draft.record && (
                    <Button variant="secondary" onClick={() => setRemove(!remove)}>
                      {remove ? t('cancel') : t('delete')}
                    </Button>
                  )}
                  {remove && draft.record && (
                    <div className="tnm-meta">
                      {t('travelActivities')} ·{' '}
                      {activeTrip.activities.filter(a => a.legId === draft.record?.id).length} ·{' '}
                      {t('travelPurchases')} ·{' '}
                      {
                        activeTrip.purchases.filter(
                          p => p.legId === draft.record?.id || p.activityId === draft.record?.id,
                        ).length
                      }{' '}
                      · {t('travelActions')} ·{' '}
                      {activeTrip.actions.filter(a => a.anchorId === draft.record?.id).length}
                    </div>
                  )}
                  <Button
                    disabled={busy}
                    variant={remove ? 'danger' : 'primary'}
                    onClick={() => {
                      void submit()
                    }}
                  >
                    {remove ? t('confirmDelete') : t('save')}
                  </Button>
                </div>
              )}
            </BottomSheet>
            {/* Legs */}
            <section className="tnm-stack">
              <div className="tnm-section-header">
                <h2 className="tnm-section-title">{t('travelLegs')}</h2>
                <span className="tnm-meta">{String(activeTrip.legs.length)}</span>
              </div>
              {activeTrip.legs.map(leg => (
                <div key={leg.id} className="tnm-card tnm-stack">
                  <Button size="sm" variant="ghost" onClick={() => setDraft(editorFor('leg', activeTrip, leg))}>
                    {t('edit')}
                  </Button>
                  <div className="tnm-row-between">
                    <span className="tnm-title-md">
                      {leg.origin} → {leg.destination}
                    </span>
                    <Badge tone="info">{leg.mode}</Badge>
                  </div>
                  <div className="tnm-meta">
                    {leg.departAt} — {leg.arriveAt}
                  </div>
                </div>
              ))}
            </section>

            {/* Activities */}
            {activeTrip.activities.length > 0 ? (
              <section className="tnm-stack">
                <div className="tnm-section-header">
                  <h2 className="tnm-section-title">{t('travelActivities')}</h2>
                </div>
                {activeTrip.activities.map(act => (
                  <div key={act.id} className="tnm-card tnm-row-between">
                    <Button size="sm" variant="ghost" onClick={() => setDraft(editorFor('activity', activeTrip, act))}>
                      {t('edit')}
                    </Button>
                    <div>
                      <div className="tnm-title-md">{act.title}</div>
                      {act.location ? <div className="tnm-meta">{act.location}</div> : null}
                    </div>
                    <Badge>{act.kind}</Badge>
                  </div>
                ))}
              </section>
            ) : null}

            {/* Purchases */}
            {activeTrip.purchases.length > 0 ? (
              <section className="tnm-stack">
                <div className="tnm-section-header">
                  <h2 className="tnm-section-title">{t('travelPurchases')}</h2>
                </div>
                {activeTrip.purchases.map(p => (
                  <div key={p.id} className="tnm-card tnm-row-between">
                    <Button size="sm" variant="ghost" onClick={() => setDraft(editorFor('purchase', activeTrip, p))}>
                      {t('edit')}
                    </Button>
                    <div>
                      <div className="tnm-title-md">{p.title}</div>
                      <div className="tnm-meta">
                        {p.procurementStatus} · {p.paymentStatus}
                      </div>
                    </div>
                    {p.amount !== undefined ? (
                      <span className="tnm-title-md tnm-tabular">
                        {p.currency} {p.amount}
                      </span>
                    ) : null}
                  </div>
                ))}
              </section>
            ) : null}

            {/* Preparation Actions */}
            <section className="tnm-stack">
              <div className="tnm-section-header">
                <h2 className="tnm-section-title">{t('travelActions')}</h2>
                <span className="tnm-meta">{String(activeTrip.actions.length)}</span>
              </div>
              {activeTrip.actions.length === 0 ? (
                <EmptyState title={t('travelEmptyDetail')} />
              ) : (
                activeTrip.actions.map(action => (
                  <div key={action.id} className="tnm-card tnm-row-between">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        className="tnm-title-md"
                        style={{ textDecoration: action.status === 'done' ? 'line-through' : undefined }}
                      >
                        {action.title}
                      </div>
                      {action.dueAt ? <div className="tnm-meta">{action.dueAt}</div> : null}
                    </div>
                    <Button
                      size="sm"
                      variant={action.status === 'done' ? 'secondary' : 'primary'}
                      disabled={busy}
                      onClick={() => {
                        void execute({
                          kind: action.status === 'done' ? 'restoreAction' : 'completeAction',
                          id: action.id,
                          expectedRevision: action.revision,
                        })
                      }}
                    >
                      <IconCheck size={16} />
                    </Button>
                  </div>
                ))
              )}
            </section>
          </div>
        </div>

        <BottomSheet
          open={showAddAction}
          title={t('travelAddAction')}
          onClose={() => {
            setShowAddAction(false)
          }}
          footer={
            <Button
              block
              variant="primary"
              disabled={busy || !actionTitle.trim()}
              onClick={() => {
                void handleAddAction()
              }}
            >
              {t('create')}
            </Button>
          }
        >
          <input
            type="text"
            className="tnm-input"
            value={actionTitle}
            onChange={(e) => {
              setActionTitle(e.target.value)
            }}
          />
        </BottomSheet>
      </div>
    )
  }

  return (
    <div className="tnm-shell tnm-page" data-dsw-accent="teal">
      <TopBar
        title={t('hubTravel')}
        onBack={pop}
        right={
          <button
            type="button"
            className="tnm-icon-btn"
            aria-label={t('travelNewTrip')}
            onClick={() => {
              setShowNewTrip(true)
            }}
          >
            <IconPlus size={20} />
          </button>
        }
      />

      <div className="tnm-scroll">
        <div className="tnm-stack">
          {snap.status === 'failed' && snap.failure ? <ErrorBanner message={snap.failure.message} /> : null}
          {snap.status === 'loading' && !data ? (
            <SkeletonList count={3} />
          ) : !data || data.trips.length === 0 ? (
            <EmptyState icon={<IconTravel size={22} />} title={t('noData')} />
          ) : (
            data.trips.map(trip => (
              <button
                key={trip.id}
                type="button"
                className="tnm-card tnm-card-interactive tnm-stack"
                onClick={() => {
                  setSelectedTripId(trip.id)
                }}
              >
                <div className="tnm-row-between">
                  <span className="tnm-title-md">{trip.title}</span>
                  <Badge tone="accent">{trip.status}</Badge>
                </div>
                <div className="tnm-subtitle">
                  {trip.origin} → {trip.destination}
                </div>
                <div className="tnm-meta">
                  {trip.startAt.slice(0, 10)} — {trip.endAt.slice(0, 10)}
                </div>
              </button>
            ))
          )}
        </div>
      </div>

      <BottomSheet
        open={showNewTrip}
        title={t('travelNewTrip')}
        onClose={() => {
          setShowNewTrip(false)
        }}
        footer={
          <Button
            block
            variant="primary"
            disabled={busy || !tripTitle.trim() || !tripOrigin.trim() || !tripDest.trim() || !tripStart || !tripEnd}
            onClick={() => {
              void handleCreateTrip()
            }}
          >
            {t('create')}
          </Button>
        }
      >
        <div className="tnm-stack">
          <div className="tnm-field">
            <label className="tnm-label">{t('hubTravel')}</label>
            <input
              type="text"
              className="tnm-input"
              value={tripTitle}
              onChange={(e) => {
                setTripTitle(e.target.value)
              }}
            />
          </div>
          <div className="tnm-field">
            <label className="tnm-label">{t('travelDestination')} (From → To)</label>
            <div className="tnm-row">
              <input
                type="text"
                className="tnm-input"
                value={tripOrigin}
                onChange={(e) => {
                  setTripOrigin(e.target.value)
                }}
              />
              <input
                type="text"
                className="tnm-input"
                value={tripDest}
                onChange={(e) => {
                  setTripDest(e.target.value)
                }}
              />
            </div>
          </div>
          <div className="tnm-field">
            <label className="tnm-label">{t('travelDates')}</label>
            <div className="tnm-row">
              <input
                type="date"
                className="tnm-input"
                value={tripStart}
                onChange={(e) => {
                  setTripStart(e.target.value)
                }}
              />
              <input
                type="date"
                className="tnm-input"
                value={tripEnd}
                onChange={(e) => {
                  setTripEnd(e.target.value)
                }}
              />
            </div>
          </div>
        </div>
      </BottomSheet>
    </div>
  )
}
