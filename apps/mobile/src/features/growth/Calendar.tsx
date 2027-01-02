import { useState } from 'react'
import { en, zh, taskMonthDays, shiftTaskMonth } from '@deepseek-ai/dsh-true-north-client-core/growth'
import { useDomainTranslator } from '../../runtime/app-controller.tsx'
import { Button } from '../../ui/Components.tsx'

/** Month and week navigation share the selected date with the list and editor. */
export function Calendar({
  date,
  today,
  select,
  marked,
  collapsible,
}: {
  date: string
  today: string
  select: (date: string) => void
  marked: ReadonlySet<string> | ((day: string) => boolean)
  collapsible: boolean
}) {
  const t = useDomainTranslator(en, zh)
  const [compact, setCompact] = useState(false)
  const isMarked = typeof marked === 'function' ? marked : (day: string) => marked.has(day)
  const week = compact && collapsible
  const month = date.slice(0, 7)
  const days = taskMonthDays(month)
  const start = Math.floor(days.indexOf(date) / 7) * 7
  function shift(offset: number) {
    if (week) {
      select(new Date(Date.parse(date) + 7 * offset * 86400000).toISOString().slice(0, 10))
      return
    }
    const next = shiftTaskMonth(month, offset)
    const dates = taskMonthDays(next).filter(day => day.startsWith(next))
    select(dates[Math.min(Number(date.slice(-2)), dates.length) - 1] ?? date)
  }
  return (
    <section className="tnm-card tnm-stack">
      <div className="tnm-row-between">
        <button
          className="tnm-icon-btn"
          aria-label={week ? t('previousWeek') : t('previousMonth')}
          onClick={() => shift(-1)}
        >
          ‹
        </button>
        <strong className="tnm-tabular">{month}</strong>
        <Button variant="ghost" size="sm" onClick={() => select(today)}>
          {t('today')}
        </Button>
        <button className="tnm-icon-btn" aria-label={week ? t('nextWeek') : t('nextMonth')} onClick={() => shift(1)}>
          ›
        </button>
      </div>
      <div className="tnm-days">
        {(
          [
            'calendarSunday',
            'calendarMonday',
            'calendarTuesday',
            'calendarWednesday',
            'calendarThursday',
            'calendarFriday',
            'calendarSaturday',
          ] as const
        ).map(key => (
          <span className="tnm-meta" key={key}>
            {t(key)}
          </span>
        ))}
        {(week ? days.slice(start, start + 7) : days).map(day => (
          <button
            key={day}
            aria-label={day}
            aria-pressed={date === day}
            aria-current={day === today ? 'date' : undefined}
            data-muted={!day.startsWith(month)}
            data-marked={isMarked(day)}
            onClick={() => select(day)}
          >
            {Number(day.slice(-2))}
          </button>
        ))}
      </div>
      {collapsible && (
        <Button variant="ghost" size="sm" onClick={() => setCompact(!compact)}>
          {week ? t('expandMonth') : t('collapseWeek')}
        </Button>
      )}
    </section>
  )
}
