/** Event filters operate on committed workflow records; source links use native entity navigation. */
import { useState } from 'react'
import {
  Button,
  DesignDatePicker,
  DesignSelect,
  EmptyState,
  IconSearchOutlineRegular,
  InlineNotice,
  Input,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { TrueNorthNavigationResult } from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import type { WorkflowActions, WorkflowText } from './types.ts'
import type { WorkflowLocaleKey } from './locales.ts'
import css from './Workflow.module.css'
import filters from './EventTimeline.module.css'

type Props = {
  events: W.WorkflowDomainEvent[]
  catalog: W.WorkflowCatalogSnapshot
  t: WorkflowText
  label: WorkflowActions['label']
  language: string
  openResource: (uri: string) => Promise<TrueNorthNavigationResult>
}
function localDate(value: Date): string {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
}
function namespace(type: string): string {
  return type.split('.')[0] ?? type
}
const domainKeys: Readonly<Record<string, WorkflowLocaleKey>> = {
  growth: 'eventDomainGrowth',
  expense: 'eventDomainExpense',
  inventory: 'eventDomainInventory',
  library: 'eventDomainLibrary',
  travel: 'eventDomainTravel',
}

/**
 * Browse current committed events by keyword, domain and a clearable local calendar day.
 * @param props - Native event records, current catalog labels and the entity navigation action.
 * @returns filtered event cards with explicit source-opening failures; no workflow command executes here.
 */
export function EventTimeline(props: Props) {
  const { events, catalog, t, label } = props
  const [keyword, setKeyword] = useState(''),
    [domain, setDomain] = useState('')
  const [day, setDay] = useState(() => localDate(new Date()))
  const [opening, setOpening] = useState<W.WorkflowEventId | null>(null)
  const [problem, setProblem] = useState<{ id: W.WorkflowEventId; key: WorkflowLocaleKey } | null>(null)
  const domains = [
    ...new Set([...Object.keys(catalog.events), ...events.map(event => event.type)].map(namespace)),
  ].sort()
  const query = keyword.trim().toLocaleLowerCase()
  const visible = events
    .filter(
      event =>
        (!domain || namespace(event.type) === domain) &&
        (!day || localDate(new Date(event.occurredAt)) === day) &&
        (!query ||
          `${event.type}\n${label(catalog.events[event.type]?.nameKey, event.type)}\n${JSON.stringify(event.payload)}`
            .toLocaleLowerCase()
            .includes(query)),
    )
    .sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime())
  const open = async (event: W.WorkflowDomainEvent): Promise<void> => {
    if (!event.source || opening) return
    setOpening(event.id)
    setProblem(null)
    try {
      const result = await props.openResource(event.source.uri)
      if (result.status !== 'opened' && result.status !== 'superseded')
        setProblem({
          id: event.id,
          key: result.status === 'notFound' ? 'eventSourceMissing' : 'eventSourceUnavailable',
        })
    } catch (_error) {
      setProblem({ id: event.id, key: 'eventSourceFailed' })
    } finally {
      setOpening(null)
    }
  }
  return (
    <>
      <div className={filters.filters} aria-label={t('eventFilters')}>
        <label>
          {t('searchEvents')}
          <Input
            icon={<IconSearchOutlineRegular size={14} />}
            value={keyword}
            onChange={(event) => {
              setKeyword(event.target.value)
            }}
          />
        </label>
        <label>
          {t('eventDay')}
          <DesignDatePicker
            aria-label={t('eventDay')}
            value={day}
            onChange={setDay}
          />
        </label>
        <Button
          size="sm"
          variant="outline"
          className={filters.filterAction}
          disabled={!day}
          onClick={() => {
            setDay('')
          }}
        >
          {t('allEventDates')}
        </Button>
        <label>
          {t('eventDomain')}
          <DesignSelect
            aria-label={t('eventDomain')}
            value={domain}
            options={[
              { value: '', label: t('allEventDomains') },
              ...domains.map(value => ({
                value,
                label: domainKeys[value] ? t(domainKeys[value]) : value,
              })),
            ]}
            onChange={setDomain}
          />
        </label>
      </div>
      {!visible.length ? (
        <EmptyState title={t(events.length ? 'noMatchingEvents' : 'noEvents')} />
      ) : (
        <div className={css.list}>
          {visible.map(event => (
            <article key={event.id} className={css.row}>
              <div className={css.rowInfo}>
                <h2>{label(catalog.events[event.type]?.nameKey, event.type)}</h2>
                <div className={css.meta}>
                  <time dateTime={event.occurredAt}>{new Date(event.occurredAt).toLocaleString(props.language)}</time>
                </div>
                {event.source && (
                  <Button
                    size="sm"
                    variant="outline"
                    className={filters.sourceButton}
                    disabled={opening !== null}
                    onClick={() => {
                      void open(event)
                    }}
                  >
                    {opening === event.id ? t('openingEventSource') : t('openEventSource')}: {event.source.uri}
                  </Button>
                )}
                {problem?.id === event.id && (
                  <div className={css.scheduleNotice}>
                    <InlineNotice tone="danger">{t(problem.key)}</InlineNotice>
                  </div>
                )}
                <details className={filters.payloadDetails}>
                  <summary>{t('payload')}</summary>
                  <pre className={css.json}>{JSON.stringify(event.payload, null, 2)}</pre>
                </details>
              </div>
            </article>
          ))}
        </div>
      )}
    </>
  )
}
