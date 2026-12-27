/** Form conversion and stable entity selection stay separate from rendered Growth controls. */
import type * as G from '@deepseek-ai/dsh-true-north-growth/types'
import type { GrowthWorkflowSelection } from './workflow.ts'

/** One form retains its reviewed record version until the user explicitly reviews a newer one. */
export interface GrowthEditor {
  completionTime: 'default' | 'planned' | 'now' | 'custom'
  doneAt: string
  workflow?: GrowthWorkflowSelection
  collection: G.GrowthCollection
  record: G.GrowthRecords[G.GrowthCollection] | null
  action: 'edit' | 'delete' | Extract<G.GrowthCommand, { kind: 'transition' }>['action']
  name: string
  description: string
  goalType: 'vision' | 'result'
  parent: string
  goalIds: G.GrowthId[]
  importance: string
  difficulty: string
  urgency: string
  startAt: string
  endAt: string
  tags: string
  estimate: string
  planDate: string
  planStartTime: string
  planEndTime: string
  rule: G.GrowthRepeatRule
  duration: string
  source: string
  override: boolean
  overdueTimes: string
  beforeEndMinutes: string
  todayTimes: string
}

/**
 * Format an instant for the browser's local calendar input.
 * @param instant - Stored ISO instant or absent date.
 * @returns datetime-local text without discarding the user's local clock.
 */
export function localInput(instant: string | null | undefined): string {
  if (!instant) return ''
  const date = new Date(instant),
    local = new Date(date.getTime() - date.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 16)
}

/**
 * Prepare an editable draft without changing records or revisions.
 * @param collection - Selected record family.
 * @param record - Existing record, or null for a new independent form.
 * @returns complete form values and captured current record.
 */
export function editGrowth(
  collection: G.GrowthCollection,
  record: G.GrowthRecords[G.GrowthCollection] | null = null,
): GrowthEditor {
  const today = new Date().toLocaleDateString('en-CA'),
    reminder = record && 'reminder' in record ? record.reminder : null
  const source = record && 'source' in record ? record.source : { kind: 'none' }
  return {
    collection,
    record,
    action: 'edit',
    completionTime: 'default',
    doneAt: '',
    name: record && 'name' in record ? record.name : '',
    description:
      record && 'description' in record ? record.description : record && 'notes' in record ? record.notes : '',
    goalType: record && 'type' in record ? record.type : 'vision',
    parent:
      record && 'parentId' in record && record.parentId
        ? `${collection === 'goals' ? 'goal' : 'task'}/${record.parentId}`
        : record && 'goalId' in record && record.goalId
          ? `goal/${record.goalId}`
          : '',
    goalIds: record && 'goalIds' in record ? [...record.goalIds] : [],
    importance: record && 'importance' in record ? String(record.importance ?? '') : '3',
    difficulty: record && 'difficulty' in record ? String(record.difficulty) : '2',
    urgency: record && 'urgency' in record ? String(record.urgency ?? '') : '3',
    startAt: record && 'startAt' in record ? localInput(record.startAt) : '',
    endAt: record && 'endAt' in record ? localInput(record.endAt) : '',
    tags: record && 'tags' in record ? record.tags.join(', ') : '',
    estimate:
      record && 'estimateSeconds' in record
        ? record.estimateSeconds === null
          ? ''
          : String(record.estimateSeconds / 60)
        : '60',
    planDate: record && 'planDate' in record ? record.planDate : today,
    planStartTime: record && 'planStartTime' in record ? record.planStartTime : '09:00',
    planEndTime: record && 'planEndTime' in record ? record.planEndTime : '09:00',
    rule:
      record && 'schedule' in record
        ? record.schedule.rule
        : { repeatMode: 'daily', repeatStartDate: today, repeatEndMode: 'forever' },
    duration: record && 'durationSeconds' in record ? String(record.durationSeconds) : '1800',
    source: source.kind !== 'none' && 'id' in source ? `${source.kind}/${source.id}` : '',
    override: reminder !== null,
    beforeEndMinutes: reminder && 'beforeEndMinutes' in reminder ? String(reminder.beforeEndMinutes ?? '') : '',
    overdueTimes: reminder && 'overdueTimes' in reminder ? reminder.overdueTimes.join(', ') : '08:00, 21:00',
    todayTimes:
      reminder && 'todayTimes' in reminder
        ? reminder.todayTimes.join(', ')
        : reminder && 'currentTimes' in reminder
          ? reminder.currentTimes.join(', ')
          : reminder && 'times' in reminder
            ? reminder.times.join(', ')
            : collection === 'habits'
              ? '21:00'
              : collection === 'tasks' ? 'planStart' : 'planStart, 21:00',
  }
}
const list = (value: string) =>
  value
    .split(/[,，]/u)
    .map(value => value.trim())
    .filter(Boolean)
const instant = (value: string) => (value ? new Date(value).toISOString() : null)

/**
 * Convert explicit form values into one reviewed domain command.
 * @param editor - Draft with its original record version.
 * @returns one command with the reviewed recurrence fields, validated by the domain service before commit.
 */
