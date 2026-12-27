/** Read-only iCalendar projection of settled occurrences and active schedule cursors. */
import { weeklyProgress, weeklyTimes } from './weekly.ts'
import dayjs from 'dayjs'
import { calculateNextDate } from './recurrence/next.ts'
import type { GrowthSnapshot, GrowthRepeatRule, GrowthSchedule, GrowthTodo } from './types.ts'

const weekdays = ['', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']
const date = (value: string) => value.replaceAll('-', '')
const clock = (value: string) => value.replace(':', '') + '00'
const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3))
const escapeText = (value: string) => value.replace(/[\\;,]/g, '\\$&').replace(/\r\n?|\n/g, '\\n')

function fold(line: string) {
  let out = '',
    length = 0
  for (const char of line) {
    const width = Buffer.byteLength(char)
    if (length + width > 75) {
      out += '\r\n '
      length = 1
    }
    out += char
    length += width
  }
  return out
}

type Month = Extract<GrowthRepeatRule, { repeatMode: 'monthly' }>['repeatConfig']
function monthly(m: Month) {
  if (m.monthlyType === 'ordinalWeek') {
    const { ordinalWeek, ordinalWeekdays } = m.ordinalWeek
    const first = ordinalWeekdays[0]
    if (first === undefined) throw new Error('Missing recurrence weekday')
    return 'BYDAY=' + String(ordinalWeek === 5 ? 1 : ordinalWeek) + String(weekdays[first])
  }
  if (m.monthlyType === 'ordinalDay')
    return m.ordinalDay.ordinalDayType === 'day'
      ? 'BYMONTHDAY=' + String(m.ordinalDay.ordinalDay)
      : 'BYDAY=' +
          (m.ordinalDay.ordinalDayType === 'workday' ? 'MO,TU,WE,TH,FR' : 'SA,SU') +
          ';BYSETPOS=' +
          String(m.ordinalDay.ordinalDay)
  // The organizer clamps the 29th–31st to the last available day.
  return 'BYMONTHDAY=' + String(m.day) + (m.day > 28 ? ',-1;BYSETPOS=1' : '')
}

function pattern(r: GrowthRepeatRule) {
  switch (r.repeatMode) {
    case 'daily':
      return 'DAILY'
    case 'weekdays':
      return 'WEEKLY;BYDAY=MO,TU,WE,TH,FR'
    case 'weekend':
      return 'WEEKLY;BYDAY=SA,SU'
    case 'weekly':
      return 'WEEKLY;BYDAY=' + r.repeatConfig.weekdays.map(i => weekdays[i]).join(',')
    case 'monthly': {
      const part = monthly(r.repeatConfig)
      return part && 'MONTHLY;' + part
    }
    case 'yearly': {
      const y = r.repeatConfig
      if (y.yearlyType === 'ordinalWeek')
        return 'MONTHLY;INTERVAL=12;' + monthly({ monthlyType: 'ordinalWeek', ordinalWeek: y.ordinalWeek })
      const part = monthly(y.month)
      return part && 'MONTHLY;BYMONTH=' + y.month.month.join(',') + ';' + part
    }
    case 'custom': {
      const c = r.repeatConfig
      if (c.intervalUnit === 'day') return 'DAILY;INTERVAL=' + String(c.interval)
      if (c.intervalUnit === 'week') return 'WEEKLY;INTERVAL=' + String(c.interval * new Set(c.week.weekdays).size + 1)
      if (c.intervalUnit === 'month') {
        const part = monthly(c.month)
        return part && 'MONTHLY;INTERVAL=' + String(c.interval + 1) + ';' + part
      }
      {
        const y = c.year
        if (y.yearlyType === 'ordinalWeek')
          return (
            'MONTHLY;INTERVAL=' +
            String(12 * (c.interval + 1)) +
            ';' +
            monthly({ monthlyType: 'ordinalWeek', ordinalWeek: y.ordinalWeek })
          )
        return 'MONTHLY;INTERVAL=' + String(12 * (c.interval * new Set(y.month.month).size + 1)) + ';' + monthly(y.month)
      }
    }
    default:
      return null
  }
}

