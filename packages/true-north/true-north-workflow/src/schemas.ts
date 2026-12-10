/** Closed codecs for workflow records and native command settlements. */
import { z } from 'zod'
import { brandString, type Branded } from '@deepseek-ai/dsh-brand'
import type * as T from './types.ts'
import { hashWorkflowValue } from './identity.ts'

const id = <Value extends Branded<string>>() =>
  z
    .string()
    .min(1)
    .transform(value => brandString<Value>(value))
const fields = z.record(z.string(), z.json())
const resource = z.object({ uri: z.string().min(1), revision: z.string().min(1) }).strict()
const contribution = id<T.WorkflowContributionId>()
const planId = id<T.WorkflowPlanId>()
const definitionId = id<T.WorkflowDefinitionId>()
const associationId = id<T.WorkflowAssociationId>()
const eventId = id<T.WorkflowEventId>()
const attemptId = id<T.WorkflowAttemptId>()
const workspaceId = id<T.WorkflowWorkspaceId>()
const commandKey = id<T.WorkflowCommandKey>()
const owner = z
  .object({ namespace: z.string().min(1), kind: z.string().min(1), id: id<T.WorkflowOwnerResourceId>() })
  .strict()
const presentation = {
  nameKey: z.string().optional(),
  descriptionKey: z.string().optional(),
  keywords: z.array(z.string()).optional(),
}
const command = z
  .object({
    ...presentation,
    readOnly: z.boolean().optional(),
    idempotent: z.boolean().optional(),
    inputSchema: fields,
    outputSchema: fields.optional(),
    compensate: contribution.optional(),
  })
  .strict()
const event = z.object({ ...presentation, payloadSchema: fields }).strict()
const workspace = z.object({ ...presentation, inputSchema: fields, producesCommand: contribution }).strict()
const external = z.object({ ...presentation, inputSchema: fields, outputSchema: fields.optional() }).strict()

/** Structural graph decoder; publication separately checks capability and data-flow semantics. */
export const graphSchema = z
  .object({
    schemaVersion: z.literal(1),
    start: z
      .object({
        eventContributionId: z.string().transform(value => brandString<T.WorkflowContributionId>(value)),
        filter: fields.optional(),
      })
      .strict(),
    nodes: z.array(
      z
        .object({
          key: z.string().min(1),
          kind: z.enum(['event', 'command', 'interaction', 'workspace', 'external']),
          contributionId: contribution,
          config: fields.optional(),
        })
        .strict(),
    ),
    edges: z.array(
      z
        .object({
          key: z.string().min(1),
          from: z.string().min(1),
          to: z.string().min(1),
          condition: z.json().optional(),
        })
        .strict(),
    ),
    bindings: z.array(z.object({ from: z.string().min(1), to: z.string().min(1) }).strict()),
    rollbackPolicy: z.literal('confirmThenCompensate'),
    layout: z
      .object({ positions: z.record(z.string(), z.object({ x: z.number(), y: z.number() }).strict()).optional() })
      .strict()
      .optional(),
  })
  .strict()

/** Registered capability metadata retained in immutable versions. */
export const pinsSchema = z
  .object({
    events: z.record(z.string(), event),
    commands: z.record(z.string(), command),
    workspaces: z.record(z.string(), workspace),
    externals: z.record(z.string(), external).optional(),
  })
  .strict()

/** One-off draft input references existing suggestions and explicit ordered command queues. */
export const compositionInputSchema = z
  .object({
    title: z.string().trim().min(1),
    nodes: z
      .array(
        z
          .object({
            key: z.string().min(1),
            workspace: z
              .object({
                source: id<T.WorkflowWorkspaceSourceId>(),
                id: id<T.WorkflowSourceWorkspaceId>(),
              })
              .strict(),
          })
          .strict(),
      )
      .min(1),
    edges: z.array(
      z
        .object({
          key: z.string().min(1),
          from: z.string().min(1),
          to: z.string().min(1),
          commands: z
            .array(
              z
                .object({
                  commandId: contribution,
                  input: fields,
                  bindings: z.array(z.object({ from: z.string().min(1), to: z.string().min(1) }).strict()),
                })
                .strict(),
            )
            .min(1),
          interactionId: contribution.optional(),
        })
        .strict(),
    ),
  })
  .strict()
