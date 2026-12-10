/**
 * Validation of automation requests, persisted records and assistant results.
 */
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type * as T from './types.ts'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { MessageId } from '@deepseek-ai/dsh-llm'
import type { CodeNoteOperationId } from '@deepseek-ai/dsh-true-north-codenote/types'
import type { WorkflowPlanId } from '@deepseek-ai/dsh-true-north-workflow/types'
import { AutomationError } from './error.ts'

/**
 * Decode untrusted input into a structured no-write decision.
 * @param codec - Request decoder.
 * @param input - Untrusted request fields.
 * @returns Validated input, or a structured no-write rejection.
 */
export function parseInput<Value>(codec: z.ZodType<Value>, input: unknown): Value {
  try { return codec.parse(input) }
  catch (cause) { throw new AutomationError('AUTOMATION_INVALID_INPUT', 'Review the automation request fields before retrying.', { cause }) }
}

const text = z.string().min(1)
const fields = z.record(z.string(), z.json())
const time = z.iso.datetime()
/** Nonempty durable rule identity. */
export const ruleId = text.transform(brandString<T.AutomationRuleId>)
/** Nonempty logical-operation identity. */
export const operationId = text.transform(brandString<T.AutomationOperationId>)
/** Source-qualified event identity. */
export const eventId = text.transform(brandString<T.AutomationEventId>)
/** Persisted business-question identity. */
export const questionId = text.transform(brandString<T.AutomationQuestionId>)
/** Human-configured connection alias. */
export const connectionId = text.transform(brandString<T.AutomationConnectionId>)
/** Frozen native or CodeNote action selected by a trusted rule. */
export const actionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('workflow'), definitionId: text.transform(brandString<T.WorkflowDefinitionId>), definitionVersion: z.number().int().positive() }).strict(),
  z.object({ kind: z.literal('assistant'), instructions: text, preset: text }).strict(),
  z.object({ kind: z.literal('project'), connectionId, projectId: text.transform(brandString<T.CodeNoteProjectId>), instructions: text }).strict(),
])
/** Complete human-authored rule values; unknown fields reject. */
export const ruleInputSchema = z.object({
  id: ruleId, title: text, enabled: z.boolean(), source: text, eventTypes: z.array(text).min(1), action: actionSchema,
  outputSchema: fields, derivedEventTypes: z.array(text), childRuleIds: z.array(ruleId),
  notificationConnectionIds: z.array(connectionId),
}).strict()
/** Persisted rule revision and its event-activation position. */
export const ruleSchema: z.ZodType<T.AutomationRule> = ruleInputSchema.extend({
  revision: z.number().int().positive(), createdAt: time, updatedAt: time, activatedAfter: z.number().int().nonnegative(),
})
/** Authenticated event fields; ancestry cannot be supplied through ingress. */
export const eventInputSchema = z.object({ source: text, id: text, type: text, matterKey: text, payload: fields }).strict()
/** Committed event with service-owned ancestry and admission sequence. */
export const eventSchema: z.ZodType<T.AutomationEvent> = eventInputSchema.extend({
  eventId, sequence: z.number().int().positive(), receivedAt: time, depth: z.number().int().nonnegative(),
  parentId: operationId.nullable(), rootId: operationId.nullable(), allowedRuleIds: z.array(ruleId).nullable(),
})
/** Original execution reference retained before recovery observations. */
export const executionSchema: z.ZodType<T.AutomationExecution> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('assistant'), reference: text, link: text.optional(),
    sessionId: text.transform(brandString<SessionId>).optional(), messageId: text.transform(brandString<MessageId>).optional() }).strict(),
  z.object({ kind: z.literal('workflow'), reference: text, link: text.optional(),
    externalId: text.transform(brandString<WorkflowPlanId>).optional() }).strict(),
  z.object({ kind: z.literal('codenote'), reference: text, link: text.optional(),
    externalId: text.transform(brandString<CodeNoteOperationId>).optional() }).strict(),
])
/** Complete logical work, frozen authorization and independent execution state. */
export const operationSchema: z.ZodType<T.AutomationOperation> = z.object({
  id: operationId, ruleId, rule: ruleSchema, title: text, matterKey: text, eventIds: z.array(eventId), input: fields,
  status: z.enum(['pending', 'running', 'waiting_answer', 'waiting_recheck', 'waiting_external', 'blocked', 'result_unknown', 'cancel_pending', 'cancelled', 'completed', 'failed']),
  executionStatus: text, parentId: operationId.nullable(), rootId: operationId, depth: z.number().int().nonnegative(),
  allowedRuleIds: z.array(ruleId), createdAt: time, updatedAt: time, waitingReason: z.string().nullable(),
  problem: z.string().nullable(), execution: executionSchema.nullable(), output: fields.nullable(), summary: z.string().nullable(),
  attempt: z.number().int().nonnegative(), nextCheckAt: time.nullable(),
}).strict()
/** Revision-bound business question and its current answer. */
export const questionSchema: z.ZodType<T.AutomationQuestion> = z.object({
  id: questionId, operationId, key: text, revision: z.number().int().positive(), prompt: text,
  choices: z.array(text), status: z.enum(['open', 'answered', 'closed']), answer: z.string().nullable(), createdAt: time,
}).strict()
/** Keyed appointment that retains the owning operation's ancestry. */
export const recheckSchema: z.ZodType<T.AutomationRecheck> = z.object({
  id: text, operationId, key: text, at: time, reason: text, status: z.enum(['pending', 'fired', 'cancelled']),
}).strict()
/** Connection metadata retains credential references instead of secret values. */
export const connectionSchema: z.ZodType<T.AutomationConnection> = z.object({
  id: connectionId, kind: z.enum(['codenote', 'notification']), name: text, enabled: z.boolean(),
  provider: z.enum(['codenote', 'desktop', 'feishu', 'dingtalk', 'wecom', 'slack', 'discord']),
  endpoint: z.string(), credentialRef: z.string(), destination: z.string(),
  status: z.enum(['disabled', 'unchecked', 'available', 'unavailable']), problem: z.string().nullable(),
}).strict()
/** Complete assistant result; final output schema and frozen grants are checked by its owner. */
export const resultSchema: z.ZodType<T.AutomationResult> = z.object({
  outcome: z.enum(['done', 'nothing', 'failed']), summary: z.string(), output: fields,
  questions: z.array(z.object({ key: text, prompt: text, choices: z.array(text) }).strict()),
  notices: z.array(z.object({ key: text, title: text, body: z.string() }).strict()),
  rechecks: z.array(z.object({ key: text, at: time, reason: text }).strict()),
  events: z.array(z.object({ id: text, type: text, matterKey: text, payload: fields }).strict()),
}).strict()
/** Caller-retained identity shared by every exact retry. */
export const requestIdSchema = text.transform(brandString<T.AutomationRequestId>)
