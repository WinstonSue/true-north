/** Shared Sunday-first calendar layout for the task and todo organizers. */
import type { ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { shiftTaskMonth, taskMonthDays } from './task-agenda.ts'
import type { GrowthLocaleKey } from './locales.ts'
import css from './Growth.module.css'

/** View selection and calendar content belong to the owning organizer. */
export interface GrowthCalendarProps extends PropsLocale<'trueNorthGrowth'> {
  day: string
  month: string
  today: string
  compact?: boolean
  labelKey: 'taskCalendar' | 'todoCalendar'
  dayLabelKey: Extract<GrowthLocaleKey, 'selectTaskDay' | 'selectTodoDay'>
  select: (day: string) => void
  changeMonth: (month: string) => void
  count: (day: string) => number
  renderDay: (day: string) => ReactNode
  renderDayAction?: (day: string) => ReactNode
}

/**
 * Mark today independently of the selected day in both calendar layouts.
 * @param props - Calendar selection, localized labels and stream-derived day contents.
 * @returns a compact date picker or a full month without recording any domain changes.
 */
export function GrowthCalendar({
  day,
  month,
  today,
  compact = false,
  labelKey,
  dayLabelKey,
  select,
  changeMonth,
  count,
  renderDay,
  renderDayAction,
  t,
}: GrowthCalendarProps) {
  const days = taskMonthDays(month)
  const weekdays = [
    'calendarSunday',
    'calendarMonday',
    'calendarTuesday',
    'calendarWednesday',
    'calendarThursday',
    'calendarFriday',
    'calendarSaturday',
  ] as const
  return (
    <section className={compact ? css.agendaCalendar : css.taskCalendar} aria-label={t(labelKey)}>
      <header className={css.calendarHeader}>
        <Button
          size="sm"
          onClick={() => {
            changeMonth(shiftTaskMonth(month, -1))
          }}
        >
          {t('previousMonth')}
        </Button>
        <h3>{t('calendarMonth', { month })}</h3>
        <Button
          size="sm"
          onClick={() => {
            changeMonth(shiftTaskMonth(month, 1))
          }}
        >
          {t('nextMonth')}
        </Button>
        <Button
          size="sm"
          onClick={() => {
            changeMonth(today.slice(0, 7))
            select(today)
          }}
        >
          {t('today')}
        </Button>
      </header>
      <div className={css.calendarScroll}>
        <table className={compact ? css.calendarCompact : css.calendarTable}>
          <thead>
            <tr>
              {weekdays.map(weekday => (
                <th scope="col" key={weekday}>
                  {t(weekday)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: days.length / 7 }, (_, week) => (
              <tr key={week}>
                {days.slice(week * 7, week * 7 + 7).map((date) => {
                  const total = count(date)
                  return (
                    <td
                      key={date}
                      data-outside={date.slice(0, 7) !== month || undefined}
                      data-selected={date === day || undefined}
                      data-today={date === today || undefined}
                    >
                      <div className={css.calendarDayHeader}>
                        <button
                          type="button"
                          className={css.calendarDay}
                          aria-current={date === today ? 'date' : undefined}
                          aria-pressed={date === day}
                          aria-label={t(dayLabelKey, { date, count: total })}
                          onClick={() => {
                            changeMonth(date.slice(0, 7))
                            select(date)
                          }}
                        >
                          <span className={css.calendarDateNum}>{Number(date.slice(-2))}</span>
                          {compact && total > 0 && <span className={css.calendarCount}>{total}</span>}
                        </button>
                        {!compact && renderDayAction?.(date)}
                      </div>
                      {!compact && <div className={css.calendarItems}>{renderDay(date)}</div>}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
