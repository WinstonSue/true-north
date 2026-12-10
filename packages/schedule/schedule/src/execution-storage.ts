/** Durable pending invocations and bounded admission receipts for non-message tasks. */
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { ScheduleInvocationId, ScheduleRequestId } from './execution-types.ts'
import { ScheduleId } from './domain.ts'
import { storedExecutionRule } from './execution-rule.ts'
import { timingSchema } from './timing-schema.ts'

const instant = z.iso.datetime({ precision: 3 }).refine(value => !value.startsWith('0000-'))
const json: z.ZodType<JsonValue> = z.json()
/** Code-owned execution parameters are normalized at task creation and edits. */
export const executionSchema = z.object({ kind: z.string().min(1), payload: json }).strict()
const invocationId = z.string().min(1).transform(value => brandString<ScheduleInvocationId>(value))
const requestId = z.string().min(1).transform(value => brandString<ScheduleRequestId>(value))
const receipt = z.object({
  id: invocationId, scheduledAt: instant, deliveredAt: instant, reference: z.string().min(1), requestId: requestId.exactOptional(),
}).strict()
/** Current registered-execution row; reminders retain their historical decoder. */
export const executionTaskSchema = z.object({
  id: z.string().min(1).transform(ScheduleId), title: z.string().min(1).max(120).refine(value => value === value.trim()),
  creation: z.object({ title: z.string(), timing: timingSchema, execution: executionSchema }).strict().optional(),
  timing: timingSchema, scheduledAt: instant, execution: executionSchema,
  status: z.enum(['active', 'paused', 'ended']), createdAt: instant, updatedAt: instant,
  receipts: z.array(receipt), earlierRecordsPruned: z.boolean(),
  pending: z.object({
    id: invocationId, scheduledAt: instant, execution: executionSchema,
    source: z.enum(['scheduled', 'manual']), nextScheduledAt: instant.optional(), requestId: requestId.exactOptional(),
    expectedScheduledAt: instant,
  }).strict().optional(),
  problem: z.string().optional(),
}).strict().superRefine((task, ctx) => {
  try { storedExecutionRule(task) }
  catch (error) { ctx.addIssue({ code: 'custom', message: String(error) }) }
})
/** A validated, detached task value owned by the Schedule domain. */
export type ExecutionTask = z.infer<typeof executionTaskSchema>
