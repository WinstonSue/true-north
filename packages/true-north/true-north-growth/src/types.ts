/** Personal growth records, reviewed commands and durable domain facts. */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'

/** Opaque identity of one Growth record, qualified by its collection. */
export type GrowthId = Branded<'TrueNorthGrowthId'>
/** Stable identity retained for unchanged command retries. */
export type GrowthCommandId = Branded<'TrueNorthGrowthCommandId'>
/** Immutable domain fact identity for replayable delivery. */
export type GrowthEventId = Branded<'TrueNorthGrowthEventId'>
/** One resource reminder at one local calendar slot, retained across send retries. */
export type GrowthNotificationId = Branded<'TrueNorthGrowthNotificationId'>
/** Persisted collections exposed by the personal organizer. */
export type GrowthCollection = 'goals' | 'tasks' | 'todos' | 'habits' | 'repeats' | 'times'
/** Goal and task lifecycle. */
export type GrowthStatus = 'todo' | 'doing' | 'done' | 'abandoned'
/** Todo reminder overrides; planStart refers to the occurrence's planned start time. */
export interface GrowthTodoReminder {
  /** Optional lead time for an individual deadline reminder. */
  beforeEndMinutes?: number
  overdueTimes: string[]
  todayTimes: string[]
}
/** Task reminders distinguish an active date range from an overdue task. */
export interface GrowthTaskReminder {
  /** Optional lead time for an individual deadline reminder. */
  beforeEndMinutes?: number
  overdueTimes: string[]
  currentTimes: string[]
}
/** Habit reminders use the planned date or the earliest eligible slot for weekly targets. */
export interface GrowthHabitReminder {
  times: string[]
}
/** Defaults are stored separately from optional per-entity overrides. */
export interface GrowthReminderSettings {
  todo: GrowthTodoReminder
  task: GrowthTaskReminder
  habit: GrowthHabitReminder
}
/** Defaults and their separately reviewed preference revision. */
export interface GrowthReminderState {
  revision: number
  settings: GrowthReminderSettings
}
/** A due reminder is queued durably before an adapter attempts delivery. */
export interface GrowthNotification {
  id: GrowthNotificationId
  kind: 'todo' | 'task' | 'habit'
  entityId: GrowthId
  title: string
  resource: { uri: string; revision: string }
  slotDate: string
  slotTime: string
  occurredAt: string
  cycleTodoId?: GrowthId
}
/** Shared optimistic version and immutable creation time. */
export interface GrowthRecord {
  id: GrowthId
  revision: number
  createdAt: string
  updatedAt: string
}
/** Shared user-editable bounds for goals and tasks. */
export interface GrowthBounds {
  name: string
  description: string
  importance: number
  difficulty: number
  startAt: string | null
  endAt: string | null
}
/** Vision/result hierarchy with lifecycle transitions separate from field editing. */
export interface GrowthGoal extends GrowthRecord, GrowthBounds {
  type: 'vision' | 'result'
  parentId: GrowthId | null
  status: GrowthStatus
  doneAt: string | null
  abandonedAt: string | null
}
/** Task has exactly one direct parent: another task or a goal. */
export interface GrowthTask extends GrowthRecord, GrowthBounds {
  parentId: GrowthId | null
  goalId: GrowthId | null
  status: GrowthStatus
  tags: string[]
  estimateSeconds: number | null
  urgency: number | null
  doneAt: string | null
  abandonedAt: string | null
  reminder: GrowthTaskReminder | null
}
/** System-generated origins are immutable on subsequent edits. */
export type GrowthTodoSource = { kind: 'none' } | { kind: 'goal' | 'task' | 'habit' | 'repeat'; id: GrowthId }
/** One actionable occurrence; completed/missed recurring occurrences retain their own history. */
export interface GrowthTodo extends GrowthRecord {
  name: string
  description: string
  status: 'todo' | 'done' | 'abandoned'
  planDate: string
  planStartTime: string
  planEndTime: string
  importance: number | null
  urgency: number | null
  source: GrowthTodoSource
  doneAt: string | null
  abandonedAt: string | null
  reminder: GrowthTodoReminder | null
}
type GrowthOrdinal = 1 | 2 | 3 | 4 | 5 | -1 | -2
type GrowthWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7
type GrowthOrdinalWeek = { ordinalWeek: GrowthOrdinal; ordinalWeekdays: GrowthWeekday[] }
type GrowthMonthlyRule =
  | { monthlyType: 'day'; day: number }
  | { monthlyType: 'ordinalWeek'; ordinalWeek: GrowthOrdinalWeek }
  | {
    monthlyType: 'ordinalDay'
    ordinalDay: { ordinalDay: GrowthOrdinal; ordinalDayType: 'day' | 'workday' | 'restDay' }
  }