/** Persisted one-off drafts are separate from published definitions and execution plans. */
export const compositionSchema = compositionInputSchema
  .extend({
    id: id<T.WorkflowCompositionId>(),
    revision: z.number().int().positive(),
    pins: pinsSchema,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .strict()

const emitted = z
  .object({
    localId: z.string().min(1),
    payload: fields.optional(),
    source: resource.optional(),
    owners: z.array(owner).optional(),
  })
  .strict()
/** Domain results are decoded before publication; malformed settlements preserve an unknown outcome. */
export const resultSchema = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('applied'),
      resource: resource.optional(),
      output: z.json().optional(),
      events: z.array(emitted).optional(),
    })
    .strict(),
  z
    .object({
      status: z.literal('noop'),
      reason: z.enum(['alreadyApplied', 'idempotentReplay']),
      resource: resource.optional(),
      output: z.json().optional(),
      events: z.array(emitted).optional(),
    })
    .strict(),
  z
    .object({
      status: z.literal('conflict'),
      reason: z.string(),
      resource: resource.optional(),
      current: z.json().optional(),
      expectedRevision: z.string().optional(),
      actualRevision: z.string().optional(),
    })
    .strict(),
  z
    .object({
      status: z.literal('rejected'),
      reason: z.string(),
      code: z.enum(['precondition', 'validation', 'idempotencyCollision', 'policy']),
    })
    .strict(),
  z.object({ status: z.literal('notFound'), uri: z.string().optional() }).strict(),
  z
    .object({
      status: z.literal('unavailable'),
      reason: z.enum(['pluginMissing', 'handlerMissing', 'pluginDisabled', 'capabilityChanged']),
    })
    .strict(),
  z
    .object({ status: z.literal('unconfirmed'), reason: z.enum(['execution', 'persistence', 'invalid-result']) })
    .strict(),
])

