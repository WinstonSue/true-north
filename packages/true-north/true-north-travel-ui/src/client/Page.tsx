/** Native travel planning and explicit, revision-bound business decisions. */
import { useEffect, useRef, useState } from 'react'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import {
  AccentSurface,
  Button,
  EmptyState,
  IconChevronLeftOutlineMedium,
  IconGlobeOutlineRegular,
  IconPlusOutlineRegular,
  IconSearchOutlineRegular,
  InlineNotice,
  Input,
  ListSkeleton,
  PanelHeader,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type * as T from '@deepseek-ai/dsh-true-north-travel/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { TravelActions } from './types.ts'
import type { TravelEditor, TravelStoreProps } from './store.ts'
import { decisionFor, editorFor } from './commands.ts'
import type { TravelLocaleKey } from './locales.ts'
import type {} from './resource.ts'
import { TravelEditorModal, TravelPasteModal } from './TravelModals.tsx'
import {
  TripActionsSection,
  TripOverviewSection,
  TripPurchasesSection,
  TripRouteSection,
  travelTagTone,
  tripTotals,
} from './TravelSections.tsx'
import css from './Travel.module.css'

type Props = PropsRuntime<'main'> & PropsRenderFactories & PropsLocale<'trueNorthTravel'> & InjectFace<TravelActions> & TravelStoreProps

function ownerEqual(left: W.WorkflowResourceOwner, right: W.WorkflowResourceOwner): boolean {
  return left.namespace === right.namespace
    && left.kind === right.kind
    && left.id === right.id
}

/**
 * Reuse the native globe glyph in the travel sidebar.
 * @param props - Sidebar-owned icon sizing.
 * @returns the existing globe glyph.
 */
export function TravelIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconGlobeOutlineRegular size={size} />
}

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
  return (
    <AccentSurface className={css.page} accent="teal" aria-label={t('title')}>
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
              <TripOverviewSection
                trip={trip}
                t={t}
                status={status}
                money={money}
                clock={clock}
                syncError={syncError}
              />
            ) : tab === 'route' ? (
              <TripRouteSection
                trip={trip}
                t={t}
                status={status}
                clock={clock}
                open={open}
                decision={decision}
              />
            ) : tab === 'purchases' ? (
              <TripPurchasesSection
                trip={trip}
                t={t}
                status={status}
                money={money}
                syncError={syncError}
                open={open}
                decision={decision}
                request={request}
                navigate={navigate}
                hasWorkflowSnapshot={Boolean(snapshot)}
              />
            ) : (
              <TripActionsSection
                trip={trip}
                t={t}
                status={status}
                clock={clock}
                syncError={syncError}
                open={open}
                decision={decision}
                request={request}
                navigate={navigate}
                hasWorkflowSnapshot={Boolean(snapshot)}
              />
            )}
          </div>
        </div>
      </div>
      {editor && (
        <TravelEditorModal
          editor={editor}
          busy={busy}
          pending={pending}
          notice={notice}
          choices={choices}
          t={t}
          onClose={actions.close}
          onFields={actions.fields}
          onWorkflow={actions.workflow}
          onReload={reload}
          onSave={save}
        />
      )}
      {pasteOpen && (
        <TravelPasteModal
          pasted={pasted}
          onChange={setPasted}
          onClose={() => {
            setPasteOpen(false)
          }}
          onSubmit={() => {
            props.paste(pasted.trim())
            setPasted('')
            setPasteOpen(false)
          }}
          t={t}
        />
      )}
    </AccentSurface>
  )
}
