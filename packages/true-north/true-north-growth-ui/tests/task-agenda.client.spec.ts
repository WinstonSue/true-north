/** Local-day task selection keeps the original organizer rules across timezone and month changes. */
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { GrowthId, GrowthTask } from '@deepseek-ai/dsh-true-north-growth/types'
import {
  emptyTaskFilters,
  matchesTaskFilters,
  shiftTaskMonth,
  taskAgendaGroups,
  taskLocalDay,
  taskMonthDays,
  taskOnDay,
} from '../src/client/task-agenda.ts'

function task(id: string, fields: Partial<GrowthTask> = {}): GrowthTask {
  return {
    id: brandString<GrowthId>(id),
    revision: 1,
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
    name: id,
    description: '',
    importance: 2,
    difficulty: 2,
    urgency: 4,
    parentId: null,
    goalId: brandString<GrowthId>('goal'),
    status: 'todo',
    tags: [],
    estimateSeconds: 3600,
    startAt: '2026-11-13T16:00:00Z',
    endAt: '2026-11-15T15:59:00Z',
    doneAt: null,
    abandonedAt: null,
    reminder: null,
    ...fields,
  }
}

it('includes both planned local dates and excludes tasks with an unset planned bound', () => {
  expect(taskOnDay(task('span'), '2026-11-14', 'Asia/Shanghai')).toBe(true)
  expect(taskOnDay(task('span'), '2026-11-15', 'Asia/Shanghai')).toBe(true)
  expect(taskOnDay(task('span'), '2026-11-13', 'Asia/Shanghai')).toBe(false)
  expect(taskOnDay(task('unset', { endAt: null }), '2026-11-14', 'Asia/Shanghai')).toBe(false)
})

it('groups active work by plan and finished work by actual lifecycle dates, showing overdue only on today', () => {
  const tasks = [
    task('todo'),
    task('doing', { status: 'doing' }),
    task('expired', { startAt: null, endAt: '2026-11-13T15:59:00Z' }),
    task('done', { status: 'done', startAt: null, endAt: null, doneAt: '2026-11-13T16:01:00Z' }),
    task('abandoned', { status: 'abandoned', abandonedAt: '2026-11-14T15:59:00Z' }),
    task('old-done', { status: 'done', doneAt: '2026-11-13T15:59:00Z' }),
  ]
  const groups = taskAgendaGroups(tasks, '2026-11-14', '2026-11-14', 'Asia/Shanghai')
  expect(groups.map(group => [group.kind, group.tasks.map(task => task.id)])).toEqual([
    ['overdue', ['expired']],
    ['scheduled', ['todo', 'doing']],
    ['done', ['done']],
    ['abandoned', ['abandoned']],
  ])
  expect(taskAgendaGroups(tasks, '2026-11-15', '2026-11-14', 'Asia/Shanghai').map(group => group.kind)).toEqual([
    'scheduled',
    'done',
    'abandoned',
  ])
})

it('filters planned start by local day, direct goal and both priorities without including subtasks through an ancestor goal', () => {
  const filters = {
    ...emptyTaskFilters(),
    startFrom: '2026-11-14',
    startTo: '2026-11-14',
    goalId: 'goal',
    importance: '2',
    urgency: '4',
  }
  expect(matchesTaskFilters(task('match'), filters, 'Asia/Shanghai')).toBe(true)
  expect(matchesTaskFilters(task('earlier', { startAt: '2026-11-13T15:59:00Z' }), filters, 'Asia/Shanghai')).toBe(false)
  expect(matchesTaskFilters(task('later', { startAt: '2026-11-14T16:00:00Z' }), filters, 'Asia/Shanghai')).toBe(false)
  expect(matchesTaskFilters(task('unset', { startAt: null }), filters, 'Asia/Shanghai')).toBe(false)
  expect(
    matchesTaskFilters(
      task('subtask', { goalId: null, parentId: brandString<GrowthId>('parent') }),
      filters,
      'Asia/Shanghai',
    ),
  ).toBe(false)
  expect(matchesTaskFilters(task('importance', { importance: 3 }), filters, 'Asia/Shanghai')).toBe(false)
  expect(matchesTaskFilters(task('urgency', { urgency: null }), filters, 'Asia/Shanghai')).toBe(false)
  expect(matchesTaskFilters(task('reset', { startAt: null }), emptyTaskFilters(), 'Asia/Shanghai')).toBe(true)
})

it('keeps both repeated DST-hour instants on their actual calendar day', () => {
  expect(taskLocalDay('2026-11-01T03:30:00Z', 'America/New_York')).toBe('2026-10-31')
  expect(taskLocalDay('2026-11-01T05:30:00Z', 'America/New_York')).toBe('2026-11-01')
  expect(taskLocalDay('2026-11-01T06:30:00Z', 'America/New_York')).toBe('2026-11-01')
})

it('fills complete Sunday weeks without omitting leap or daylight-saving days', () => {
  const november = taskMonthDays('2026-11'),
    leap = taskMonthDays('2024-02')
  expect(november).toHaveLength(35)
  expect(november[0]).toBe('2026-11-01')
  expect(november.at(-1)).toBe('2026-12-05')
  expect(new Set(november).size).toBe(november.length)
  expect(taskMonthDays('2026-02')).toHaveLength(28)
  expect(leap).toContain('2024-02-29')
  expect(leap[0]).toBe('2024-01-28')
  expect(shiftTaskMonth('2026-12', 1)).toBe('2027-01')
  expect(shiftTaskMonth('2027-01', -1)).toBe('2026-12')
})