/** Graph draft codec with optimistic revision and immutable-version reference. */
export const definitionSchema = z
  .object({
    id: definitionId,
    revision: z.number().int().positive(),
    title: z.string(),
    description: z.string(),
    graph: graphSchema,
    status: z.enum(['draft', 'published']),
    currentVersion: z.number().int().positive().nullable(),
    sourceTemplateKey: contribution.nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .strict()
/** Immutable publication codec. */
export const versionSchema = z
  .object({
    definitionId,
    version: z.number().int().positive(),
    graph: graphSchema,
    pins: pinsSchema,
    publishedAt: z.iso.datetime(),
  })
  .strict()
/** Resource association codec. */
export const associationSchema = z
  .object({
    id: associationId,
    revision: z.number().int().positive(),
    owner,
    definitionId,
    versionPolicy: z.enum(['latest_published', 'pinned']),
    pinnedVersion: z.number().int().positive().nullable(),
    enabled: z.boolean(),
  })
  .strict()
/** Frozen generation-one/two event-plan codec, used only during monotonic migration. */
export const legacyPlanSchema = z
  .object({
    id: planId,
    revision: z.number().int().positive(),
    definitionId,
    definitionVersion: z.number().int().positive(),
    associationId,
    triggerEventId: eventId,
    status: z.enum([
      'running',
      'awaiting_interaction',
      'conflict',
      'completed',
      'partial',
      'cancelled',
      'rolling_back',
      'rolled_back',
      'blocked_plugin',
      'result_unknown',
    ]),
    graph: graphSchema,
    pins: pinsSchema,
    eventPayload: fields,
    startedAt: z.iso.datetime(),
    completedAt: z.iso.datetime().nullable(),
    rollbackStartedAt: z.iso.datetime().nullable(),
    rollbackCompletedAt: z.iso.datetime().nullable(),
    sourceDetachedAt: z.iso.datetime().nullable(),
  })
  .strict()
/** Frozen execution graph; external sources exist only in approved one-off compositions. */
export const executionGraphSchema = graphSchema
  .extend({
    start: graphSchema.shape.start.nullable(),
    nodes: z.array(
      z.union([
        graphSchema.shape.nodes.element,
        z
          .object({
            key: z.string().min(1),
            kind: z.literal('source'),
            workspace: z
              .object({ source: id<T.WorkflowWorkspaceSourceId>(), id: id<T.WorkflowSourceWorkspaceId>() })
              .strict(),
          })
          .strict(),
      ]),
    ),
  })
  .strict()
/** Current plan codec with event, composition or scheduled origin. */
export const planSchema = legacyPlanSchema
  .omit({ definitionId: true, definitionVersion: true, associationId: true, triggerEventId: true })
  .extend({
    graph: executionGraphSchema,
    status: z.enum(['running', 'awaiting_interaction', 'waiting_external', 'conflict', 'completed', 'partial',
      'cancelled', 'rolling_back', 'rolled_back', 'blocked_plugin', 'result_unknown']),
    origin: z.discriminatedUnion('kind', [
      z.object({
        kind: z.literal('automation'),
        requestId: commandKey,
        operationId: id<T.WorkflowAutomationOperationId>(),
        definitionId,
        definitionVersion: z.number().int().positive(),
      }).strict(),
      z.object({
        kind: z.literal('schedule'),
        taskId: id<T.WorkflowScheduleTaskId>(),
        occurrenceId: id<T.WorkflowOccurrenceId>(),
        scheduledAt: z.iso.datetime({ precision: 3 }),
        definitionId,
        definitionVersion: z.number().int().positive(),
      }).strict(),
      z
        .object({
          kind: z.literal('event'),
          definitionId,
          definitionVersion: z.number().int().positive(),
          associationId,
          triggerEventId: eventId,
        })
        .strict(),
      z
        .object({
          kind: z.literal('composition'),
          compositionId: id<T.WorkflowCompositionId>(),
          compositionRevision: z.number().int().positive(),
          input: compositionInputSchema,
        })
        .strict(),
    ]),
  })
  .strict()
/** Node inputs, outputs and committed or uncertain settlement. */
export const nodeSchema = z
  .object({
    planId,
    nodeKey: z.string(),
    status: z.enum([
      'pending',
      'running',
      'waiting',
      'applied',
      'skipped',
      'compensating',
      'compensated',
      'conflict',
      'failed',
      'blocked',
      'unconfirmed',
    ]),
    input: fields.nullable(),
    output: z.json(),
    resource: resource.nullable(),
    lastResult: resultSchema.nullable(),
    outputIssues: z.array(z.string()),
    compensationInput: fields.nullable(),
    sourceRevision: z.number().int().positive().optional(),
    sourceTitle: z.string().optional(),
    externalReference: z.string().min(1).optional(),
    externalProblem: z.string().nullable().optional(),
    sourceProblem: z
      .object({
        code: z.enum(['missing', 'dismissed', 'missingReceipt', 'unavailable']),
        detail: z.string().optional(),
      })
      .strict()
      .nullable()
      .optional(),
  })
  .strict()
/** Exact reviewed confirmation and retry identity. */
export const workspaceSchema = z
  .object({
    id: workspaceId,
    planId,
    nodeKey: z.string(),
    contributionId: contribution,
    commandId: contribution,
    revision: z.number().int().positive(),
    state: fields,
    status: z.enum(['pending', 'open', 'confirming', 'adopted', 'dismissed', 'expired']),
    adoptKey: commandKey,
    submittedInput: fields.nullable(),
    attemptId: attemptId.nullable(),
    openedAt: z.iso.datetime().nullable(),
    adoptedAt: z.iso.datetime().nullable(),
    lastResult: resultSchema.nullable(),
  })
  .strict()
/** Durable command authority before invoking the provider. */
export const attemptSchema = z
  .object({
    id: attemptId,
    commandId: contribution,
    idempotencyKey: commandKey,
    inputHash: z.string(),
    input: fields,
    status: z.enum(['running', 'completed']),
    result: resultSchema.nullable(),
    planId: planId.nullable(),
    nodeKey: z.string().nullable(),
    workspaceId: workspaceId.nullable(),
    createdAt: z.iso.datetime(),
    spec: command.nullable(),
  })
  .strict()
/** Domain event and association scopes. */
export const domainEventSchema = z
  .object({
    id: eventId,
    type: contribution,
    payload: fields,
    source: resource.nullable(),
    owners: z.array(owner),
    occurredAt: z.iso.datetime(),
    causationId: attemptId.nullable(),
    correlationId: planId.nullable(),
  })
  .strict()
/** Explicit user-decision evidence. */
export const ticketSchema = z
  .object({
    id: id<T.WorkflowTicketId>(),
    revision: z.number().int().positive(),
    planId,
    nodeKey: z.string(),
    attemptId: attemptId.nullable(),
    commandId: contribution,
    phase: z.enum(['command', 'compensation']),
    result: resultSchema,
    diagnostic: z.json(),
    allowedActions: z.array(
      z.enum(['retryWithRevision', 'skipEdge', 'cancelPlan', 'acceptCurrent', 'openInteraction']),
    ),
    status: z.enum(['open', 'resolved']),
    openedAt: z.iso.datetime().nullable(),
  })
  .strict()
/** Event-delivery work commits atomically with its event. */
export const deliverySchema = z
  .object({
    eventId,
    attempts: z.number().int().nonnegative(),
    status: z.enum(['pending', 'processed', 'failed']),
    message: z.string(),
  })
  .strict()

const associationReceiptContext = z
  .object({
    planId,
    nodeKey: z.string().min(1),
    attemptId,
    occurredAt: z.iso.datetime(),
    workspaceId: workspaceId.nullable(),
  })
  .strict()
const associationInput = z
  .object({
    owner,
    expectedRevision: z.number().nullable(),
    definitionId: definitionId.nullable(),
    versionPolicy: z.enum(['latest_published', 'pinned']),
    pinnedVersion: z.number().nullable(),
    enabled: z.boolean(),
  })
  .strict()
const associationReceiptSchema = z
  .object({
    idempotencyKey: commandKey,
    request: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('associate'), input: associationInput, context: associationReceiptContext }).strict(),
      z.object({ kind: z.literal('reverse'), sourceKey: commandKey, context: associationReceiptContext }).strict(),
    ]),
    requestHash: z.string().regex(/^[a-f0-9]{64}$/u),
    before: associationSchema.nullable(),
    after: associationSchema.nullable(),
    result: resultSchema,
  })
  .strict()
  .superRefine((receipt, ctx) => {
    const invalid = () => {
      ctx.addIssue({ code: 'custom', message: 'An owned association receipt is inconsistent' })
    }
    if (hashWorkflowValue(receipt.request) !== receipt.requestHash) invalid()
    if (receipt.result.status === 'applied') {
      const after = receipt.after,
        result = receipt.result
      const output =
        result.output && typeof result.output === 'object' && !Array.isArray(result.output) ? result.output : null
      const sourceKey = receipt.request.kind === 'associate' ? receipt.idempotencyKey : receipt.request.sourceKey
      if (
        !after ||
        result.resource?.uri !== `tn://workflow/associations/${encodeURIComponent(after.id)}` ||
        result.resource.revision !== String(after.revision) ||
        output?.associationId !== after.id ||
        output.associationRevision !== String(after.revision) ||
        output.sourceKey !== sourceKey
      )
        invalid()
      if (
        after &&
        receipt.before &&
        (after.revision !== receipt.before.revision + 1 ||
          hashWorkflowValue(after.owner) !== hashWorkflowValue(receipt.before.owner) ||
          after.id !== receipt.before.id)
      )
        invalid()
      if (
        after &&
        receipt.request.kind === 'associate' &&
        (hashWorkflowValue(after.owner) !== hashWorkflowValue(receipt.request.input.owner) ||
          (!receipt.before && after.revision !== 1))
      )
        invalid()
      if (receipt.request.kind === 'associate' && after) {
        const input = receipt.request.input
        if (
          (receipt.before?.revision ?? null) !== input.expectedRevision ||
          (input.definitionId === null
            ? after.enabled
            : after.definitionId !== input.definitionId ||
              after.enabled !== input.enabled ||
              after.versionPolicy !== input.versionPolicy ||
              after.pinnedVersion !== (input.versionPolicy === 'pinned' ? input.pinnedVersion : null))
        )
          invalid()
      }
      if (receipt.request.kind === 'reverse' && !receipt.before) invalid()
    } else if (
      receipt.before ||
      receipt.after ||
      receipt.result.status === 'unconfirmed' ||
      receipt.result.status === 'unavailable' ||
      (receipt.result.status === 'noop' && receipt.result.resource !== undefined)
    )
      invalid()
  })
