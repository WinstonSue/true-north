/** Organizer restrictions preserve original date semantics, ancestor paths and settled occurrence history. */
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { GrowthGoal, GrowthId, GrowthTodo, GrowthRepeatRule } from '@deepseek-ai/dsh-true-north-growth/types'
import {
  emptyGoalFilters,
  emptyTodoFilters,
  filterGoals,
  matchesTodoFilters,
} from '../src/client/collection-filters.ts'
import { todoAgendaGroups } from '../src/client/todo-agenda.ts'

const id = (value: string) => brandString<GrowthId>(value)
function goal(name: string, fields: Partial<GrowthGoal> = {}): GrowthGoal {
  return {
    id: id(name),
    name,
    description: '',
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
    revision: 1,
    type: 'vision',
    status: 'todo',
    importance: 3,
    difficulty: 2,
    startAt: '2026-11-01T00:00:00Z',
    endAt: '2026-11-30T00:00:00Z',
    parentId: null,
    doneAt: null,
    abandonedAt: null,
    ...fields,
  }
}
function todo(name: string, fields: Partial<GrowthTodo> = {}): GrowthTodo {
  return {
    id: id(name),
    name,
    description: '',
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
    revision: 1,
    status: 'todo',
    planDate: '2026-11-14',
    planStartTime: '09:00',
    planEndTime: '10:00',
    importance: 3,
    urgency: 2,
    source: { kind: 'none' },
    doneAt: null,
    abandonedAt: null,
    reminder: null,
    ...fields,
  }
}

it('retains all ancestors of a goal matching multiple statuses, type, priorities, keyword and overlapping local dates', () => {
  const goals = [
    goal('root', { importance: 1 }),
    goal('middle', { parentId: id('root') }),
    goal('match', { parentId: id('middle'), type: 'result', status: 'done' }),
    goal('wrong type'),
    goal('outside', { type: 'result', status: 'done', startAt: '2026-12-01T00:00:00Z', endAt: '2026-12-02T00:00:00Z' }),
    goal('unset', { type: 'result', status: 'done', endAt: null }),
  ]
  const filters = {
    ...emptyGoalFilters(),
    statuses: ['doing', 'done'] as GrowthGoal['status'][],
    type: 'result',
    importance: '3',
    difficulty: '2',
    from: '2026-11-14',
    through: '2026-11-14',
  }
  expect(filterGoals(goals, filters, 'match', 'Asia/Shanghai').map(row => row.id)).toEqual([
    'root',
    'middle',
    'match',
  ])
  expect(filterGoals(goals, filters, '', 'Asia/Shanghai').map(row => row.id)).toEqual(['root', 'middle', 'match'])
  expect(filterGoals(goals, emptyGoalFilters(), '', 'Asia/Shanghai')).toEqual(goals)
})

it('uses local planned-date overlap including the last day before a timezone rollover', () => {
  const goals = [
    goal('overlap', { startAt: '2026-11-13T16:00:00Z', endAt: '2026-11-14T15:59:59Z' }),
    goal('next', { startAt: '2026-11-14T16:00:00Z', endAt: '2026-11-15T15:59:59Z' }),
  ]
  expect(
    filterGoals(goals, { ...emptyGoalFilters(), from: '2026-11-14', through: '2026-11-14' }, '', 'Asia/Shanghai').map(
      row => row.id,
    ),
  ).toEqual(['overlap'])
})

const agenda = { agendaSettings: { revision: 0, settings: { todo: 3, repeat: null, habit: null } }, repeats: [], habits: [] }
it('keeps planned todo dates independent from actual local completion and abandonment dates', () => {
  const todos = [
    todo('late', { planDate: '2026-11-13' }),
    todo('later', { planStartTime: '15:00' }),
    todo('earlier'),
    todo('done', { planDate: '2026-10-01', status: 'done', doneAt: '2026-11-13T16:01:00Z' }),
    todo('abandoned', { status: 'abandoned', abandonedAt: '2026-11-14T15:59:00Z' }),
    todo('previous', { status: 'done', doneAt: '2026-11-13T15:59:59Z' }),
  ]
  expect(
    todoAgendaGroups(todos, '2026-11-14', '2026-11-14', 'Asia/Shanghai', agenda).map(group => [
      group.kind,
      group.todos.map(row => row.id),
    ]),
  ).toEqual([
    ['overdue', ['late']],
    ['scheduled', ['earlier', 'later']],
    ['done', ['done']],
    ['abandoned', ['abandoned']],
  ])
  expect(
    todoAgendaGroups(todos, '2026-11-13', '2026-11-14', 'Asia/Shanghai', agenda).map(group => [
      group.kind,
      group.todos.map(row => row.id),
    ]),
  ).toEqual([
    ['scheduled', ['late']],
    ['done', ['previous']],
    ['abandoned', []],
  ])
})

it('combines inclusive todo planned-date bounds and priorities while reset removes every restriction', () => {
  const filters = { ...emptyTodoFilters(), from: '2026-11-14', through: '2026-11-14', importance: '3', urgency: '2' }
  expect(matchesTodoFilters(todo('match'), filters)).toBe(true)
  expect(matchesTodoFilters(todo('before', { planDate: '2026-11-13' }), filters)).toBe(false)
  expect(matchesTodoFilters(todo('null', { urgency: null }), filters)).toBe(false)
  expect(matchesTodoFilters(todo('after', { planDate: '2026-11-15' }), filters)).toBe(false)
  expect(matchesTodoFilters(todo('reset', { importance: null, urgency: null }), emptyTodoFilters())).toBe(true)
})

it('limits only today’s future agenda by calendar week, rolling days and independent overrides', () => {
  const today = '2026-12-30'
  const base = { repeatStartDate: today, repeatEndMode: 'forever' } as const
  const rules: GrowthRepeatRule[] = [
    { ...base, repeatMode: 'daily' },
    { ...base, repeatMode: 'weekly', repeatConfig: { weekdays: [1] } },
    { ...base, repeatMode: 'monthly', repeatConfig: { monthlyType: 'day', day: 6 } },
    { ...base, repeatMode: 'yearly', repeatConfig: { yearlyType: 'month', month: { month: [1], monthlyType: 'day', day: 29 } } },
    { ...base, repeatMode: 'custom', repeatConfig: { interval: 2, intervalUnit: 'week', week: { weekdays: [1] } } },
  ]
  for (const kind of ['repeat', 'habit'] as const) {
    for (const [index, rule] of rules.entries()) {
      const owner = { cycleTodoId: id('cycle'), schedule: { rule } }
      const data = { ...agenda, repeats: kind === 'repeat' ? [owner] : [], habits: kind === 'habit' ? [owner] : [] }
      const visible = (days: number, selected = today, override: number | null = null) => {
        const planDate = new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10)
        const rows = [todo('cycle', { planDate, source: { kind, id: id('owner') } }), todo('ordinary', { planDate })]
        return todoAgendaGroups(rows, selected, today, 'UTC', {
          ...data, agendaSettings: { revision: 1, settings: { ...agenda.agendaSettings.settings, [kind]: override } },
        }).flatMap(group => group.todos.map(row => row.name))
      }
      const lead = [0, 3, 7, 30, 3][index]!
      expect(visible(lead)).toContain('cycle')
      expect(visible(lead + 1)).not.toContain('cycle')
      expect(visible(3)).toContain('ordinary')
      expect(visible(4)).not.toContain('ordinary')
      expect(visible(4, today, 4)).toEqual(['cycle'])
      expect(visible(31, '2027-01-30')).toEqual(['cycle', 'ordinary'])
    }
  }
})
