/** Pure bounds, recurrence schedule, receipt, and domain-event builders for Growth mutations. */
import { createHash } from 'node:crypto'
import dayjs from 'dayjs'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { rejectGrowth } from './decision.ts'
import { calculateNextDate } from './recurrence/next.ts'
import { parseRepeatRule } from './recurrence/parser.ts'
import { isValidDate } from './recurrence/valid.ts'
import { decodeGrowthRecord } from './schema.ts'
import type * as T from './types.ts'

/**
 * Build a stable fact identity from committed command and entity versions.
 * @param commandId - Immutable command retry identity.
 * @param collection - Owning record collection.
 * @param id - Changed record identity.
 * @param revision - Committed record version.
 * @returns an identity unchanged by delivery retries.
 */
export function growthEventIdentity(
  commandId: T.GrowthCommandId,
  collection: T.GrowthCollection,
  id: T.GrowthId,
  revision: number,
): T.GrowthEventId {
  return brandString<T.GrowthEventId>(
    createHash('sha256')
      .update(JSON.stringify([commandId, collection, id, revision]))
      .digest('hex'),
  )
}

/**
 * Construct a committed Growth receipt for one mutated record.
 * @param collection - Record collection.
 * @param row - Post-mutation record snapshot.
 * @returns applied receipt pointing at `tn://growth/<collection>/<id>`.
 */
export function growthReceiptFor<K extends T.GrowthCollection>(
  collection: K,
  row: T.GrowthRecords[K],
): T.GrowthReceipt {
  return {
    status: 'applied',
    resource: { uri: `tn://growth/${collection}/${row.id}`, revision: row.revision },
    output: { id: row.id, ...('name' in row ? { name: row.name } : {}) },
  }
}

/**
 * Build the outbox domain event for a persisted Growth record write.
 * @param commandId - Owning command identity.
 * @param collection - Record collection.
 * @param value - Post-mutation record snapshot.
 * @param previousPayload - Prior serialized payload when updating an existing row.
 * @param deleted - Whether this write soft-deleted the record.
 * @param occurredAt - ISO timestamp associated with the event.
 * @returns immutable Growth domain event.
 */
export function createGrowthDomainEvent<K extends T.GrowthCollection>(
  commandId: T.GrowthCommandId,
  collection: K,
  value: T.GrowthRecords[K],
  previousPayload: string | undefined,
  deleted: boolean,
  occurredAt: string,
): T.GrowthDomainEvent {
  const kinds = {
    todos: 'todoUpdated',
    goals: 'goalChanged',
    tasks: 'taskChanged',
    habits: 'habitChanged',
    repeats: 'repeatChanged',
    times: 'timeChanged',
  } as const
  let kind: T.GrowthDomainEvent['kind']
  if (collection === 'todos') {
    const todo = value as T.GrowthTodo
    const previousStatus = previousPayload ? decodeGrowthRecord('todos', JSON.parse(previousPayload)).status : undefined
    kind = deleted
      ? 'todoDeleted'
      : value.revision === 1
        ? 'todoCreated'
        : todo.status === 'done' && previousStatus !== 'done'
          ? 'todoCompleted'
          : 'todoUpdated'
  } else kind = kinds[collection]
  const record: T.GrowthRecords[T.GrowthCollection] = value
  return {
    id: growthEventIdentity(commandId, collection, value.id, value.revision),
    commandId,
    collection,
    recordId: value.id,
    revision: value.revision,
    kind,
    title: 'name' in record ? record.name : record.notes,
    resource: { uri: `tn://growth/${collection}/${value.id}`, revision: String(value.revision) },
    occurredAt,
    values: JSON.parse(JSON.stringify(value)) as Record<string, JsonValue>,
  }
}

/**
 * Normalize priority and planned-date bounds with optional parent inheritance.
 * @param input - Partial bounds supplied by a create or update input.
 * @param parent - Optional parent bounds supplying inherited defaults.
 * @returns validated normalized bounds.
 */
