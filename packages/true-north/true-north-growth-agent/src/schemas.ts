/** JSON fields persisted for independent, editable Growth suggestions in the native Session. */
import { z } from 'zod'

const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/u)
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`)
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
  }, 'Use a valid YYYY-MM-DD date.')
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
    title: z.string().trim().min(1),
    reason: z.string(),
    impact: z.string(),
    planned: date,
    importance: priority,
    difficulty: priority,
    workflow: todoWorkflowInput.optional(),
  })
  .strict()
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