const associationReviewSchema = z
  .object({
    commandId: id<T.WorkflowAssociationCommandId>(),
    input: associationInput,
    inputHash: z.string().regex(/^[a-f0-9]{64}$/u),
    result: z.discriminatedUnion('status', [
      z.object({ status: z.literal('updated'), value: associationSchema.nullable() }).strict(),
      z.object({ status: z.literal('conflict'), actualRevision: z.number().int().nonnegative() }).strict(),
      z.object({ status: z.literal('notFound') }).strict(),
      z
        .object({
          status: z.literal('rejected'),
          issues: z.array(
            z
              .object({
                code: z.enum([
                  'empty-graph',
                  'duplicate-node',
                  'duplicate-edge',
                  'unknown-endpoint',
                  'cycle',
                  'self-loop',
                  'unknown-start-event',
                  'unknown-contribution',
                  'kind-mismatch',
                  'missing-compensate',
                  'invalid-binding',
                  'duplicate-connection',
                  'unreachable-node',
                  'unsupported-semantics',
                  'invalid-workspace-pair',
                  'unknown-field',
                  'not-upstream',
                  'incompatible-field',
                  'missing-input',
                  'conflicting-input',
                  'invalid-input',
                  'invalid-schema',
                ]),
                message: z.string(),
                nodeKey: z.string().optional(),
                edgeKey: z.string().optional(),
                field: z.string().optional(),
                bindingIndex: z.number().int().nonnegative().optional(),
              })
              .strict(),
          ),
        })
        .strict(),
    ]),
  })
  .strict()
  .superRefine((receipt, ctx) => {
    const invalid = (): void => {
      ctx.addIssue({ code: 'custom', message: 'A reviewed association receipt is inconsistent' })
    }
    if (receipt.inputHash !== hashWorkflowValue(receipt.input)) invalid()
    if (receipt.result.status !== 'updated') return
    const value = receipt.result.value,
      input = receipt.input
    if (input.definitionId === null) {
      if (value !== null) invalid()
    } else if (
      !value ||
      value.definitionId !== input.definitionId ||
      hashWorkflowValue(value.owner) !== hashWorkflowValue(input.owner) ||
      value.revision !== (input.expectedRevision ?? 0) + 1 ||
      value.enabled !== input.enabled ||
      value.versionPolicy !== input.versionPolicy ||
      value.pinnedVersion !== (input.versionPolicy === 'pinned' ? input.pinnedVersion : null)
    )
      invalid()
  })
/** Record table codecs are the durable-data admission point. */
export const recordSchemas = {
  composition: compositionSchema,
  definition: definitionSchema,
  version: versionSchema,
  association: associationSchema,
  association_receipt: associationReceiptSchema,
  association_review: associationReviewSchema,
  plan: planSchema,
  node: nodeSchema,
  workspace: workspaceSchema,
  attempt: attemptSchema,
  event: domainEventSchema,
  ticket: ticketSchema,
  delivery: deliverySchema,
}
