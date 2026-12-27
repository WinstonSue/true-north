/** Read-only Growth details expose current field values without opening an edit form. */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { GrowthCollection, GrowthRecords } from '@deepseek-ai/dsh-true-north-growth/types'
import { taskLocalDay } from './task-agenda.ts'
import css from './Growth.module.css'

/**
 * @param record - Current organizer record.
 * @param timeZone - Local display timezone for calendar dates.
 * @param t - Growth locale.
 * @returns Labeled priorities, schedules and lifecycle timestamps.
 */
export function growthRecordFacts(
  record: GrowthRecords[GrowthCollection],
  timeZone: string,
  t: PropsLocale<'trueNorthGrowth'>['t'],
): { label: string; value: string | number }[] {
  const facts: { label: string; value: string | number }[] = [],
    add = (label: string, value: string | number) => {
      facts.push({ label, value })
    },
    instant = (value: string | null) => (value === null ? t('unset') : new Date(value).toLocaleString())
  if ('status' in record) add(t('status'), t(record.status === 'todo' ? 'todoStatus' : record.status))
  if ('type' in record) add(t('type'), t(record.type))
  if ('importance' in record) add(t('importance'), record.importance ?? t('unset'))
  if ('difficulty' in record) add(t('difficulty'), record.difficulty)
  if ('urgency' in record) add(t('urgency'), record.urgency ?? t('unset'))
  if ('startAt' in record) add(t('startAt'), instant(record.startAt))
  if ('endAt' in record) add(t('endAt'), instant(record.endAt))
  if ('planDate' in record) add(t('planDate'), record.planDate)
  if ('planStartTime' in record) add(t('startTime'), record.planStartTime)
  if ('planEndTime' in record) add(t('endTime'), record.planEndTime)
  if ('estimateSeconds' in record)
    add(t('estimate'), record.estimateSeconds === null ? t('unset') : record.estimateSeconds / 60)
  if ('tags' in record) add(t('tagList'), record.tags.length ? record.tags.join(', ') : t('none'))
  if ('durationSeconds' in record) add(t('duration'), record.durationSeconds)
  if ('schedule' in record) {
    add(t('repeatMode'), t(record.schedule.rule.repeatMode))
    if (record.schedule.rule.repeatMode === 'weeklyGoal') add(t('weeklyDays'), record.schedule.rule.repeatConfig.days)
    else {
      add(t('occurrenceDate'), record.schedule.currentDate)
      add(t('occurrenceCount'), record.schedule.occurrenceCount)
    }
    add(t('repeatStart'), record.schedule.rule.repeatStartDate)
  }
  if ('currentStreak' in record) {
    const weekly = record.schedule.rule.repeatMode === 'weeklyGoal'
    add(t(weekly ? 'currentWeeks' : 'currentStreak'), record.currentStreak)
    add(t(weekly ? 'longestWeeks' : 'longestStreak'), record.longestStreak)
    add(t('completedCount'), record.completedCount)
    if (!weekly) add(
      t('completionRate'),
      `${record.completedCount && record.currentStreak ? Math.round((record.completedCount / (record.currentStreak + record.completedCount)) * 100) : 0}%`,
    )
  }
  if ('doneAt' in record) add(t('doneDate'), taskLocalDay(record.doneAt, timeZone) ?? t('unset'))
  if ('abandonedAt' in record) add(t('abandonedDate'), taskLocalDay(record.abandonedAt, timeZone) ?? t('unset'))
  add(t('createdAt'), instant(record.createdAt))
  add(t('updatedAt'), instant(record.updatedAt))
  return facts
}

/** @param props - Current record, local display timezone and locale. @returns Committed record fields. */
export function RecordFacts({ record, timeZone, t }:
  PropsLocale<'trueNorthGrowth'> & { record: GrowthRecords[GrowthCollection]; timeZone: string }) {
  return (
    <dl className={css.recordFacts}>
      {growthRecordFacts(record, timeZone, t).map(fact => (
        <div key={fact.label}>
          <dt>{fact.label}</dt>
          <dd>{fact.value}</dd>
        </div>
      ))}
    </dl>
  )
}