type GrowthYearlyRule =
  | { yearlyType: 'month'; month: GrowthMonthlyRule & { month: number[] } }
  | { yearlyType: 'ordinalWeek'; ordinalWeek: GrowthOrdinalWeek }
type GrowthRepeatMode =
  | { repeatMode: 'none' | 'daily' | 'weekdays' | 'weekend' | 'workdays' | 'restDay' }
  | { repeatMode: 'weeklyGoal'; repeatConfig: { days: number } }
  | { repeatMode: 'weekly'; repeatConfig: { weekdays: GrowthWeekday[] } }
  | { repeatMode: 'monthly'; repeatConfig: GrowthMonthlyRule }
  | { repeatMode: 'yearly'; repeatConfig: GrowthYearlyRule }
  | {
    repeatMode: 'custom'
    repeatConfig:
        | { interval: number; intervalUnit: 'day' }
        | { interval: number; intervalUnit: 'week'; week: { weekdays: GrowthWeekday[] } }
        | { interval: number; intervalUnit: 'month'; month: GrowthMonthlyRule }
        | { interval: number; intervalUnit: 'year'; year: GrowthYearlyRule }
  }
type GrowthRepeatEnd =
  | { repeatEndMode: 'forever' }
  | { repeatEndMode: 'forTimes'; repeatTimes: number }
  | { repeatEndMode: 'toDate'; repeatEndDate: string }
