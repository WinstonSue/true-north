/** Original reminder slots with preference CAS, immutable due facts and separate delivery acknowledgement. */
import { weeklyProgress, weeklyTimes } from './weekly.ts'
import { createHash } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import { z } from 'zod'
import type { EntityManager } from 'typeorm'
import { growthNotificationSchema, growthRecordSchema, growthSettingsSchema } from './database.ts'
import type { GrowthNotificationRow } from './database.ts'
import { decodeGrowthRecord } from './schema.ts'
import { GrowthDecision, rejectGrowth } from './decision.ts'
import type { GrowthMutation } from './mutation.ts'
import type * as G from './types.ts'

const slot = z.string().regex(/^(?:(?:[01]\d|2[0-3]):[0-5]\d|planStart)$/u)
const days = z.number().int().nonnegative()
const agendaSchema = z.strictObject({ todo: days, repeat: days.nullable(), habit: days.nullable() })

/**
 * Read visibility independently of reminder settings.
 * @param manager - Admitted SQLite reader.
 * @returns The saved preferences or revision zero for an existing installation.
 */
export async function readAgenda(manager: EntityManager): Promise<G.GrowthSnapshot['agendaSettings']> {
  const row = await manager.getRepository(growthSettingsSchema).findOneBy({ id: 'agenda' })
  return {
    revision: row?.revision ?? 0,
    settings: row ? agendaSchema.parse(JSON.parse(row.payload)) : { todo: 3, repeat: null, habit: null },
  }
}
const settingsSchema = z
  .object({
    todo: z.object({ overdueTimes: z.array(slot), todayTimes: z.array(slot) }).strict(),
    task: z.object({ overdueTimes: z.array(slot), currentTimes: z.array(slot) }).strict(),
    habit: z.object({ times: z.array(slot) }).strict(),
  })
  .strict()
const notificationSchema = z
  .object({
    id: z.string(),
    kind: z.enum(['todo', 'task', 'habit']),
    entityId: z.string(),
    title: z.string(),
    resource: z.object({ uri: z.string(), revision: z.string().regex(/^[1-9]\d*$/u) }).strict(),
    slotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
    slotTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u),
    occurredAt: z.iso.datetime({ offset: true }),
    cycleTodoId: z.string().optional(),
  })
  .strict()
type DueRecords = Pick<G.GrowthSnapshot, 'todos' | 'tasks' | 'habits'>
type Maintenance = Extract<G.GrowthCommand, { kind: 'updateReminders' | 'updateAgenda' | 'syncDue' }>
interface DigestCandidate {
  readonly entityId: G.GrowthId
  readonly title: string
  readonly revision: number
  readonly sortKey: string
  readonly cycleTodoId?: G.GrowthId
}
interface DigestBucket {
  readonly date: string
  readonly time: string
  readonly items: DigestCandidate[]
}

const DIGEST_MAX_PREVIEW = 3
const DIGEST_MAX_LABEL = 40
const DIGEST_ENTITY_ID: Record<G.GrowthNotification['kind'], G.GrowthId> = {
  todo: brandString<G.GrowthId>('digest-todo'),
  task: brandString<G.GrowthId>('digest-task'),
  habit: brandString<G.GrowthId>('digest-habit'),
}
const DIGEST_COLLECTION: Record<G.GrowthNotification['kind'], 'todos' | 'tasks' | 'habits'> = {
  todo: 'todos',
  task: 'tasks',
  habit: 'habits',
}

function clipDigestLabel(value: string): string {
  const chars = Array.from(value)
  return chars.length <= DIGEST_MAX_LABEL ? value : `${chars.slice(0, DIGEST_MAX_LABEL - 1).join('')}…`
}
function formatDigestTitle(labels: readonly string[]): string {
  const preview = labels.slice(0, DIGEST_MAX_PREVIEW).map(clipDigestLabel).join(' · ')
  const rest = labels.length - DIGEST_MAX_PREVIEW
  return rest > 0 ? `${preview} (+${String(rest)})` : preview
}
function latestElapsedSlot(
  date: string,
  tokens: readonly string[],
  now: { date: string; time: string },
  planStart = '08:00',
): string | null {
  if (date > now.date) return null
  let latest: string | null = null
  for (const token of tokens) {
    const time = token === 'planStart' ? planStart : token
    if (date === now.date && time > now.time) continue
    if (latest === null || time > latest) latest = time
  }
  return latest
}

