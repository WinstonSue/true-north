/** Domain actions remain in Growth; Workflow owns their ordering, review and retry identities. */
import { brandString } from '@deepseek-ai/dsh-brand'
import { assertNever, type JsonValue } from '@deepseek-ai/dsh-util-values'
import { parseGrowthRepeatRule } from '@deepseek-ai/dsh-true-north-growth/recurrence'
import type TrueNorthGrowth from '@deepseek-ai/dsh-true-north-growth'
import type * as G from '@deepseek-ai/dsh-true-north-growth/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { z } from 'zod'

/** Services admitted under the native provider's lifecycle. */
export interface GrowthWorkflowPorts {
  growth: Pick<TrueNorthGrowth, 'snapshot' | 'execute'>
  workflow: { snapshot: () => Promise<W.WorkflowSnapshot> }
}

const field = (key: string) => `trueNorthGrowth.${key}`
const contribution = (id: string) => brandString<W.WorkflowContributionId>(`growth.${id}`)
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u)
const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u)
const priority = z.number().int().min(1).max(5).nullable()
const reminder = z
  .object({ overdueTimes: z.array(z.string()), todayTimes: z.array(z.string()) })
  .strict()
  .nullable()
const expected = z.object({
  uri: z.string().regex(/^tn:\/\/growth\/(?:todos|repeats)\/[^/?#]+$/u),
  expectedRevision: z.string().regex(/^[1-9]\d*$/u),
})
const create = z
  .object({
    title: z.string().trim().min(1).optional(),
    name: z.string().trim().min(1).optional(),
    description: z.string().optional(),
    note: z.string().optional(),
    planDate: date.optional(),
    planned: date.optional(),
    planStartTime: clock.optional(),
    planEndTime: clock.optional(),
    plannedTime: clock.optional(),
    importance: priority.optional(),
    urgency: priority.optional(),
    goalId: z.string().min(1).optional(),
    taskId: z.string().min(1).optional(),
    expectedParentRevision: z.number().int().positive().optional(),
    repeatConfig: z.json().optional(),
    notifyRule: reminder.optional(),
  })
  .strict()
  .transform((value, context) => {
    const name = value.name ?? value.title
    if (name === undefined) {
      context.addIssue({ code: 'custom', message: 'A todo name or title is required.' })
      return z.NEVER
    }
    return { ...value, name }
  })
const update = expected
  .extend({
    name: z.string().trim().min(1).optional(),
    description: z.string().optional(),
    planDate: date.optional(),
    planStartTime: clock.optional(),
    planEndTime: clock.optional(),
    notifyRule: reminder.optional(),
  })
  .strict()
const inverseInput = expected.strict()

const property = (key: string, type = 'string'): W.JsonSchemaObject => ({ type, title: field(key) })
const revisionProperties: W.WorkflowFields = {
  uri: property('workflowResource'),
  expectedRevision: { ...property('workflowRevision'), pattern: '^[1-9][0-9]*$' },
}
const reminderProperty: W.JsonSchemaObject = {
  type: ['object', 'null'],
  properties: {
    overdueTimes: { type: 'array', items: { type: 'string' } },
    todayTimes: { type: 'array', items: { type: 'string' } },
  },
  required: ['overdueTimes', 'todayTimes'],
  additionalProperties: false,
  title: field('reminder'),
}
const createSchema: W.JsonSchemaObject = {
  type: 'object',
  properties: {
    title: { ...property('name'), minLength: 1 },
    name: { ...property('name'), minLength: 1 },
    description: property('descriptionField'),
    note: property('descriptionField'),
    planDate: property('planDate'),
    planned: property('planDate'),
    planStartTime: property('startTime'),
    planEndTime: property('endTime'),
    plannedTime: property('startTime'),
    importance: { type: ['integer', 'null'], minimum: 1, maximum: 5, title: field('importance') },
    urgency: { type: ['integer', 'null'], minimum: 1, maximum: 5, title: field('urgency') },
    goalId: property('goal'),
    taskId: property('task'),
    expectedParentRevision: { ...property('workflowRevision', 'integer'), minimum: 1 },
    repeatConfig: { type: 'object', title: field('repeatRule'), additionalProperties: true },
    notifyRule: reminderProperty,
  },
  anyOf: [{ required: ['title'] }, { required: ['name'] }],
  additionalProperties: false,
}
const inverseSchema: W.JsonSchemaObject = {
  type: 'object',
  properties: revisionProperties,
  required: ['uri', 'expectedRevision'],
  additionalProperties: false,
}
const updateSchema: W.JsonSchemaObject = {
  ...inverseSchema,
  properties: {
    ...revisionProperties,
    name: { ...property('name'), minLength: 1 },
    description: property('descriptionField'),
    planDate: property('planDate'),
    planStartTime: property('startTime'),
    planEndTime: property('endTime'),
    notifyRule: reminderProperty,
  },
}
const outputSchema: W.JsonSchemaObject = {
  type: 'object',
  properties: { id: property('workflowRecord'), name: property('name'), receiptId: property('workflowReceipt') },
  required: ['id'],
  additionalProperties: false,
}
const payloadSchema: W.JsonSchemaObject = {
  type: 'object',
  properties: {
    entityId: property('workflowRecord'),
    todoId: property('todo'),
    title: property('name'),
    occurredAt: property('occurredAt'),
    templateId: property('repeat'),
    repeatId: property('repeat'),
  },
  required: ['entityId', 'title', 'occurredAt'],
  additionalProperties: false,
}

function decision(result: G.GrowthFailure, uri?: string): W.WorkflowCommandResult {
  switch (result.status) {
    case 'notFound':
      return { status: 'notFound', uri: uri ?? `tn://growth/${result.collection}/${result.id}` }
    case 'conflict':
      return {
        status: 'conflict',
        reason: field('conflict'),
        expectedRevision: String(result.expectedRevision),
        actualRevision: String(result.actualRevision),
        ...(result.resource
          ? { resource: { uri: result.resource.uri, revision: String(result.resource.revision) } }
          : uri
            ? { resource: { uri, revision: String(result.actualRevision) } }
            : {}),
      }
    case 'rejected':
      return {
        status: 'rejected',
        code: result.code === 'idempotencyCollision' ? 'idempotencyCollision' : 'validation',
        reason: field(result.code),
      }
    default:
      return assertNever(result)
  }
}
function result(value: G.GrowthCommandResult, key: string, uri?: string): W.WorkflowCommandResult {
  if (!('output' in value)) return decision(value, uri)
  return {
    ...(value.status === 'noop'
      ? ({ status: 'noop', reason: 'idempotentReplay' } as const)
      : ({ status: 'applied' } as const)),
    resource: { uri: value.resource.uri, revision: String(value.resource.revision) },
    output: {
      id: value.output.id,
      ...(value.output.name === undefined ? {} : { name: value.output.name }),
      receiptId: key,
    },
  }
}
function address(uri: string): { collection: 'todos' | 'repeats'; id: G.GrowthId } | null {
  const match = /^tn:\/\/growth\/(todos|repeats)\/([^/?#]+)$/u.exec(uri)
  return match?.[2]
    ? { collection: match[1] === 'repeats' ? 'repeats' : 'todos', id: brandString<G.GrowthId>(match[2]) }
    : null
}
function dayAt(instant: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(instant))
  const date = Object.fromEntries(parts.map(part => [part.type, part.value]))
  return [date.year, date.month, date.day].join('-')
}
function receiptFrom(output: JsonValue | null): G.GrowthCommandId | undefined {
  return output !== null && typeof output === 'object' && !Array.isArray(output) && typeof output.receiptId === 'string'
    ? brandString<G.GrowthCommandId>(output.receiptId)
    : undefined
}

/**
 * Build all native Growth contributions from admitted service methods.
 * @param ports - Growth record owner and native Workflow state reader.
 * @param timeZone - Validated calendar timezone used only when the caller omits planDate.
 * @returns lifecycle-registerable commands, events, workspaces and resource readers.
 */
export function createGrowthWorkflowProvider(ports: GrowthWorkflowPorts, timeZone: string): W.WorkflowProvider {
  const invalid = (): W.WorkflowCommandResult => ({
    status: 'rejected',
    code: 'validation',
    reason: field('invalidInput'),
  })
  const execute = async (command: G.GrowthCommand, context: W.WorkflowCommandContext, uri?: string) => {
    context.signal.throwIfAborted()
    return result(
      await ports.growth.execute(command, brandString<G.GrowthCommandId>(context.idempotencyKey)),
      context.idempotencyKey,
      uri,
    )
  }
  const current: NonNullable<W.WorkflowCommandHandler['readCurrent']> = async (uri) => {
    const ref = address(uri)
    if (!ref) return null
    const row = (await ports.growth.snapshot())[ref.collection].find(item => item.id === ref.id)
    return row ? { resource: { uri, revision: String(row.revision) }, output: { id: row.id, name: row.name } } : null
  }
  const mutation = (
    kind: 'updateTodo' | 'deleteTodo' | 'completeTodo',
  ): W.WorkflowCommandContribution & W.WorkflowCommandHandler => ({
    nameKey: field(`workflow${kind}`),
    descriptionKey: field(`workflow${kind}Description`),
    idempotent: true,
    inputSchema: kind === 'updateTodo' ? updateSchema : inverseSchema,
    outputSchema,
    compensate: contribution('reverseTodo'),
    readCurrent: current,
    async execute(input, context) {
      const parsed = (kind === 'updateTodo' ? update : inverseInput).safeParse(input)
      if (!parsed.success) return invalid()
      const { uri, expectedRevision } = parsed.data,
        ref = address(uri),
        revision = Number(expectedRevision)
      if (!ref || !Number.isSafeInteger(revision)) return invalid()
      if (kind === 'deleteTodo') return execute({ kind: 'delete', ...ref, expectedRevision: revision }, context, uri)
      if (kind === 'completeTodo')
        return execute({ kind: 'transition', ...ref, expectedRevision: revision, action: 'complete' }, context, uri)
      if (ref.collection !== 'todos') return invalid()
      const fields = update.parse(input),
        patch: Partial<G.GrowthTodoInput> = {}
      if (fields.name !== undefined) patch.name = fields.name
      if (fields.description !== undefined) patch.description = fields.description
      if (fields.planDate !== undefined) patch.planDate = fields.planDate
      if (fields.planStartTime !== undefined) patch.planStartTime = fields.planStartTime
      if (fields.planEndTime !== undefined) patch.planEndTime = fields.planEndTime
      if (fields.notifyRule !== undefined) patch.reminder = fields.notifyRule
      return execute({ kind: 'updateTodo', id: ref.id, expectedRevision: revision, input: patch }, context, uri)
    },
  })
  const collections: G.GrowthCollection[] = ['goals', 'tasks', 'todos', 'habits', 'repeats', 'times']
  const resources: NonNullable<W.WorkflowProvider['resources']> = {}
  for (const collection of collections) {
    const singular = { goals: 'goal', tasks: 'task', todos: 'todo', habits: 'habit', repeats: 'repeat', times: 'time' }[
      collection
    ]
    const record = (row: G.GrowthRecords[G.GrowthCollection]): W.WorkflowResourceRecord => ({
      id: brandString<W.WorkflowOwnerResourceId>(row.id),
      title: 'name' in row ? row.name : row.notes,
      ...('name' in row || row.notes ? {} : { titleKey: field('focusRecord') }),
      detail: 'status' in row ? row.status : row.startAt,
    })
    resources[singular] = {
      nameKey: field(collection),
      async search(query, signal) {
        signal.throwIfAborted()
        const text = query.text.toLocaleLowerCase(),
          rows = (await ports.growth.snapshot())[collection].filter(row =>
            ('name' in row ? `${row.name} ${row.description}` : row.notes).toLocaleLowerCase().includes(text),
          )
        const end = query.offset + query.limit
        return { items: rows.slice(query.offset, end).map(record), nextOffset: end < rows.length ? end : null }
      },
      async resolve(id, signal) {
        signal.throwIfAborted()
        const row = (await ports.growth.snapshot())[collection].find(row => String(row.id) === String(id))
        return row ? record(row) : null
      },
    }
  }
  const events: NonNullable<W.WorkflowProvider['events']> = {}
  for (const kind of [
    'todoCreated',
    'todoUpdated',
    'todoCompleted',
    'goalChanged',
    'taskChanged',
    'habitChanged',
    'repeatChanged',
    'timeChanged',
  ])
    events[kind] = { nameKey: field(kind), payloadSchema }
  events.todoDeleted = {
    nameKey: field('todoDeleted'),
    payloadSchema: {
      type: 'object',
      properties: { entityId: property('workflowRecord') },
      required: ['entityId'],
      additionalProperties: false,
    },
  }
  return {
    namespace: 'growth',
    resources,
    events,
    workspaces: {
      draftTodo: {
        nameKey: field('workflowReviewTodo'),
        descriptionKey: field('workflowReviewTodoDescription'),
        producesCommand: contribution('createTodo'),
        inputSchema: { ...createSchema, anyOf: [{}] },
      },
    },
    commands: {
      createTodo: {
        nameKey: field('workflowcreateTodo'),
        descriptionKey: field('workflowcreateTodoDescription'),
        inputSchema: createSchema,
        outputSchema,
        idempotent: true,
        compensate: contribution('reverseTodo'),
        readCurrent: current,
        async execute(input, context) {
          const parsed = create.safeParse(input)
          if (!parsed.success) return invalid()
          const value = parsed.data
          if ((value.taskId && value.goalId) || (value.repeatConfig !== undefined && (value.taskId || value.goalId)))
            return invalid()
          const todo: G.GrowthTodoInput = {
            name: value.name,
            description: value.description ?? value.note ?? '',
            planDate: value.planDate ?? value.planned ?? dayAt(context.occurredAt, timeZone),
            planStartTime: value.planStartTime ?? value.plannedTime ?? '09:00',
            planEndTime: value.planEndTime ?? value.planStartTime ?? value.plannedTime ?? '09:00',
            importance: value.importance ?? null,
            urgency: value.urgency ?? null,
            reminder: value.notifyRule ?? null,
          }
          if (value.repeatConfig !== undefined) {
            const parsedRule = parseGrowthRepeatRule(value.repeatConfig)
            if (!parsedRule.ok) return invalid()
            return execute({ kind: 'createRepeat', input: { ...todo, rule: parsedRule.value } }, context)
          }
          if (value.taskId) {
            if (value.expectedParentRevision === undefined) return invalid()
            return execute(
              {
                kind: 'decompose',
                parent: {
                  kind: 'task',
                  id: brandString<G.GrowthId>(value.taskId),
                  expectedRevision: value.expectedParentRevision,
                },
                children: [{ kind: 'todo', input: todo }],
              },
              context,
            )
          }
          if (value.goalId) todo.source = { kind: 'goal', id: brandString<G.GrowthId>(value.goalId) }
          return execute({ kind: 'createTodo', input: todo }, context)
        },
      },
      updateTodo: mutation('updateTodo'),
      deleteTodo: mutation('deleteTodo'),
      completeTodo: mutation('completeTodo'),
      reverseTodo: {
        nameKey: field('workflowReverseTodo'),
        descriptionKey: field('workflowReverseTodoDescription'),
        inputSchema: inverseSchema,
        outputSchema,
        idempotent: true,
        readCurrent: current,
        async execute(input, context) {
          const parsed = inverseInput.safeParse(input)
          if (!parsed.success) return invalid()
          const revision = Number(parsed.data.expectedRevision)
          if (!Number.isSafeInteger(revision)) return invalid()
          const node =
            context.planId && context.nodeKey
              ? (await ports.workflow.snapshot()).nodes.find(
                node => node.planId === context.planId && node.nodeKey === context.nodeKey,
              )
              : undefined
          const sourceCommandId = receiptFrom(node?.output ?? null)
          if (!sourceCommandId)
            return { status: 'rejected', code: 'precondition', reason: field('workflowMissingReceipt') }
          return execute(
            { kind: 'reverse', uri: parsed.data.uri, expectedRevision: revision, sourceCommandId },
            context,
            parsed.data.uri,
          )
        },
      },
    },
  }
}