/** JSON calendar rule; the owning parser validates fields, intervals, weekdays and termination. */
export type GrowthRepeatRule = GrowthRepeatMode & GrowthRepeatEnd & { repeatStartDate: string }
/** Rule cursor and total admitted occurrence count survive restart. */
export interface GrowthSchedule {
  rule: GrowthRepeatRule
  currentDate: string
  occurrenceCount: number
}
/** Habit owns at most one current occurrence and its committed streak counters. */
export interface GrowthHabit extends GrowthRecord {
  name: string
  description: string
  importance: number
  difficulty: number
  tags: string[]
  goalIds: GrowthId[]
  status: 'active' | 'paused' | 'completed' | 'abandoned'
  schedule: GrowthSchedule
  cycleTodoId: GrowthId | null
  currentStreak: number
  longestStreak: number
  completedCount: number
  doneAt: string | null
  abandonedAt: string | null
  reminder: GrowthHabitReminder | null
}
/** Independent repeating todo template, distinct from its settled occurrence history. */
export interface GrowthRepeat extends GrowthRecord {
  name: string
  description: string
  importance: number | null
  urgency: number | null
  planStartTime: string
  planEndTime: string
  status: 'active' | 'ended' | 'abandoned'
  schedule: GrowthSchedule
  cycleTodoId: GrowthId | null
  abandonedAt: string | null
  reminder: GrowthTodoReminder | null
}
/** Focus can stand alone or attach to exactly one task or todo. */
export interface GrowthTime extends GrowthRecord {
  startAt: string
  endAt: string
  durationSeconds: number
  notes: string
  source: { kind: 'none' } | { kind: 'task' | 'todo'; id: GrowthId }
}
/** Collection-indexed record types used by typed persistence and consumers. */
export interface GrowthRecords {
  goals: GrowthGoal
  tasks: GrowthTask
  todos: GrowthTodo
  habits: GrowthHabit
  repeats: GrowthRepeat
  times: GrowthTime
}
/** Committed records; per-page filtering and hierarchical views derive from this snapshot. */
export interface GrowthSnapshot {
  /** Calendar zone used by the host for reminders and settlement. Older hosts omit it. */
  timeZone?: string
  goals: GrowthGoal[]
  tasks: GrowthTask[]
  todos: GrowthTodo[]
  habits: GrowthHabit[]
  repeats: GrowthRepeat[]
  times: GrowthTime[]
  agendaSettings: { revision: number; settings: AgendaSettings }
  reminderSettings: GrowthReminderState
  notifications: GrowthNotification[]
}
/** Editable goal fields; omitted bounds inherit from its parent when created. */
export interface GrowthGoalInput {
  name: string
  type: 'vision' | 'result'
  description?: string
  parentId?: GrowthId | null
  importance?: number
  difficulty?: number
  startAt?: string | null
  endAt?: string | null
}
/** Editable task fields with a single direct ownership selection. */
export interface GrowthTaskInput {
  name: string
  description?: string
  parentId?: GrowthId | null
  goalId?: GrowthId | null
  importance?: number
  difficulty?: number
  startAt?: string | null
  endAt?: string | null
  tags?: string[]
  estimateSeconds?: number | null
  urgency?: number | null
  reminder?: GrowthTaskReminder | null
}
/** Todo field edits never include lifecycle state. */
export interface GrowthTodoInput {
  name: string
  description?: string
  planDate: string
  planStartTime?: string
  planEndTime?: string
  importance?: number | null
  urgency?: number | null
  source?: GrowthTodoSource
  reminder?: GrowthTodoReminder | null
}
/** Habits have a validated recurrence rule and may link to zero or more active goals. */
export interface GrowthHabitInput {
  name: string
  description?: string
  goalIds: GrowthId[]
  rule: GrowthRepeatRule
  importance?: number
  difficulty?: number
  tags?: string[]
  reminder?: GrowthHabitReminder | null
}
/** An independent repeating todo has one schedule and one current occurrence. */
export interface GrowthRepeatInput extends Omit<GrowthTodoInput, 'planDate' | 'source'> {
  rule: GrowthRepeatRule
}
/** A reviewed focus record; recording time never completes its associated todo. */
export type GrowthTimeInput = Omit<GrowthTime, keyof GrowthRecord>
/** Atomic decomposition entries accepted by the human reviewer. */
export type GrowthDecomposeChild =
  | { kind: 'goal'; input: Omit<GrowthGoalInput, 'parentId'> }
  | { kind: 'task'; input: Omit<GrowthTaskInput, 'parentId' | 'goalId'> }
  | { kind: 'habit'; input: Omit<GrowthHabitInput, 'goalIds'> }
  | { kind: 'todo'; input: Omit<GrowthTodoInput, 'source'> }