/**
 * Return fresh copies of the original product defaults.
 * @returns editable settings; empty override arrays explicitly disable their slots.
 */
export function defaultGrowthReminders(): G.GrowthReminderSettings {
  return {
    todo: { overdueTimes: ['08:00', '21:00'], todayTimes: ['planStart', '21:00'] },
    task: { overdueTimes: ['08:00', '21:00'], currentTimes: ['planStart'] },
    habit: { times: ['21:00'] },
  }
}

/**
 * Read explicit preferences without materializing defaults as a write.
 * @param manager - Admitted SQLite reader or receipt transaction.
 * @returns revision zero defaults or the separately versioned preference document.
 */
export async function readGrowthReminders(manager: EntityManager): Promise<G.GrowthReminderState> {
  const row = await manager.getRepository(growthSettingsSchema).findOneBy({ id: 'reminders' })
  return {
    revision: row?.revision ?? 0,
    settings: row ? settingsSchema.parse(JSON.parse(row.payload)) : defaultGrowthReminders(),
  }
}

/**
 * Resolve calendar values without depending on the Host process timezone.
 * @param instant - Fixed scheduling admission instant.
 * @param timeZone - IANA calendar timezone.
 * @returns local YYYY-MM-DD and HH:mm using a 24-hour clock.
 */
