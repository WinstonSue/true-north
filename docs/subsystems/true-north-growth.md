# Growth domain types

English | [中文](true-north-growth.zh.md)

Public types for goals, tasks, todos, habits, repeat schedules, focus and reminders. The [package reference](../../packages/true-north/true-north-growth/README.md) owns configuration, transactions and recovery semantics.

Declarations retain source JSDoc; [`verify-type-equiv`](../development.md#documenting-types-verbatim-ts-type-equiv) checks them against source.

- [Types](#types)
- [Cordis API](#cordis-surface)

<a id="types"></a>
## Types

### `GrowthId`

```ts type-equiv
/** Opaque identity of one Growth record, qualified by its collection. */
type GrowthId = Branded<'TrueNorthGrowthId'>
```

### `GrowthCommandId`

```ts type-equiv
/** Stable identity retained for unchanged command retries. */
type GrowthCommandId = Branded<'TrueNorthGrowthCommandId'>
```

### `GrowthEventId`

```ts type-equiv
/** Immutable domain fact identity for replayable delivery. */
type GrowthEventId = Branded<'TrueNorthGrowthEventId'>
```

### `GrowthNotificationId`

```ts type-equiv
/** One resource reminder at one local calendar slot, retained across send retries. */
type GrowthNotificationId = Branded<'TrueNorthGrowthNotificationId'>
```

### `GrowthCollection`

```ts type-equiv
/** Persisted collections exposed by the personal organizer. */
type GrowthCollection = 'goals' | 'tasks' | 'todos' | 'habits' | 'repeats' | 'times'
```

### `GrowthStatus`

```ts type-equiv
/** Goal and task lifecycle. */
type GrowthStatus = 'todo' | 'doing' | 'done' | 'abandoned'
```

### `GrowthTodoReminder`

```ts type-equiv
/** Todo reminder overrides; planStart refers to the occurrence's planned start time. */
interface GrowthTodoReminder {
  /** Optional lead time for an individual deadline reminder. */
  beforeEndMinutes?: number
  overdueTimes: string[]
  todayTimes: string[]
}
```

### `GrowthTaskReminder`

```ts type-equiv
/** Task reminders distinguish an active date range from an overdue task. */
interface GrowthTaskReminder {
  /** Optional lead time for an individual deadline reminder. */
  beforeEndMinutes?: number
  overdueTimes: string[]
  currentTimes: string[]
}
```

### `GrowthHabitReminder`

```ts type-equiv
/** Habit reminders use the planned date or the earliest eligible slot for weekly targets. */
interface GrowthHabitReminder { times: string[] }
```

### `GrowthReminderSettings`

```ts type-equiv
/** Defaults are stored separately from optional per-entity overrides. */
interface GrowthReminderSettings {
  todo: GrowthTodoReminder
  task: GrowthTaskReminder
  habit: GrowthHabitReminder
}
```

### `GrowthReminderState`

```ts type-equiv
/** Defaults and their separately reviewed preference revision. */
interface GrowthReminderState {
  revision: number
  settings: GrowthReminderSettings
}
```

### `GrowthNotification`

```ts type-equiv
/** A due reminder is queued durably before an adapter attempts delivery. */
interface GrowthNotification {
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
```

### `GrowthRecord`

```ts type-equiv
/** Shared optimistic version and immutable creation time. */
interface GrowthRecord {
  id: GrowthId
  revision: number
  createdAt: string
  updatedAt: string
}
```

### `GrowthBounds`

```ts type-equiv
/** Shared user-editable bounds for goals and tasks. */
interface GrowthBounds {
  name: string
  description: string
  importance: number
  difficulty: number
  startAt: string | null
  endAt: string | null
}
```

### `GrowthGoal`

```ts type-equiv
/** Vision/result hierarchy with lifecycle transitions separate from field editing. */
interface GrowthGoal extends GrowthRecord, GrowthBounds {
  type: 'vision' | 'result'
  parentId: GrowthId | null
  status: GrowthStatus
  doneAt: string | null
  abandonedAt: string | null
}
```

### `GrowthTask`

```ts type-equiv
/** Task has exactly one direct parent: another task or a goal. */
interface GrowthTask extends GrowthRecord, GrowthBounds {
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
```

### `GrowthTodoSource`

```ts type-equiv
/** System-generated origins are immutable on subsequent edits. */
type GrowthTodoSource = { kind: 'none' } | { kind: 'goal' | 'task' | 'habit' | 'repeat'; id: GrowthId }
```

### `GrowthTodo`

```ts type-equiv
/** One actionable occurrence; completed/missed recurring occurrences retain their own history. */
interface GrowthTodo extends GrowthRecord {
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
```

### `GrowthOrdinal`

```ts type-equiv
type GrowthOrdinal = 1 | 2 | 3 | 4 | 5 | -1 | -2
```

### `GrowthWeekday`

```ts type-equiv
type GrowthWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7
```

### `GrowthOrdinalWeek`

```ts type-equiv
type GrowthOrdinalWeek = { ordinalWeek: GrowthOrdinal; ordinalWeekdays: GrowthWeekday[] }
```

### `GrowthMonthlyRule`

```ts type-equiv
type GrowthMonthlyRule =
  | { monthlyType: 'day'; day: number }
  | { monthlyType: 'ordinalWeek'; ordinalWeek: GrowthOrdinalWeek }
  | {
    monthlyType: 'ordinalDay'
    ordinalDay: { ordinalDay: GrowthOrdinal; ordinalDayType: 'day' | 'workday' | 'restDay' }
  }
```

### `GrowthYearlyRule`

```ts type-equiv
type GrowthYearlyRule =
  | { yearlyType: 'month'; month: GrowthMonthlyRule & { month: number[] } }
  | { yearlyType: 'ordinalWeek'; ordinalWeek: GrowthOrdinalWeek }
```

### `GrowthRepeatMode`

```ts type-equiv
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
```

### `GrowthRepeatEnd`

```ts type-equiv
type GrowthRepeatEnd =
  | { repeatEndMode: 'forever' }
  | { repeatEndMode: 'forTimes'; repeatTimes: number }
  | { repeatEndMode: 'toDate'; repeatEndDate: string }
```

### `GrowthRepeatRule`

```ts type-equiv
/** JSON calendar rule; the owning parser validates fields, intervals, weekdays and termination. */
type GrowthRepeatRule = GrowthRepeatMode & GrowthRepeatEnd & { repeatStartDate: string }
```

### `GrowthSchedule`

```ts type-equiv
/** Rule cursor and total admitted occurrence count survive restart. */
interface GrowthSchedule {
  rule: GrowthRepeatRule
  currentDate: string
  occurrenceCount: number
}
```

### `GrowthHabit`

```ts type-equiv
/** Habit owns at most one current occurrence and its committed streak counters. */
interface GrowthHabit extends GrowthRecord {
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
```

### `GrowthRepeat`

```ts type-equiv
/** Independent repeating todo template, distinct from its settled occurrence history. */
interface GrowthRepeat extends GrowthRecord {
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
```

### `GrowthTime`

```ts type-equiv
/** Focus can stand alone or attach to exactly one task or todo. */
interface GrowthTime extends GrowthRecord {
  startAt: string
  endAt: string
  durationSeconds: number
  notes: string
  source: { kind: 'none' } | { kind: 'task' | 'todo'; id: GrowthId }
}
```

### `GrowthRecords`

```ts type-equiv
/** Collection-indexed record types used by typed persistence and consumers. */
interface GrowthRecords {
  goals: GrowthGoal
  tasks: GrowthTask
  todos: GrowthTodo
  habits: GrowthHabit
  repeats: GrowthRepeat
  times: GrowthTime
}
```

### `AgendaSettings`

```ts type-equiv
/** Calendar days of advance visibility. Null follows the occurrence's recurrence unit. */
interface AgendaSettings {
  todo: number
  repeat: number | null
  habit: number | null
}
```

### `GrowthSnapshot`

```ts type-equiv
/** Committed records; per-page filtering and hierarchical views derive from this snapshot. */
interface GrowthSnapshot {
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
```

### `GrowthGoalInput`

```ts type-equiv
/** Editable goal fields; omitted bounds inherit from its parent when created. */
interface GrowthGoalInput {
  name: string
  type: 'vision' | 'result'
  description?: string
  parentId?: GrowthId | null
  importance?: number
  difficulty?: number
  startAt?: string | null
  endAt?: string | null
}
```

### `GrowthTaskInput`

```ts type-equiv
/** Editable task fields with a single direct ownership selection. */
interface GrowthTaskInput {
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
```

### `GrowthTodoInput`

```ts type-equiv
/** Todo field edits never include lifecycle state. */
interface GrowthTodoInput {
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
```

### `GrowthHabitInput`

```ts type-equiv
/** Habits have a validated recurrence rule and may link to zero or more active goals. */
interface GrowthHabitInput {
  name: string
  description?: string
  goalIds: GrowthId[]
  rule: GrowthRepeatRule
  importance?: number
  difficulty?: number
  tags?: string[]
  reminder?: GrowthHabitReminder | null
}
```

### `GrowthRepeatInput`

```ts type-equiv
/** An independent repeating todo has one schedule and one current occurrence. */
interface GrowthRepeatInput extends Omit<GrowthTodoInput, 'planDate' | 'source'> {
  rule: GrowthRepeatRule
}
```

### `GrowthTimeInput`

```ts type-equiv
/** A reviewed focus record; recording time never completes its associated todo. */
type GrowthTimeInput = Omit<GrowthTime, keyof GrowthRecord>
```

### `GrowthDecomposeChild`

```ts type-equiv
/** Atomic decomposition entries accepted by the human reviewer. */
type GrowthDecomposeChild =
  | { kind: 'goal'; input: Omit<GrowthGoalInput, 'parentId'> }
  | { kind: 'task'; input: Omit<GrowthTaskInput, 'parentId' | 'goalId'> }
  | { kind: 'habit'; input: Omit<GrowthHabitInput, 'goalIds'> }
  | { kind: 'todo'; input: Omit<GrowthTodoInput, 'source'> }
```

### `GrowthCommand`

```ts type-equiv
/** Reviewed commands share one executor, receipt and transaction. */
type GrowthCommand =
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
```

### `GrowthFailure`

```ts type-equiv
/** Business refusals never commit a receipt or a partial mutation. */
type GrowthFailure =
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
```

### `GrowthReceipt`

```ts type-equiv
/** Successful atomic mutation or unchanged retry. */
interface GrowthReceipt {
  status: 'applied' | 'noop'
  resource: { uri: string; revision: number }
  output: { id: GrowthId; name?: string; createdIds?: GrowthId[]; affected?: number }
}
```

### `GrowthCommandResult`

```ts type-equiv
/** Business outcomes are distinct from unavailable storage. */
type GrowthCommandResult = GrowthReceipt | GrowthFailure
```

### `GrowthDomainEvent`

```ts type-equiv
/** Immutable facts committed with the record mutation and command receipt. */
interface GrowthDomainEvent {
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
```

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxtruenorthgrowth--truenorthgrowth"></a>

### `ctx.trueNorthGrowth` — `TrueNorthGrowth`

Every mutation, successful receipt and delivery fact commits through one database transaction.

```ts cordis-catalog
/**
 * Read one committed organizer snapshot with no domain mutations.
 * @returns validated active records; settled occurrence and focus history is retained.
 */
@Remote snapshot(): Promise<T.GrowthSnapshot>

/**
 * Follow committed organizer state until cancellation or plugin disposal.
 * @param signal - Caller-owned stream cancellation.
 * @returns an initial snapshot and later successful command snapshots.
 */
@Remote({ mode: 'stream' }) async *watch(signal: AbortSignal): AsyncIterable<T.GrowthSnapshot>

/**
 * Read a committed command receipt without executing or changing its domain operation.
 * @param commandId - Exact identity persisted by the original user confirmation.
 * @returns its validated durable receipt, or null when no successful receipt committed.
 */
@Remote receipt(commandId: T.GrowthCommandId): Promise<T.GrowthReceipt | null>

/**
 * Apply a user-confirmed operation with its exact retry identity.
 * Deleting an open repeat occurrence advances its schedule in the same transaction.
 * Deleting its template detaches the pending todo without changing its identity or status.
 * @param command - Reviewed mutation and expected record revisions.
 * @param commandId - Nonempty identity reused only for the unchanged command.
 * @returns an atomic receipt, unchanged replay or correctable domain refusal.
 * @throws A storage error when the outcome cannot be acknowledged; retry the identical command identity.
 */
@Remote execute(command: T.GrowthCommand, commandId: T.GrowthCommandId): Promise<T.GrowthCommandResult>

/**
 * Observe committed changes without reading or mirroring domain records.
 * @param listener - Coalescing callback; exceptions are reported without changing committed outcomes or starving other listeners.
 * @returns a disposer removed by its consumer before releasing a delivery worker.
 */
observeChanges(listener: () => void): () => void

/**
 * Read pending immutable facts without acknowledging or redelivering them implicitly.
 * @returns a bounded batch in commit order, retaining original event identities.
 */
pendingEvents(): Promise<T.GrowthDomainEvent[]>

/**
 * Acknowledge facts only after their consumer has durably accepted them.
 * @param ids - Original identities from a successful pending batch.
 * @returns completion; repeated acknowledgement is harmless.
 */
acknowledgeEvents(ids: readonly T.GrowthEventId[]): Promise<void>

/**
 * Read a bounded batch of due facts without implicitly acknowledging external delivery.
 * @returns original slot identities; unknown send outcomes retry these same ids.
 */
pendingNotifications(): Promise<T.GrowthNotification[]>

/**
 * Acknowledge only facts a notification adapter durably accepted.
 * @param ids - Original pending identities; repetition is harmless and never removes slot deduplication.
 * @returns completion; user dismissal and in-app visibility remain separate.
 */
acknowledgeNotifications(ids: readonly T.GrowthNotificationId[]): Promise<void>
```

Source: [`packages/true-north/true-north-growth/src/index.ts`](../../packages/true-north/true-north-growth/src/index.ts)
<!-- END GENERATED cordis-surface -->