// Project future dates without creating organizer records. The current item has its own UID.
function* future(schedule: GrowthSchedule, time: string) {
  // Custom intervals advance before the next matching weekday or month.
  // Each selected position has its own cadence across a complete rotation.
  const r = schedule.rule
  if (r.repeatMode === 'none') return
  let remaining = r.repeatEndMode === 'forTimes' ? r.repeatTimes - schedule.occurrenceCount : Infinity
  const custom = r.repeatMode === 'custom' ? r.repeatConfig : null
  const phases =
    custom?.intervalUnit === 'week'
      ? new Set(custom.week.weekdays).size
      : custom?.intervalUnit === 'year' && custom.year.yearlyType === 'month'
        ? new Set(custom.year.month.month).size
        : 1
  let phase = 0
  const freq = pattern(r)
  const dates: string[] = []
  let cursor = dayjs(schedule.currentDate)
  while (remaining > 0) {
    const next = calculateNextDate(cursor, r)
    if (!next.ok) {
      if (next.issues.some(i => i.path === 'repeat.calendar')) break
      throw new Error('Invalid calendar rule')
    }
    if (!next.value || !next.value.isAfter(cursor, 'day')) break
    cursor = next.value
    const key = cursor.format('YYYY-MM-DD')
    if (r.repeatEndMode === 'toDate' && key > r.repeatEndDate) break
    if (freq) {
      const end =
        r.repeatEndMode === 'toDate'
          ? ';UNTIL=' + date(r.repeatEndDate) + 'T235959'
          : Number.isFinite(remaining)
            ? ';COUNT=' + String(Math.ceil(remaining / phases))
            : ''
      yield { key, suffix: phases === 1 ? '' : '-' + String(phase), lines: ['RRULE:FREQ=' + freq + end] }
      remaining--
      if (++phase >= phases) return
      continue
    }
    dates.push(key)
    remaining--
  }
  const key = dates.shift()
  if (key)
    yield {
      key,
      suffix: '',
      lines: dates.length ? ['RDATE:' + dates.map(d => date(d) + 'T' + clock(time)).join(',')] : [],
    }
}

/**
 * Export local wall times without moving the recurrence cursor.
 * @param snapshot - One committed organizer read.
 * @param today - Current date in the organizer timezone.
 * @returns UTF-8 calendar with CRLF and folded content lines.
 */
export function iosCalendar(snapshot: GrowthSnapshot, today: string): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//True North//Todo//EN', 'CALSCALE:GREGORIAN']
  const defaults = snapshot.reminderSettings.settings
  const owners = new Map([...snapshot.habits, ...snapshot.repeats].map(o => [o.cycleTodoId, o]))
  function event(t: GrowthTodo, id: string, extra: string[], times: string[], lead?: number) {
    const start = minutes(t.planStartTime)
    const stamp = new Date(t.updatedAt).toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z'
    lines.push(
      'BEGIN:VEVENT',
      'UID:' + escapeText(id) + '@true-north',
      'DTSTAMP:' + stamp,
      'DTSTART:' + date(t.planDate) + 'T' + clock(t.planStartTime),
      'SUMMARY:' + escapeText((t.status === 'done' ? '✓ ' : '') + t.name),
      ...extra,
    )
    if (t.planStartTime !== t.planEndTime) lines.push('DTEND:' + date(t.planDate) + 'T' + clock(t.planEndTime))
    if (t.status === 'todo') {
      const days = Math.max(0, dayjs(today).diff(dayjs(t.planDate), 'day'))
      const offsets = new Set(times.map(v => days * 1440 + (v === 'planStart' ? 0 : minutes(v) - start)))
      if (lead && days === 0) offsets.add(minutes(t.planEndTime) - start - lead)
      for (const offset of offsets)
        lines.push(
          'BEGIN:VALARM',
          'ACTION:DISPLAY',
          'DESCRIPTION:' + escapeText(t.name),
          'TRIGGER:' + (offset < 0 ? '-' : '') + 'PT' + String(Math.abs(offset)) + 'M',
          'END:VALARM',
        )
    }
    lines.push('END:VEVENT')
  }
  for (const habit of snapshot.habits) {
    const progress = weeklyProgress(habit, snapshot.todos, today, snapshot.timeZone ?? 'UTC')
    if (!progress?.pending) continue
    const times = progress.due ? weeklyTimes((habit.reminder ?? defaults.habit).times) : []
    const time = times[0] ?? '09:00'
    event({ ...habit, status: 'todo', planDate: today, planStartTime: time, planEndTime: time,
      source: { kind: 'habit', id: habit.id }, urgency: null, reminder: null },
    'week-' + habit.id + '-' + progress.start, [], times)
  }
  for (const t of snapshot.todos) {
    const owner = owners.get(t.id)
    const habit = t.source.kind === 'habit'
    const times =
      habit && owner?.status === 'active' && 'currentStreak' in owner ? (owner.reminder ?? defaults.habit).times : []
    const rule = t.reminder ?? defaults.todo
    if (t.status !== 'abandoned')
      event(
        t,
        t.id,
        [],
        habit ? (t.planDate < today ? [] : times) : t.planDate < today ? (t.source.kind === 'repeat' ? [] : rule.overdueTimes) : rule.todayTimes,
        habit ? undefined : t.reminder?.beforeEndMinutes,
      )
    if (!owner || owner.status !== 'active') continue
    for (const next of future(owner.schedule, 'planStartTime' in owner ? owner.planStartTime : t.planStartTime)) {
      const projected = { ...t, name: owner.name, updatedAt: owner.updatedAt, planDate: next.key }
      if ('planStartTime' in owner) {
        projected.planStartTime = owner.planStartTime
        projected.planEndTime = owner.planEndTime
        event(
          projected,
          'repeat-' + owner.id + next.suffix,
          next.lines,
          (owner.reminder ?? defaults.todo).todayTimes,
          owner.reminder?.beforeEndMinutes,
        )
      } else event(projected, 'habit-' + owner.id + next.suffix, next.lines, times)
    }
  }
  return [...lines, 'END:VCALENDAR', ''].map(fold).join('\r\n')
}