export function growthCalendar(instant: string, timeZone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(instant))
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]))
  return { date: [values.year, values.month, values.day].join('-'), time: [values.hour, values.minute].join(':') }
}
function identity(kind: string, id: string, date: string, time: string): G.GrowthNotificationId {
  return brandString<G.GrowthNotificationId>(
    createHash('sha256')
      .update(JSON.stringify([kind, id, date, time]))
      .digest('hex'),
  )
}
function decoded(row: GrowthNotificationRow): G.GrowthNotification {
  const { cycleTodoId, ...value } = notificationSchema.parse(JSON.parse(row.payload))
  if (
    value.id !== row.id ||
    value.kind !== row.kind ||
    value.entityId !== row.entityId ||
    value.slotDate !== row.slotDate ||
    value.slotTime !== row.slotTime ||
    value.id !== identity(value.kind, value.entityId, value.slotDate, value.slotTime)
  )
    throw new Error('Growth reminder identity differs from its persisted slot.')
  return {
    ...value,
    id: brandString<G.GrowthNotificationId>(value.id),
    entityId: brandString<G.GrowthId>(value.entityId),
    ...(cycleTodoId === undefined ? {} : { cycleTodoId: brandString<G.GrowthId>(cycleTodoId) }),
  }
}
async function records(manager: EntityManager): Promise<DueRecords> {
  const result: DueRecords = { todos: [], tasks: [], habits: [] }
  for (const row of await manager.getRepository(growthRecordSchema).find({ where: { deleted: false } })) {
    if (row.collection === 'todos') result.todos.push(decodeGrowthRecord('todos', JSON.parse(row.payload)))
    else if (row.collection === 'tasks') result.tasks.push(decodeGrowthRecord('tasks', JSON.parse(row.payload)))
    else if (row.collection === 'habits') result.habits.push(decodeGrowthRecord('habits', JSON.parse(row.payload)))
  }
  return result
}
function active(value: G.GrowthNotification, snapshot: DueRecords, timeZone: string): boolean {
  if (value.kind === 'todo' && value.entityId === DIGEST_ENTITY_ID.todo)
    return snapshot.todos.some((todo) => {
      if (todo.status !== 'todo' || todo.planDate > value.slotDate || todo.reminder !== null) return false
      if (todo.source.kind === 'habit') {
        if (todo.planDate === value.slotDate) return false
        const habitId = todo.source.id
        const habit = snapshot.habits.find(item => item.id === habitId)
        return habit?.status !== 'paused' && habit?.status !== 'abandoned'
      }
      return true
    })
  if (value.kind === 'todo' && value.entityId.startsWith('overdue-'))
    return snapshot.todos.some(todo => todo.source.kind !== 'none' && todo.status === 'todo' &&
      todo.planDate < value.slotDate && value.entityId === `overdue-${todo.source.kind}-${todo.source.id}`)
  if (value.kind === 'todo')
    return snapshot.todos.some(
      todo => todo.id === value.entityId && todo.status === 'todo' && todo.source.kind !== 'habit',
    )
  if (value.kind === 'task' && value.entityId === DIGEST_ENTITY_ID.task)
    return snapshot.tasks.some(
      task => (task.status === 'todo' || task.status === 'doing') && task.reminder === null,
    )
  if (value.kind === 'task')
    return snapshot.tasks.some(
      task => task.id === value.entityId && (task.status === 'todo' || task.status === 'doing'),
    )
  if (value.entityId === DIGEST_ENTITY_ID.habit)
    return snapshot.habits.some((habit) => {
      if (habit.status !== 'active' || habit.reminder !== null) return false
      if (habit.schedule.rule.repeatMode === 'weeklyGoal')
        return Boolean(weeklyProgress(habit, snapshot.todos, value.slotDate, timeZone)?.due)
      return snapshot.todos.some(
        todo => todo.id === habit.cycleTodoId && todo.status === 'todo' && todo.planDate === value.slotDate,
      )
    })
  const owner = snapshot.habits.find(h => h.id === value.entityId)
  if (owner?.schedule.rule.repeatMode === 'weeklyGoal') {
    const today = growthCalendar(new Date().toISOString(), timeZone).date
    return !value.cycleTodoId && today === value.slotDate && !!weeklyProgress(owner, snapshot.todos, today, timeZone)?.due
  }
  return snapshot.habits.some(
    habit =>
      habit.id === value.entityId &&
      habit.status === 'active' &&
      habit.cycleTodoId === value.cycleTodoId &&
      snapshot.todos.some(todo => todo.id === habit.cycleTodoId && todo.status === 'todo'),
  )
}

/**
 * Select the newest undismissed active slot per resource without acknowledging external delivery.
 * @param manager - Admitted SQLite reader.
 * @param snapshot - Committed domain records from the same operation.
 * @param timeZone - Business calendar zone for weekly alert eligibility.
 * @returns current reminder inbox entries with their immutable identities.
 */
export async function visibleGrowthNotifications(
  manager: EntityManager,
  snapshot: DueRecords,
  timeZone = 'UTC',
): Promise<G.GrowthNotification[]> {
  const rows = await manager
      .getRepository(growthNotificationSchema)
      .find({ where: { dismissed: false }, order: { slotDate: 'DESC', slotTime: 'DESC', id: 'ASC' } }),
    latest = new Map<string, G.GrowthNotification>()
  for (const row of rows) {
    const value = decoded(row),
      key = `${value.kind}/${value.entityId}`
    if (!latest.has(key) && active(value, snapshot, timeZone)) latest.set(key, value)
  }
  return [...latest.values()]
}

/**
 * Read original facts for external delivery and retire obsolete facts without sending them.
 * @param manager - Admitted transaction for consistent retirement and selection.
 * @param limit - Maximum facts inspected and returned in one call.
 * @param timeZone - Business calendar zone for weekly alert eligibility.
 * @returns bounded stable-id delivery batch; unknown send results retain these identities.
 */
