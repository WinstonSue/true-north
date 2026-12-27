/** Strict decoding of stored Growth records and independently owned recurrence rules. */
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { parseGrowthRepeatRule as parseRepeatRule } from './repeat.ts'
import type { GrowthCollection, GrowthId, GrowthRecords } from './types.ts'

const id = z
  .string()
  .min(1)
  .transform(value => brandString<GrowthId>(value))
const priority = z.number().int().min(1).max(5)
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
const reminderTime = z.union([time, z.literal('planStart')])
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`)
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
  })
const instant = z.iso.datetime({ offset: true })
const base = { id, revision: z.number().int().positive(), createdAt: instant, updatedAt: instant }
const bounds = {
  name: z.string().trim().min(1),
  description: z.string(),
  importance: priority,
  difficulty: priority,
  startAt: instant.nullable(),
  endAt: instant.nullable(),
}
const status = z.enum(['todo', 'doing', 'done', 'abandoned'])
function withDeadline<T extends { beforeEndMinutes?: number | undefined }>({ beforeEndMinutes, ...slots }: T) {
  return beforeEndMinutes === undefined ? slots : { ...slots, beforeEndMinutes }
}
const deadlineSlots = {
  beforeEndMinutes: z.number().int().positive().max(525600).optional(),
  overdueTimes: z.array(reminderTime),
}
const todoReminder = z.object({ ...deadlineSlots, todayTimes: z.array(reminderTime) }).strict().transform(withDeadline)
const taskReminder = z.object({ ...deadlineSlots, currentTimes: z.array(reminderTime) }).strict().transform(withDeadline)
const habitReminder = z.object({ times: z.array(reminderTime) }).strict()
const recurrence = z.unknown().transform((value, context) => {
  const parsed = parseRepeatRule(value)
  if (parsed.ok) return parsed.value
  context.addIssue({
    code: 'custom',
    message: parsed.issues.map(issue => `${issue.path}: ${issue.message}`).join('; '),
  })
  return z.NEVER
})
const schedule = z
  .object({ rule: recurrence, currentDate: date, occurrenceCount: z.number().int().nonnegative() })
  .strict()
const source = z.union([
  z.object({ kind: z.literal('none') }).strict(),
  z.object({ kind: z.enum(['goal', 'task', 'habit', 'repeat']), id }).strict(),
])
const schemas: { [K in GrowthCollection]: z.ZodType<GrowthRecords[K]> } = {
  goals: z
    .object({
      ...base,
      ...bounds,
      type: z.enum(['vision', 'result']),
      parentId: id.nullable(),
      status,
      doneAt: instant.nullable(),
      abandonedAt: instant.nullable(),
    })
    .strict(),
  tasks: z
    .object({
      ...base,
      ...bounds,
      parentId: id.nullable(),
      goalId: id.nullable(),
      status,
      tags: z.array(z.string()),
      estimateSeconds: z.number().int().nonnegative().nullable(),
      urgency: priority.nullable(),
      doneAt: instant.nullable(),
      abandonedAt: instant.nullable(),
      reminder: taskReminder.nullable(),
    })
    .strict(),
  todos: z
    .object({
      ...base,
      name: z.string().trim().min(1),
      description: z.string(),
      status: z.enum(['todo', 'done', 'abandoned']),
      planDate: date,
      planStartTime: time,
      planEndTime: time,
      importance: priority.nullable(),
      urgency: priority.nullable(),
      source,
      doneAt: instant.nullable(),
      abandonedAt: instant.nullable(),
      reminder: todoReminder.nullable(),
    })
    .strict(),
  habits: z
    .object({
      ...base,
      name: z.string().trim().min(1),
      description: z.string(),
      importance: priority,
      difficulty: priority,
      tags: z.array(z.string()),
      goalIds: z.array(id),
      status: z.enum(['active', 'paused', 'completed', 'abandoned']),
      schedule,
      cycleTodoId: id.nullable(),
      currentStreak: z.number().int().nonnegative(),
      longestStreak: z.number().int().nonnegative(),
      completedCount: z.number().int().nonnegative(),
      doneAt: instant.nullable(),
      abandonedAt: instant.nullable(),
      reminder: habitReminder.nullable(),
    })
    .strict(),
  repeats: z
    .object({
      ...base,
      name: z.string().trim().min(1),
      description: z.string(),
      importance: priority.nullable(),
      urgency: priority.nullable(),
      planStartTime: time,
      planEndTime: time,
      status: z.enum(['active', 'ended', 'abandoned']),
      schedule,
      cycleTodoId: id.nullable(),
      abandonedAt: instant.nullable(),
      reminder: todoReminder.nullable(),
    })
    .strict(),
  times: z
    .object({
      ...base,
      startAt: instant,
      endAt: instant,
      durationSeconds: z.number().int().positive(),
      notes: z.string(),
      source: z.union([
        z.object({ kind: z.literal('none') }).strict(),
        z.object({ kind: z.enum(['task', 'todo']), id }).strict(),
      ]),
    })
    .strict(),
}

/**
 * Validate persisted JSON using its collection's complete record definition.
 * @param collection - Stored collection discriminator.
 * @param value - Parsed database JSON.
 * @returns a detached record with opaque identities and validated recurrence.
 */
export function decodeGrowthRecord<K extends GrowthCollection>(collection: K, value: unknown): GrowthRecords[K] {
  return schemas[collection].parse(value)
}

/**
 * Report field validity before a user-authored record enters a transaction.
 * @param collection - Expected record collection.
 * @param value - Complete candidate created by its owning command.
 * @returns whether its scalar fields and recurrence parse successfully.
 */
export function validGrowthRecord<K extends GrowthCollection>(collection: K, value: GrowthRecords[K]): boolean {
  return schemas[collection].safeParse(value).success
}