/** Reviewed commands share one executor, receipt and transaction. */
export type GrowthCommand =
  | { kind: 'createGoal'; input: GrowthGoalInput }
  | { kind: 'updateGoal'; id: GrowthId; expectedRevision: number; input: Partial<GrowthGoalInput> }
  | { kind: 'createTask'; input: GrowthTaskInput }
  | { kind: 'updateTask'; id: GrowthId; expectedRevision: number; input: Partial<GrowthTaskInput> }
  | { kind: 'createTodo'; input: GrowthTodoInput }
  | { kind: 'updateTodo'; id: GrowthId; expectedRevision: number; input: Partial<GrowthTodoInput> }
  | { kind: 'createHabit'; input: GrowthHabitInput }
  | { kind: 'updateHabit'; id: GrowthId; expectedRevision: number; input: Partial<GrowthHabitInput> }
  | { kind: 'createRepeat'; input: GrowthRepeatInput }
  | { kind: 'updateRepeat'; id: GrowthId; expectedRevision: number; input: Partial<GrowthRepeatInput> }
  | { kind: 'recordTime'; input: GrowthTimeInput }
  | { kind: 'updateTime'; id: GrowthId; expectedRevision: number; input: Partial<GrowthTimeInput> }
  | { kind: 'delete'; collection: GrowthCollection; id: GrowthId; expectedRevision: number }
  | {
    kind: 'transition'
    collection: 'goals' | 'tasks' | 'todos' | 'habits' | 'repeats'
    id: GrowthId
    expectedRevision: number
    action: 'start' | 'pause' | 'complete' | 'abandon' | 'restore' | 'activate' | 'miss'
    /** Explicit ISO completion instant; accepted for todos and weekly habit check-ins. Omission uses admission time. */
    doneAt?: string
  }
  | {
    kind: 'decompose'
    parent: { kind: 'goal' | 'task'; id: GrowthId; expectedRevision: number }
    children: GrowthDecomposeChild[]
  }
  | { kind: 'settleOverdue'; today: string }
  | { kind: 'updateAgenda'; expectedRevision: number; input: AgendaSettings }
  | { kind: 'updateReminders'; expectedRevision: number; input: GrowthReminderSettings }
  | { kind: 'syncDue'; now: string; timeZone: string }
  | { kind: 'reverse'; uri: string; expectedRevision: number; sourceCommandId?: GrowthCommandId }
/** Business refusals never commit a receipt or a partial mutation. */
export type GrowthFailure =
  | { status: 'notFound'; collection: GrowthCollection; id: GrowthId }
  | {
    status: 'conflict'
    expectedRevision: number
    actualRevision: number
    resource?: { uri: string; revision: number }
  }
  | {
    status: 'rejected'
    code:
        | 'invalidInput'
        | 'invalidState'
        | 'goalType'
        | 'parentCycle'
        | 'parentRequired'
        | 'parentBounds'
        | 'goalRequired'
        | 'hasDependents'
        | 'immutableSource'
        | 'cycleOwned'
        | 'invalidRepeat'
        | 'invalidTime'
        | 'idempotencyCollision'
    message: string
  }
/** Successful atomic mutation or unchanged retry. */
export interface GrowthReceipt {
  status: 'applied' | 'noop'
  resource: { uri: string; revision: number }
  output: { id: GrowthId; name?: string; createdIds?: GrowthId[]; affected?: number }
}
/** Business outcomes are distinct from unavailable storage. */
export type GrowthCommandResult = GrowthReceipt | GrowthFailure
/** Immutable facts committed with the record mutation and command receipt. */
export interface GrowthDomainEvent {
  id: GrowthEventId
  commandId: GrowthCommandId
  collection: GrowthCollection
  recordId: GrowthId
  revision: number
  kind:
    | 'todoCreated'
    | 'todoUpdated'
    | 'todoCompleted'
    | 'todoDeleted'
    | 'goalChanged'
    | 'taskChanged'
    | 'habitChanged'
    | 'repeatChanged'
    | 'timeChanged'
  title: string
  resource: { uri: string; revision: string }
  occurredAt: string
  values: Record<string, JsonValue>
}
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The database configuration is not a fresh absolute product path. */
    'growth/configuration': Record<string, never>
    /** The stored schema generation is not supported by this writer. */
    'growth/schema-version': Record<string, never>
    /** The service no longer accepts operations. */
    'growth/closed': Record<string, never>
    /** A retry identity is missing. */
    'growth/invalid-request': Record<string, never>
    /** Retain the exact command identity when retrying a failed storage operation. */
    'growth/storage': Record<string, never>
    /** Due admission made no changes; existing cycles remain available for rule correction. */
    'growth/maintenance-refused': { status: string; code: string }
    /** The fixed-time maintenance command remains unchanged after storage uncertainty. */
    'growth/maintenance-failed': Record<string, never>
  }
}

/** Calendar days of advance visibility. Null follows the occurrence's recurrence unit. */
export interface AgendaSettings {
  todo: number
  repeat: number | null
  habit: number | null
}