export function normalizeGrowthBounds(
  input: Partial<T.GrowthBounds>,
  parent?: T.GrowthBounds,
): T.GrowthBounds {
  const normalized = (value: string | null | undefined): string | null => {
    if (value == null) return null
    const date = new Date(value)
    if (!Number.isFinite(date.getTime())) rejectGrowth('invalidInput', 'Use a valid date for the planned range.')
    return date.toISOString()
  }
  return {
    name: input.name?.trim() ?? '',
    description: input.description ?? '',
    importance: input.importance ?? parent?.importance ?? 3,
    difficulty: input.difficulty ?? parent?.difficulty ?? 2,
    startAt: normalized(input.startAt === undefined ? parent?.startAt : input.startAt),
    endAt: normalized(input.endAt === undefined ? parent?.endAt : input.endAt),
  }
}

/**
 * Reject bounds whose planned range is inverted or exceeds parent priority/date constraints.
 * @param child - Record bounds being validated.
 * @param parent - Optional enclosing parent bounds.
 */
export function assertWithinGrowthBounds(child: T.GrowthBounds, parent?: T.GrowthBounds): void {
  if (child.startAt && child.endAt && child.startAt > child.endAt)
    rejectGrowth('parentBounds', 'Planned end must not precede its start.')
  if (!parent) return
  if (child.importance > parent.importance || child.difficulty > parent.difficulty)
    rejectGrowth('parentBounds', 'Child importance and difficulty must not exceed their parent.')
  if (
    (parent.startAt && child.startAt && child.startAt < parent.startAt) ||
    (parent.endAt && child.endAt && child.endAt > parent.endAt)
  )
    rejectGrowth('parentBounds', 'Child planned dates must stay within their parent range.')
}

/**
 * Parse a recurrence rule and resolve its current occurrence cursor.
 * @param rule - User-supplied recurrence rule.
 * @param currentDate - Optional existing cursor date preserved across edits.
 * @param occurrenceCount - Completed or generated occurrence counter.
 * @returns normalized Growth schedule.
 */
export function buildGrowthSchedule(
  rule: T.GrowthRepeatRule,
  currentDate?: string,
  occurrenceCount = 0,
): T.GrowthSchedule {
  const parsed = parseRepeatRule(rule)
  if (!parsed.ok) rejectGrowth('invalidRepeat', parsed.issues.map(issue => issue.message).join(' '))
  let selected = currentDate && currentDate >= rule.repeatStartDate ? currentDate : rule.repeatStartDate
  if (rule.repeatMode !== 'none') {
    const valid = isValidDate(dayjs(selected), parsed.value)
    if (!valid.ok) rejectGrowth('invalidRepeat', valid.issues.map(issue => issue.message).join(' '))
    if (!valid.value) {
      const next = calculateNextDate(dayjs(selected).subtract(1, 'day'), parsed.value)
      if (!next.ok || !next.value) rejectGrowth('invalidRepeat', 'The recurrence has no valid first occurrence.')
      selected = next.value.format('YYYY-MM-DD')
    }
  }
  if (rule.repeatEndMode === 'toDate' && selected > rule.repeatEndDate)
    rejectGrowth('invalidRepeat', 'The occurrence is later than the recurrence end date.')
  return { rule: parsed.value, currentDate: selected, occurrenceCount }
}

/**
 * Advance a schedule cursor to its next valid date if recurrence end conditions allow.
 * @param schedule - Mutable schedule whose `currentDate` advances in place.
 * @returns `true` when another occurrence exists; `false` when the recurrence has ended.
 */
export function advanceGrowthSchedule(schedule: T.GrowthSchedule): boolean {
  const rule = schedule.rule
  if (rule.repeatEndMode === 'forTimes' && schedule.occurrenceCount >= rule.repeatTimes) return false
  if (rule.repeatEndMode === 'toDate' && schedule.currentDate >= rule.repeatEndDate) return false
  const next = calculateNextDate(dayjs(schedule.currentDate), rule)
  if (!next.ok) rejectGrowth('invalidRepeat', next.issues.map(issue => issue.message).join(' '))
  if (!next.value) return false
  const selected = next.value.format('YYYY-MM-DD')
  if (selected <= schedule.currentDate) rejectGrowth('invalidRepeat', 'A recurrence must advance its date cursor.')
  if (rule.repeatEndMode === 'toDate' && selected > rule.repeatEndDate) return false
  schedule.currentDate = selected
  return true
}