export function editorCommand(editor: GrowthEditor): G.GrowthCommand {
  const current = editor.record,
    id = current?.id,
    expectedRevision = current?.revision ?? 0,
    collection = editor.collection
  if (editor.action === 'delete' && id) return { kind: 'delete', collection, id, expectedRevision }
  if (editor.action !== 'edit' && editor.action !== 'delete' && id && collection !== 'times')
    return {
      kind: 'transition',
      collection,
      id,
      expectedRevision,
      action: editor.action,
      ...((collection === 'todos' || collection === 'habits') && editor.action === 'complete' && editor.completionTime !== 'default'
        ? { doneAt: new Date(editor.doneAt).toISOString() }
        : {}),
    }
  const parentId = editor.parent.split('/')[1] as G.GrowthId | undefined,
    parentKind = editor.parent.split('/')[0]
  const common = {
    name: editor.name,
    description: editor.description,
    importance: Number(editor.importance),
    difficulty: Number(editor.difficulty),
    startAt: instant(editor.startAt),
    endAt: instant(editor.endAt),
  }
  const lead = editor.beforeEndMinutes && (collection !== 'tasks' || editor.endAt)
    ? { beforeEndMinutes: Number(editor.beforeEndMinutes) }
    : {}
  switch (collection) {
    case 'goals': {
      const input: G.GrowthGoalInput = { ...common, type: editor.goalType, parentId: parentId ?? null }
      return current ? { kind: 'updateGoal', id: current.id, expectedRevision, input } : { kind: 'createGoal', input }
    }
    case 'tasks': {
      const input: G.GrowthTaskInput = {
        ...common,
        parentId: parentKind === 'task' ? (parentId ?? null) : null,
        goalId: parentKind === 'goal' ? (parentId ?? null) : null,
        urgency: editor.urgency ? Number(editor.urgency) : null,
        estimateSeconds: editor.estimate ? Number(editor.estimate) * 60 : null,
        tags: list(editor.tags),
        reminder: editor.override
          ? { ...lead, overdueTimes: list(editor.overdueTimes), currentTimes: list(editor.todayTimes) }
          : null,
      }
      return current ? { kind: 'updateTask', id: current.id, expectedRevision, input } : { kind: 'createTask', input }
    }
    case 'todos': {
      const sourceId = editor.source.split('/')[1] as G.GrowthId | undefined,
        sourceKind = editor.source.split('/')[0]
      const source: G.GrowthTodoSource =
        (sourceKind === 'goal' || sourceKind === 'task') && sourceId
          ? { kind: sourceKind, id: sourceId }
          : current && 'source' in current && 'planDate' in current
            ? current.source
            : { kind: 'none' }
      const input: G.GrowthTodoInput = {
        name: editor.name,
        description: editor.description,
        planDate: editor.planDate,
        planStartTime: editor.planStartTime,
        planEndTime: editor.planEndTime,
        importance: editor.importance ? Number(editor.importance) : null,
        urgency: editor.urgency ? Number(editor.urgency) : null,
        source,
        reminder: editor.override
          ? { ...lead, overdueTimes: list(editor.overdueTimes), todayTimes: list(editor.todayTimes) }
          : null,
      }
      return current ? { kind: 'updateTodo', id: current.id, expectedRevision, input } : { kind: 'createTodo', input }
    }
    case 'habits': {
      const input: G.GrowthHabitInput = {
        name: editor.name,
        description: editor.description,
        importance: Number(editor.importance),
        difficulty: Number(editor.difficulty),
        goalIds: editor.goalIds,
        tags: list(editor.tags),
        rule: editor.rule,
        reminder: editor.override ? { times: list(editor.todayTimes) } : null,
      }
      return current ? { kind: 'updateHabit', id: current.id, expectedRevision, input } : { kind: 'createHabit', input }
    }
    case 'repeats': {
      const input: G.GrowthRepeatInput = {
        name: editor.name,
        description: editor.description,
        importance: editor.importance ? Number(editor.importance) : null,
        urgency: editor.urgency ? Number(editor.urgency) : null,
        planStartTime: editor.planStartTime,
        planEndTime: editor.planEndTime,
        rule: editor.rule,
        reminder: editor.override
          ? { ...lead, overdueTimes: list(editor.overdueTimes), todayTimes: list(editor.todayTimes) }
          : null,
      }
      return current
        ? { kind: 'updateRepeat', id: current.id, expectedRevision, input }
        : { kind: 'createRepeat', input }
    }
    case 'times': {
      const sourceId = editor.source.split('/')[1] as G.GrowthId | undefined,
        sourceKind = editor.source.split('/')[0]
      const source: G.GrowthTime['source'] =
        sourceId && (sourceKind === 'task' || sourceKind === 'todo')
          ? { kind: sourceKind, id: sourceId }
          : { kind: 'none' }
      const input: G.GrowthTimeInput = {
        startAt: instant(editor.startAt) ?? '',
        endAt: instant(editor.endAt) ?? '',
        durationSeconds: Number(editor.duration),
        notes: editor.description,
        source,
      }
      return current ? { kind: 'updateTime', id: current.id, expectedRevision, input } : { kind: 'recordTime', input }
    }
  }
}