export async function pendingGrowthNotifications(
  manager: EntityManager,
  limit: number,
  timeZone = 'UTC',
): Promise<G.GrowthNotification[]> {
  const repository = manager.getRepository(growthNotificationSchema),
    snapshot = await records(manager)
  const rows = await repository.find({
      where: { delivered: false },
      order: { slotDate: 'ASC', slotTime: 'ASC', id: 'ASC' },
      take: limit,
    }),
    result: G.GrowthNotification[] = []
  for (const row of rows) {
    const value = decoded(row)
    if (!row.dismissed && active(value, snapshot, timeZone)) result.push(value)
    else await repository.update({ id: row.id }, { delivered: true })
  }
  return result
}

/**
 * Apply an explicit preference edit, dismissal or fixed-time due admission inside its receipt transaction.
 * @param manager - Receipt-owned SQLite transaction.
 * @param command - Reviewed preferences, reminder identity or scheduling instant.
 * @param commandId - Stable retry identity retained after uncertainty.
 * @param mutation - Transaction-owned occurrence writer that captures unresolved cycles.
 * @returns atomic receipt; domain refusals unwind all settlement, queue and preference writes.
 */
export async function applyGrowthMaintenance(
  manager: EntityManager,
  command: Maintenance,
  commandId: G.GrowthCommandId,
  mutation: GrowthMutation,
): Promise<G.GrowthReceipt> {
  if (command.kind !== 'syncDue') {
    const agenda = command.kind === 'updateAgenda'
    const id = agenda ? 'agenda' : 'reminders'
    const parsed = (agenda ? agendaSchema : settingsSchema).safeParse(command.input)
    if (!parsed.success) rejectGrowth('invalidInput', parsed.error.message)
    const current = await (agenda ? readAgenda(manager) : readGrowthReminders(manager))
    if (current.revision !== command.expectedRevision)
      throw new GrowthDecision({
        status: 'conflict',
        expectedRevision: command.expectedRevision,
        actualRevision: current.revision,
      })
    const revision = current.revision + 1
    await manager
      .getRepository(growthSettingsSchema)
      .save({ id, revision, payload: JSON.stringify(parsed.data) })
    return {
      status: 'applied',
      resource: { uri: `tn://growth/settings/${id}`, revision },
      output: { id: brandString<G.GrowthId>(id) },
    }
  }
  const repository = manager.getRepository(growthNotificationSchema)
  if (!z.iso.datetime({ offset: true }).safeParse(command.now).success)
    rejectGrowth('invalidInput', 'Use a fixed ISO scheduling instant with a timezone offset.')
  let now: { date: string; time: string }
  try {
    now = growthCalendar(command.now, command.timeZone)
  } catch (_error) {
    rejectGrowth('invalidInput', 'Choose a supported IANA calendar timezone.')
  }
  const settled = await mutation.apply({
    kind: 'settleOverdue',
    today: now.date,
  })
  const snapshot = await records(manager),
    defaults = (await readGrowthReminders(manager)).settings
  let queued = 0
  const enqueueOne = async (
    kind: G.GrowthNotification['kind'],
    entityId: G.GrowthId,
    title: string,
    revision: number,
    date: string,
    time: string,
    cycleTodoId?: G.GrowthId,
  ) => {
    const id = identity(kind, entityId, date, time)
    if (await repository.findOneBy({ id })) return
    const value: G.GrowthNotification = {
      id,
      kind,
      entityId,
      title,
      resource: {
        uri: `tn://growth/${DIGEST_COLLECTION[kind]}/${entityId}`,
        revision: String(revision),
      },
      slotDate: date,
      slotTime: time,
      occurredAt: command.now,
      ...(cycleTodoId ? { cycleTodoId } : {}),
    }
    await repository.insert({
      id,
      kind,
      entityId,
      slotDate: date,
      slotTime: time,
      payload: JSON.stringify(value),
      delivered: false,
      dismissed: false,
    })
    queued++
  }
  const addBucket = (
    buckets: Map<string, DigestBucket>,
    date: string,
    time: string,
    candidate: DigestCandidate,
  ) => {
    const key = `${date}\0${time}`
    const existing = buckets.get(key)
    if (existing) existing.items.push(candidate)
    else buckets.set(key, { date, time, items: [candidate] })
  }
  const flushBuckets = async (kind: G.GrowthNotification['kind'], buckets: Map<string, DigestBucket>) => {
    const digestId = DIGEST_ENTITY_ID[kind]
    const ordered = [...buckets.values()].sort(
      (left, right) => left.date.localeCompare(right.date) || left.time.localeCompare(right.time),
    )
    for (const bucket of ordered) {
      // Once a digest has fired for this slot, keep it closed so completing one item never re-notifies the rest.
      if (await repository.findOneBy({ id: identity(kind, digestId, bucket.date, bucket.time) })) continue
      const remaining: DigestCandidate[] = []
      for (const candidate of bucket.items) {
        if (await repository.findOneBy({ id: identity(kind, candidate.entityId, bucket.date, bucket.time) })) continue
        remaining.push(candidate)
      }
      const [first] = remaining
      if (!first) continue
      if (remaining.length === 1) {
        await enqueueOne(kind, first.entityId, first.title, first.revision, bucket.date, bucket.time, first.cycleTodoId)
        continue
      }
      remaining.sort((left, right) => left.sortKey.localeCompare(right.sortKey))
      await enqueueOne(kind, digestId, formatDigestTitle(remaining.map(item => item.title)), 1, bucket.date, bucket.time)
    }
  }
  const todoBuckets = new Map<string, DigestBucket>()
  const groups = new Map<string, [G.GrowthTodo, ...G.GrowthTodo[]]>()
  for (const todo of snapshot.todos) {
    if (todo.status !== 'todo') continue
    if (todo.planDate < now.date && (todo.source.kind === 'habit' || todo.source.kind === 'repeat')) {
      const key = `overdue-${todo.source.kind}-${todo.source.id}`
      const group = groups.get(key)
      if (group) group.push(todo)
      else groups.set(key, [todo])
      continue
    }
    if (todo.source.kind === 'habit') continue
    if (todo.reminder?.beforeEndMinutes) {
      // Todo deadlines are local wall-clock values, independent of the host timezone.
      const end = todo.planDate + 'T' + todo.planEndTime
      const due = new Date(Date.parse(end + ':00Z') - todo.reminder.beforeEndMinutes * 60000).toISOString()
      const slot = now.date + 'T' + now.time < end ? latestElapsedSlot(due.slice(0, 10), [due.slice(11, 16)], now) : null
      if (slot) await enqueueOne('todo', todo.id, todo.name, todo.revision, due.slice(0, 10), slot)
    }
    if (todo.planDate > now.date) continue
    const rule = todo.reminder ?? defaults.todo
    const slot = latestElapsedSlot(
      now.date,
      todo.planDate < now.date ? rule.overdueTimes : rule.todayTimes,
      now,
      todo.planStartTime,
    )
    if (!slot) continue
    if (todo.reminder !== null) {
      await enqueueOne('todo', todo.id, todo.name, todo.revision, now.date, slot)
      continue
    }
    addBucket(todoBuckets, now.date, slot, {
      entityId: todo.id,
      title: todo.name,
      revision: todo.revision,
      sortKey: `${todo.planDate}\0${todo.planStartTime}\0${todo.name}\0${todo.id}`,
    })
  }
  for (const [key, group] of groups) {
    const [first] = group
    const source = first.source
    const habit = source.kind === 'habit' ? snapshot.habits.find(item => item.id === source.id) : undefined
    if (habit?.status === 'paused' || habit?.status === 'abandoned') continue
    const times: string[] = []
    for (const todo of group) {
      const slots = (todo.reminder ?? defaults.todo).overdueTimes
      for (const time of slots) times.push(time === 'planStart' ? todo.planStartTime : time)
    }
    const slot = latestElapsedSlot(now.date, times, now)
    if (!slot) continue
    const entityId = brandString<G.GrowthId>(key)
    const title = `${first.name} × ${group.length}`
    if (group.every(todo => todo.reminder === null)) {
      addBucket(todoBuckets, now.date, slot, {
        entityId,
        title,
        revision: first.revision,
        sortKey: `${first.planDate}\0${first.planStartTime}\0${first.name}\0${key}`,
      })
      continue
    }
    await enqueueOne('todo', entityId, title, first.revision, now.date, slot)
  }
  await flushBuckets('todo', todoBuckets)
  const taskBuckets = new Map<string, DigestBucket>()
  for (const task of snapshot.tasks) {
    if (task.status !== 'todo' && task.status !== 'doing') continue
    const rule = task.reminder ?? defaults.task
    if (task.endAt && rule.beforeEndMinutes && Date.parse(task.endAt) > Date.parse(command.now)) {
      const due = growthCalendar(new Date(Date.parse(task.endAt) - rule.beforeEndMinutes * 60000).toISOString(), command.timeZone)
      const slot = latestElapsedSlot(due.date, [due.time], now)
      if (slot) await enqueueOne('task', task.id, task.name, task.revision, due.date, slot)
    }
    let date: string | null = null
    let slot: string | null = null
    if (task.endAt && new Date(task.endAt).getTime() < new Date(command.now).getTime()) {
      const end = growthCalendar(task.endAt, command.timeZone)
      date = now.date
      slot = latestElapsedSlot(
        now.date,
        rule.overdueTimes.filter(time => end.date < now.date || (time === 'planStart' ? '08:00' : time) >= end.time),
        now,
      )
    } else if (task.startAt && new Date(task.startAt).getTime() <= new Date(command.now).getTime()) {
      const start = growthCalendar(task.startAt, command.timeZone)
      date = start.date
      slot = latestElapsedSlot(start.date, rule.currentTimes, now, start.time)
    }
    if (!date || !slot) continue
    if (task.reminder !== null) {
      await enqueueOne('task', task.id, task.name, task.revision, date, slot)
      continue
    }
    addBucket(taskBuckets, date, slot, {
      entityId: task.id,
      title: task.name,
      revision: task.revision,
      sortKey: `${date}\0${slot}\0${task.name}\0${task.id}`,
    })
  }
  await flushBuckets('task', taskBuckets)
  const habitBuckets = new Map<string, DigestBucket>()
  for (const habit of snapshot.habits) {
    const progress = weeklyProgress(habit, snapshot.todos, now.date, command.timeZone)
    if (progress) {
      if (!progress.due || await repository.findOneBy({ kind: 'habit', entityId: habit.id, slotDate: now.date })) continue
      const slot = latestElapsedSlot(now.date, weeklyTimes((habit.reminder ?? defaults.habit).times), now)
      if (!slot) continue
      if (habit.reminder !== null) {
        await enqueueOne('habit', habit.id, habit.name, habit.revision, now.date, slot)
        continue
      }
      addBucket(habitBuckets, now.date, slot, {
        entityId: habit.id,
        title: habit.name,
        revision: habit.revision,
        sortKey: `${now.date}\0${slot}\0${habit.name}\0${habit.id}`,
      })
      continue
    }
    const todo = snapshot.todos.find(todo => todo.id === habit.cycleTodoId)
    if (habit.status !== 'active' || todo?.status !== 'todo' || todo.planDate !== now.date) continue
    const slot = latestElapsedSlot(now.date, (habit.reminder ?? defaults.habit).times, now)
    if (!slot) continue
    if (habit.reminder !== null) {
      await enqueueOne('habit', habit.id, habit.name, habit.revision, now.date, slot, todo.id)
      continue
    }
    addBucket(habitBuckets, now.date, slot, {
      entityId: habit.id,
      title: habit.name,
      revision: habit.revision,
      sortKey: `${now.date}\0${slot}\0${habit.name}\0${habit.id}`,
      cycleTodoId: todo.id,
    })
  }
  await flushBuckets('habit', habitBuckets)
  const affected = (settled.output.affected ?? 0) + queued
  return {
    status: affected > 0 ? 'applied' : 'noop',
    resource: { uri: `tn://growth/maintenance/${commandId}`, revision: 1 },
    output: { id: brandString<G.GrowthId>(commandId), affected },
  }
}
