/** JSON fields persisted for independent, editable Growth suggestions in the native Session. */
import { z } from 'zod'
import { parseGrowthRepeatRule as parseRepeatRule } from '@deepseek-ai/dsh-true-north-growth/recurrence'
import type { GrowthRepeatRule } from '@deepseek-ai/dsh-true-north-growth/types'

const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/u)
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`)
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
  }, 'Use a valid YYYY-MM-DD date.')
const habitRule = z.unknown().transform((value, context): GrowthRepeatRule => {
  const result = parseRepeatRule(value)
  if (result.ok) return result.value
  context.addIssue({ code: 'custom', message: result.issues.map(issue => issue.message).join(', ') })
  return z.NEVER
})
const priority = z.number().int().min(1).max(5)

/** A human-selected second stage keeps its own exact request identity and association CAS. */
export const todoWorkflowInput = z
  .object({
    definitionId: z.string().min(1).max(256).nullable(),
    expectedRevision: z.number().int().positive().nullable(),
    requestId: z.string().min(1).max(1000).optional(),
  })
  .strict()

/** Authored entries remain independent after one model call creates their review group. */
export const decompositionDraft = z
  .object({
    kind: z.enum(['goal', 'task', 'todo', 'habit']),
    rule: habitRule.optional(),
    title: z.string().trim().min(1),
    reason: z.string().default(''),
    impact: z.string().default(''),
    planned: date.optional(),
    importance: priority.optional(),
    difficulty: priority.optional(),
  })
  .strict()

/** Captured parent facts explain the proposal and retain the exact version authorized at confirmation. */
export const parentInput = z
  .object({
    kind: z.enum(['goal', 'task']),
    id: z.string().min(1),
    revision: z.number().int().positive(),
    name: z.string(),
    importance: priority,
    difficulty: priority,
    startAt: z.string().nullable(),
    endAt: z.string().nullable(),
    urgency: priority,
  })
  .strict()

/** Full per-item review state; shared context survives Session recovery without an auxiliary cache. */
export const decompositionInput = z
  .object({
    batchId: z.string().min(1),
    itemKey: z.string().min(1),
    requestHash: z.string().min(1),
    analysisSummary: z.string(),
    parent: parentInput,
    kind: z.enum(['goal', 'task', 'todo', 'habit']),
    rule: habitRule.optional(),
    title: z.string().trim().min(1),
    reason: z.string(),
    impact: z.string(),
    planned: date,
    importance: priority,
    difficulty: priority,
    workflow: todoWorkflowInput.optional(),
  })
  .strict()
  .refine(value => value.kind === 'habit' ? !!value.rule && value.rule.repeatMode !== 'none' && value.rule.repeatStartDate === value.planned : !value.rule,
    'Supply an explicit recurring rule for each habit only.')
  .refine(
    value => value.kind === 'todo' || value.workflow === undefined,
    'Only todo suggestions can select a completion workflow.',
  )

/** A reminder remains a todo suggestion until the user explicitly confirms it. */
export const todoInput = z
  .object({
    title: z.string().trim().min(1),
    planned: date,
    plannedTime: z
      .string()
      .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u)
      .default('09:00'),
    note: z.string().default(''),
    workflow: todoWorkflowInput.optional(),
  })
  .strict()

/** Canonical fields retained by one native Business todo confirmation. */
export type TodoConfirmationInput = z.infer<typeof todoInput>

/** One normalized editable decomposition item. */
export type DecompositionInput = z.infer<typeof decompositionInput>

const creation = {
  title: z.string().trim().min(1),
  description: z.string().default(''),
  importance: priority.default(3),
  difficulty: priority.default(2),
}
const instant = z.iso.datetime({ offset: true }).nullable().default(null)

/** A result goal requires an explicit parent. Root goals are visions. */
export const goalInput = z.strictObject({
  ...creation,
  goalType: z.enum(['vision', 'result']).default('vision'),
  parentId: z.string().min(1).nullable().default(null),
  startAt: instant,
  endAt: instant,
}).refine(value => value.parentId !== null || value.goalType === 'vision', 'Root goals must be visions.')
  .refine(value => !value.startAt || !value.endAt || Date.parse(value.startAt) <= Date.parse(value.endAt),
    'End must be on or after start.')

/** Review and execution share the calendar parser used by stored Growth schedules. */
export const habitInput = z.strictObject({
  ...creation,
  goalIds: z.array(z.string().min(1)).default([]),
  tags: z.array(z.string().trim().min(1)).default([]),
  reminderTimes: z.array(z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u)).nullable().default(null),
  rule: habitRule,
})

/** Direct tasks retain the exact parent version reviewed by the user. */
export const taskInput = z.strictObject({
  ...creation,
  parent: parentInput,
})

/** A recurring errand owns its schedule independently of goals and tasks. */
export const repeatInput = z.strictObject({
  title: creation.title,
  description: creation.description,
  rule: habitInput.shape.rule.refine(rule => rule.repeatMode !== 'none' && rule.repeatMode !== 'weeklyGoal', 'Choose a recurring schedule.'),
  planStartTime: todoInput.shape.plannedTime,
  planEndTime: todoInput.shape.plannedTime,
  importance: priority.nullable().default(null),
  urgency: priority.nullable().default(null),
  reminder: z.strictObject({
    beforeEndMinutes: z.number().int().positive().max(525600).optional(),
    todayTimes: z.array(z.string()),
    overdueTimes: z.array(z.string()),
  }).nullable().default(null),
})
