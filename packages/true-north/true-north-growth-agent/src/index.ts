/** Read Growth hierarchies and propose independently confirmable suggestions through native tools. */
import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import configSchema from '@deepseek-ai/schemastery'
import { brandString } from '@deepseek-ai/dsh-brand'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import {
  defineTool,
  ToolArgsError,
  ToolContextUnavailableError,
  type ToolRunContext,
  type ParameterSchemaSpec,
} from '@deepseek-ai/dsh-tools'
import { boundedPage } from '@deepseek-ai/dsh-tools/pipeline'
import type {} from '@deepseek-ai/dsh-true-north-business'
import type {} from '@deepseek-ai/dsh-true-north-growth'
import type { BusinessCommandResult, BusinessKindId, BusinessFields } from '@deepseek-ai/dsh-true-north-business/types'
import type * as G from '@deepseek-ai/dsh-true-north-growth/types'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { taskInput, repeatInput, goalInput, habitInput, decompositionDraft, decompositionInput, parentInput, todoInput, type DecompositionInput } from './schemas.ts'
import { growthContext, growthSearch } from './read.ts'
import {
  executeTodoConfirmation,
  executeDecompositionConfirmation,
  reviewTodoConfirmation,
  reviewDecompositionConfirmation,
  type TodoWorkflowPort,
} from './workflow.ts'
import { growthCallTimeProjection, growthFollowupProjection, type GrowthCallTimes } from './call-time.ts'

export const name = 'true-north-growth-agent'
export const inject = ['trueNorthGrowth', 'trueNorthBusiness', 'tools', 'sessionProjections']

/** Deployment budgets for native Growth tool reads and review groups. */
export interface Config {
  /** Maximum records considered by one read page. */
  maxResults: number
  /** Maximum UTF-8 bytes including pagination and omission metadata. */
  maxOutputBytes: number
  /** Maximum independently reviewable items produced by one decomposition call. */
  maxSuggestions: number
  /** Maximum items of one kind in a decomposition call. */
  maxSuggestionsPerKind: number
  /** Calendar timezone used for omitted planned dates. */
  timeZone: string
}
export const Config: configSchema<Config> = configSchema.object({
  maxResults: configSchema.number().min(1).max(1000).step(1).default(8),
  maxOutputBytes: configSchema.number().min(1024).step(1).default(16384),
  maxSuggestions: configSchema.number().min(1).step(1).default(8),
  maxSuggestionsPerKind: configSchema.number().min(1).step(1).default(2),
  timeZone: configSchema.string().default('Asia/Shanghai'),
})
const decompositionKind = brandString<BusinessKindId>('growth.decompose-item')
const taskKind = brandString<BusinessKindId>('growth.create-task')
const repeatKind = brandString<BusinessKindId>('growth.create-repeat')
const star =
  'Use STAR for goals and tasks. Describe known situation, task and verifiable expected result concisely. Never claim future results as achieved or invent facts. Keep actions out of descriptions. Propose actions as separate children only after confirmation.'
const concise =
  'For simple todos put the action, object and concise details such as quantity, price or specification in the title. Leave notes empty unless known context or consequences add value. Never ask for filler or invent deadlines.'
const nextSteps = (kind: 'goal' | 'task') => (id: string) =>
  `Read get_growth_${kind} for the newly confirmed Growth ${kind} id ${JSON.stringify(id)}. Check existing children and constraints. Propose only one level of distinct actions for this parent with decompose_${kind}, including actions the user gave. Never call creation tools or confirm items. Stop if no useful action remains. ${star} ${concise}`
const scheduleFields = {
  repeatStartDate: { type: 'string', required: true, description: 'First eligible local date YYYY-MM-DD.' },
  repeatMode: {
    type: 'string',
    required: true,
    enum: ['daily', 'weekdays', 'weekend', 'workdays', 'restDay', 'weekly', 'monthly', 'yearly', 'custom'],
  },
  repeatConfig: {
    type: 'json',
    description:
      'For weekly {"weekdays":[1,3,5]} (Mon=1, Sun=7), monthly {"monthlyType":"day","day":15}, yearly {"yearlyType":"month","month":{"month":[5],"monthlyType":"day","day":1}} or custom {"interval":2,"intervalUnit":"day"}.',
  },
  repeatTimes: { type: 'integer', description: 'Stop after this many occurrences. Exclusive with repeatEndDate.' },
  repeatEndDate: { type: 'string', description: 'Last eligible YYYY-MM-DD. Omit both limits for ongoing schedules.' },
} as const
const goalKind = brandString<BusinessKindId>('growth.create-goal')
const habitKind = brandString<BusinessKindId>('growth.create-habit')
const creationFields = {
  title: { type: 'string', required: true },
  description: { type: 'string' },
  importance: { type: 'integer', description: '1 to 5, default 3.' },
  difficulty: { type: 'integer', description: '1 to 5, default 2.' },
} as const
const suggestionOutput = {
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      suggestionId: { type: 'string', required: true },
      state: { type: 'string', const: 'awaiting_confirmation', required: true },
    },
  },
  render: (_args: unknown, value: object) => [{ type: 'text' as const, text: JSON.stringify(value) }],
} as const
const todoKind = brandString<BusinessKindId>('growth.create-todo')

function commandResult(value: G.GrowthCommandResult): BusinessCommandResult {
  switch (value.status) {
    case 'applied':
    case 'noop':
      return {
        status: value.status,
        resource: { uri: value.resource.uri, revision: String(value.resource.revision) },
        output: { ...value.output },
      }
    case 'conflict':
      return {
        status: 'conflict',
        expectedRevision: String(value.expectedRevision),
        actualRevision: String(value.actualRevision),
      }
    case 'notFound':
      return { status: 'notFound' }
    case 'rejected':
      return { status: 'rejected', code: value.code }
    default:
      return assertNever(value)
  }
}
function parsed<T>(
  schema: { safeParse(value: unknown): { success: true; data: T } | { success: false; error: { message: string } } },
  input: unknown,
): T {
  const result = schema.safeParse(input)
  if (!result.success) throw new ToolArgsError([result.error.message])
  return result.data
}
function calendarDate(execution: ToolRunContext, timeZone: string, calls: GrowthCallTimes): string {
  const time = Object.hasOwn(calls, execution.callId) ? calls[execution.callId] : undefined
  if (time === undefined)
    throw new ToolContextUnavailableError('Create Growth suggestions from a logged main-conversation tool call.')
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(time))
  const date = Object.fromEntries(parts.map(part => [part.type, part.value]))
  return [date.year, date.month, date.day].join('-')
}
function child(input: DecompositionInput): G.GrowthDecomposeChild {
  const common = {
    name: input.title,
    description: input.reason,
    importance: input.importance,
    difficulty: input.difficulty,
    startAt: input.parent.startAt,
    endAt: input.parent.endAt,
  }
  switch (input.kind) {
    case 'goal':
      return { kind: 'goal', input: { ...common, type: 'result' } }
    case 'task':
      return { kind: 'task', input: { ...common, tags: [], urgency: input.parent.urgency, estimateSeconds: null } }
    case 'todo':
      return {
        kind: 'todo',
        input: {
          name: input.title,
          description: input.reason,
          planDate: input.planned,
          importance: input.importance,
          urgency: 3,
        },
      }
    case 'habit':
      if (!input.rule) throw new ToolArgsError(['Choose a habit schedule.'])
      return {
        kind: 'habit',
        input: {
          name: input.title,
          description: input.reason,
          importance: input.importance,
          difficulty: input.difficulty,
          tags: [],
          rule: input.rule,
        },
      }
    default:
      return assertNever(input.kind)
  }
}
const pageOutput = {
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      collection: { type: 'string', required: true },
      total: { type: 'integer', required: true },
      offset: { type: 'integer', required: true },
      nextOffset: { oneOf: [{ type: 'integer' }, { type: 'null' }], required: true },
      records: { type: 'array', items: { type: 'json' }, required: true },
      omittedIds: { type: 'array', items: { type: 'string' }, required: true },
    },
  },
  render: (_args: unknown, value: object) => [{ type: 'text' as const, text: JSON.stringify(value) }],
} as const
const pagination = (config: Config) =>
  ({
    offset: { type: 'integer', description: 'Zero-based result index; defaults to zero.' },
    limit: {
      type: 'integer',
      description: `Records from 1 to ${config.maxResults}; defaults to ${config.maxResults}.`,
    },
  }) satisfies ParameterSchemaSpec
function pageArgs(args: { offset?: number; limit?: number }, config: Config): [number, number] {
  const offset = args.offset ?? 0,
    limit = args.limit ?? config.maxResults
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > config.maxResults
  )
    throw new ToolArgsError([`Use a nonnegative offset and a limit from 1 to ${config.maxResults}.`])
  return [offset, limit]
}

/**
 * Register original hierarchy tools and native Session-backed, human-confirmed suggestion kinds.
 * @param ctx - Owner of tool and confirmation registrations.
 * @param config - Complete-output limits, group limits and omitted-date timezone.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  new Intl.DateTimeFormat('en', { timeZone: config.timeZone }).format()
  const callTimes = await ctx.sessionProjections.register(growthCallTimeProjection)
  ctx.fiber.assertActive()
  const followups = await ctx.sessionProjections.register(growthFollowupProjection)
  ctx.fiber.assertActive()
  ctx.tools.guard((execution) => {
    if (!execution.agent) return
    const { session } = execution.agent
    const commands = followups.stateOf(session)
    if (!commands.length) return
    if (execution.name === 'search_goals' || execution.name === 'search_tasks') return
    const args = execution.arguments
    if (args && typeof args === 'object' && 'id' in args && !execution.parent) {
      for (const proposal of Object.values(ctx.trueNorthBusiness.view(session).proposals)) {
        if (proposal.phase !== 'applied' || !commands.includes(proposal.commandId) ||
          proposal.receipt.output.id !== args.id) continue
        const kind = proposal.kind === goalKind ? 'goal' : proposal.kind === taskKind ? 'task' : null
        if (kind && (execution.name === `get_growth_${kind}` || execution.name === `decompose_${kind}`)) return
      }
    }
    return 'Only read and propose children for the confirmed Growth parent in this automatic turn.'
  })
  const dateFor = (execution: ToolRunContext): string => {
    if (!execution.agent)
      throw new ToolContextUnavailableError('Create Growth suggestions from a logged main-conversation tool call.')
    return calendarDate(execution, config.timeZone, callTimes.stateOf(execution.agent.session))
  }
  let workflow: TodoWorkflowPort | undefined
  ctx.inject(['trueNorthWorkflow'], (scope) => {
    const service = scope.trueNorthWorkflow,
      pending = new Set<Promise<unknown>>()
    let active = true
    const track = <T>(run: () => Promise<T>): Promise<T> => {
      if (!active)
        return Promise.reject(
          new RemoteError(
            'growth/workflow-association-incomplete',
            'Workflow is stopping. Retry the original confirmation after it returns.',
            {},
          ),
        )
      const operation = Promise.resolve().then(run)
      pending.add(operation)
      void operation.then(
        () => {
          pending.delete(operation)
        },
        () => {
          pending.delete(operation)
        },
      )
      return operation
    }
    const port: TodoWorkflowPort = {
      associateReviewed: (id, input) => track(() => service.associateReviewed(id, input)),
      associationReceipt: (id, input) => track(() => service.associationReceipt(id, input)),
    }
    scope.effect(() => {
      workflow = port
      return async () => {
        active = false
        if (workflow === port) workflow = undefined
        await Promise.allSettled([...pending])
      }
    }, 'Growth confirmation optional Workflow calls')
  })
  ctx.effect(() => ctx.trueNorthBusiness.registerKind({
    id: goalKind,
    schema: goalInput,
    followup: nextSteps('goal'),
    async execute({ title, goalType, parentId, ...fields }, id) {
      return commandResult(await ctx.trueNorthGrowth.execute({
        kind: 'createGoal',
        input: { ...fields, name: title, type: goalType, parentId: parentId ? brandString<G.GrowthId>(parentId) : null },
      }, brandString<G.GrowthCommandId>(id)))
    },
  }), 'Growth goal confirmation')
  ctx.effect(() => ctx.trueNorthBusiness.registerKind({
    id: habitKind,
    schema: habitInput,
    async execute({ title, goalIds, reminderTimes, ...fields }, id) {
      return commandResult(await ctx.trueNorthGrowth.execute({
        kind: 'createHabit',
        input: {
          ...fields, name: title, goalIds: goalIds.map(value => brandString<G.GrowthId>(value)),
          reminder: reminderTimes === null ? null : { times: reminderTimes },
        },
      }, brandString<G.GrowthCommandId>(id)))
    },
  }), 'Growth habit confirmation')
  ctx.effect(
    () =>
      ctx.trueNorthBusiness.registerKind({
        id: taskKind,
        schema: taskInput,
        followup: nextSteps('task'),
        async execute({ parent, title, ...fields }, id) {
          return commandResult(
            await ctx.trueNorthGrowth.execute(
              {
                kind: 'decompose',
                parent: {
                  kind: parent.kind,
                  id: brandString<G.GrowthId>(parent.id),
                  expectedRevision: parent.revision,
                },
                children: [
                  {
                    kind: 'task',
                    input: {
                      ...fields,
                      name: title,
                      startAt: parent.startAt,
                      endAt: parent.endAt,
                      urgency: parent.urgency,
                    },
                  },
                ],
              },
              brandString<G.GrowthCommandId>(id),
            ),
          )
        },
      }),
    'Growth direct task confirmation',
  )
  ctx.effect(
    () =>
      ctx.trueNorthBusiness.registerKind({
        id: repeatKind,
        schema: repeatInput,
        async execute({ title, reminder, ...fields }, id) {
          const normalized = reminder && {
            todayTimes: reminder.todayTimes,
            overdueTimes: reminder.overdueTimes,
            ...(reminder.beforeEndMinutes === undefined ? {} : { beforeEndMinutes: reminder.beforeEndMinutes }),
          }
          return commandResult(
            await ctx.trueNorthGrowth.execute(
              {
                kind: 'createRepeat',
                input: { ...fields, name: title, reminder: normalized },
              },
              brandString<G.GrowthCommandId>(id),
            ),
          )
        },
      }),
    'Growth repeating todo confirmation',
  )
  const todoPorts = { growth: ctx.trueNorthGrowth, workflow: () => workflow }
  ctx.effect(
    () =>
      ctx.trueNorthBusiness.registerKind({
        id: decompositionKind,
        schema: decompositionInput,
        async execute(input, id) {
          return commandResult(
            await executeDecompositionConfirmation(
              {
                kind: 'decompose',
                parent: {
                  kind: input.parent.kind,
                  id: brandString<G.GrowthId>(input.parent.id),
                  expectedRevision: input.parent.revision,
                },
                children: [child(input)],
              },
              input,
              id,
              todoPorts,
            ),
          )
        },
        reviewPending: (original, replacement, id) =>
          reviewDecompositionConfirmation(original, replacement, id, todoPorts),
      }),
    'Growth independently confirmed decomposition',
  )
  ctx.effect(
    () =>
      ctx.trueNorthBusiness.registerKind({
        id: todoKind,
        schema: todoInput,
        async execute(input, id) {
          return commandResult(await executeTodoConfirmation(input, id, todoPorts))
        },
        reviewPending: (original, replacement, id) => reviewTodoConfirmation(original, replacement, id, todoPorts),
      }),
    'Growth confirmed todo suggestions',
  )

  for (const kind of ['goal', 'task'] as const) {
    ctx.tools.register(
      defineTool({
        name: kind === 'goal' ? 'search_goals' : 'search_tasks',
        description: `Search ${kind}s by name, description or id. Returns current versions and parent references; continue with nextOffset.`,
        parameters: { query: { type: 'string' }, ...pagination(config) },
        output: pageOutput,
        async execute(args) {
          const [offset, limit] = pageArgs(args, config)
          return boundedPage(
            growthSearch(await ctx.trueNorthGrowth.snapshot(), kind, args.query ?? ''),
            `${kind}s`,
            offset,
            limit,
            config.maxOutputBytes,
            'growth',
          )
        },
        presentCall: args => ({
          card: 'generic',
          title: kind === 'goal' ? 'Search goals' : 'Search tasks',
          kind: 'read',
          rawInput: args.query ?? '',
        }),
        presentResult: () => ({ card: 'generic', title: kind === 'goal' ? 'Goal matches' : 'Task matches' }),
        isConcurrencySafe: () => true,
      }),
    )
    ctx.tools.register(
      defineTool({
        name: kind === 'goal' ? 'get_growth_goal' : 'get_growth_task',
        description: `Read one ${kind}, its priority/date limits and related records before decomposing it. The parent is first; nextOffset continues related records. Oversized omitted records remain available on the Growth page.`,
        parameters: {
          id: { type: 'string', required: true, description: `Existing ${kind} id from search_${kind}s.` },
          ...pagination(config),
        },
        output: pageOutput,
        async execute(args) {
          const [offset, limit] = pageArgs(args, config),
            records = growthContext(await ctx.trueNorthGrowth.snapshot(), kind, args.id)
          if (!records.length) throw new ToolArgsError([`The selected ${kind} does not exist; search again.`])
          return boundedPage(records, `${kind}-context`, offset, limit, config.maxOutputBytes, 'growth')
        },
        presentCall: args => ({
          card: 'generic',
          title: kind === 'goal' ? 'Read goal' : 'Read task',
          kind: 'read',
          rawInput: args.id,
        }),
        presentResult: () => ({ card: 'generic', title: kind === 'goal' ? 'Goal context' : 'Task context' }),
        isConcurrencySafe: () => true,
      }),
    )
    ctx.tools.register(
      defineTool({
        name: kind === 'goal' ? 'decompose_goal' : 'decompose_task',
        description: `Prepare one or more independently editable ${kind} decomposition suggestions for user review. Prefer tasks for goal-directed work that can be started, paused and resumed directly. Use reason as the saved description, including task completion criteria. For todos reason is an optional note, not a rationale. impact is review-only. ${star} ${concise} Use todos only for one-off actions or reminders with a specific occasion. Do not duplicate a task as a todo or turn each work session into a todo. Generate the suggestions in this conversation after reading the ${kind}; no child record is created until the user confirms its item.`,
        parameters: {
          id: { type: 'string', required: true, description: `Existing ${kind} id.` },
          analysisSummary: { type: 'string', description: 'Brief shared explanation for the review group.' },
          suggestions: {
            type: 'array',
            required: true,
            description: `From 1 to ${config.maxSuggestions} suggestions, at most ${config.maxSuggestionsPerKind} per kind.`,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                kind: {
                  type: 'string',
                  enum: kind === 'goal' ? ['goal', 'task', 'todo', 'habit'] : ['task', 'todo'],
                  required: true,
                },
                title: { type: 'string', required: true },
                reason: { type: 'string' },
                impact: { type: 'string' },
                rule: { type: 'json', description: 'Required for habits only. Ask if frequency is missing. For any two distinct days per Monday week use {"repeatMode":"weeklyGoal","repeatConfig":{"days":2},"repeatStartDate":"YYYY-MM-DD","repeatEndMode":"forever"}. Fixed weekdays use weekly with {"weekdays":[2,6]}. Daily uses daily without repeatConfig. Match the title and planned date.' },
                planned: {
                  type: 'string',
                  description:
                    'YYYY-MM-DD within the parent date range; omitted means the current logged call date constrained to the parent range.',
                },
                importance: {
                  type: 'integer',
                  description: 'From 1 to the parent importance; inherits the parent when omitted.',
                },
                difficulty: {
                  type: 'integer',
                  description: 'From 1 to the parent difficulty; inherits the parent when omitted.',
                },
              },
            },
          },
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              batchId: { type: 'string', required: true },
              suggestionIds: { type: 'array', items: { type: 'string' }, required: true },
              state: { type: 'string', const: 'awaiting_confirmation', required: true },
            },
          },
          render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
        },
        async execute(args, execution) {
          if (!args.suggestions.length || args.suggestions.length > config.maxSuggestions)
            throw new ToolArgsError([`Provide from 1 to ${config.maxSuggestions} suggestions.`])
          const drafts = args.suggestions.map(value => parsed(decompositionDraft, value)),
            counts = new Map<string, number>()
          for (const draft of drafts) {
            const count = (counts.get(draft.kind) ?? 0) + 1
            if (
              count > config.maxSuggestionsPerKind ||
              (kind === 'task' && draft.kind !== 'task' && draft.kind !== 'todo')
            )
              throw new ToolArgsError([
                `Use allowed suggestion kinds and at most ${config.maxSuggestionsPerKind} per kind.`,
              ])
            counts.set(draft.kind, count)
          }
          const requestHash = createHash('sha256')
            .update(JSON.stringify({ kind, summary: args.analysisSummary ?? '', drafts }))
            .digest('hex')
          const existing = execution.agent
            ? Object.values(ctx.trueNorthBusiness.view(execution.agent.session).proposals).find(
              proposal => proposal.kind === decompositionKind && proposal.input.batchId === execution.callId,
            )
            : undefined
          const snapshot = await ctx.trueNorthGrowth.snapshot(),
            selected = (kind === 'goal' ? snapshot.goals : snapshot.tasks).find(row => row.id === args.id)
          let parent: DecompositionInput['parent']
          if (existing) {
            const original = parsed(decompositionInput, existing.input)
            if (original.parent.kind !== kind || original.parent.id !== args.id || original.requestHash !== requestHash)
              throw new ToolArgsError([
                'This call has different review fields or an earlier request fingerprint. Keep its original items or use a new decomposition call.',
              ])
            parent = original.parent
          } else {
            if (!selected || (selected.status !== 'todo' && selected.status !== 'doing'))
              throw new ToolArgsError([`Choose an active ${kind} to decompose.`])
            parent = parsed(parentInput, {
              kind,
              id: selected.id,
              revision: selected.revision,
              name: selected.name,
              importance: selected.importance,
              difficulty: selected.difficulty,
              startAt: selected.startAt,
              endAt: selected.endAt,
              urgency: 'urgency' in selected ? (selected.urgency ?? 3) : 3,
            })
          }
          const today = dateFor(execution),
            start = parent.startAt?.slice(0, 10),
            end = parent.endAt?.slice(0, 10)
          const planned = end && today > end ? end : start && today < start ? start : today
          const inputs = drafts.map((draft, index) =>
            parsed(decompositionInput, {
              ...draft,
              batchId: execution.callId,
              itemKey: String(index),
              requestHash,
              parent,
              analysisSummary: args.analysisSummary ?? '',
              planned: draft.planned ?? draft.rule?.repeatStartDate ?? planned,
              importance: draft.importance ?? parent.importance,
              difficulty: draft.difficulty ?? parent.difficulty,
            }),
          )
          const suggestionIds: string[] = []
          for (const input of inputs) {
            const { workflow: _workflow, rule, ...modelInput } = input
            const fields: BusinessFields = { ...modelInput, ...(rule ? { rule } : {}), parent: { ...modelInput.parent } }
            const proposal = await ctx.trueNorthBusiness.proposeItem(
              decompositionKind,
              input.title,
              fields,
              execution,
              input.itemKey,
            )
            suggestionIds.push(proposal.id)
          }
          return { batchId: execution.callId, suggestionIds, state: 'awaiting_confirmation' as const }
        },
        presentCall: args => ({
          card: 'generic',
          title: kind === 'goal' ? 'Decompose goal' : 'Decompose task',
          kind: 'other',
          rawInput: args.id,
        }),
        presentResult: () => ({ card: 'generic', title: 'Growth suggestions ready for review' }),
      }),
    )
  }
  ctx.tools.register(
    defineTool({
      name: 'suggest_growth_goal',
      description: star + ' Propose a personal Growth goal for review. Use vision for standalone goals. A result requires an existing parent from search_goals. Do not change the conversation goal.',
      parameters: {
        ...creationFields,
        goalType: { type: 'string', enum: ['vision', 'result'], description: 'Defaults to vision.' },
        parentId: { type: 'string', description: 'Existing Growth goal ID only for a requested parent.' },
        startAt: { type: 'string', description: 'Optional ISO 8601 start with timezone offset.' },
        endAt: { type: 'string', description: 'Optional ISO 8601 end with timezone offset.' },
      },
      output: suggestionOutput,
      async execute(args, execution) {
        const input = parsed(goalInput, args)
        const proposal = await ctx.trueNorthBusiness.propose(goalKind, input.title, input, execution)
        return { suggestionId: proposal.id, state: 'awaiting_confirmation' as const }
      },
      presentCall: args => ({ card: 'generic', title: 'Suggest growth goal', kind: 'other', rawInput: args.title }),
      presentResult: () => ({ card: 'generic', title: 'Goal ready for review' }),
    }),
  )
  ctx.tools.register(
    defineTool({
      name: 'suggest_growth_task',
      description:
        star +
        ' For an explicit request to create a resumable task, read and confirm one existing parent goal or task first. For decomposition use decompose_goal or decompose_task instead.',
      parameters: {
        ...creationFields,
        parentKind: { type: 'string', enum: ['goal', 'task'], required: true },
        parentId: { type: 'string', required: true },
      },
      output: suggestionOutput,
      async execute(args, execution) {
        const data = await ctx.trueNorthGrowth.snapshot()
        const { parentKind, parentId, ...fields } = args
        const selected = (parentKind === 'goal' ? data.goals : data.tasks).find(row => row.id === parentId)
        if (!selected || (selected.status !== 'doing' && selected.status !== 'todo'))
          throw new ToolArgsError(['Choose an active parent.'])
        const parent = parentInput.parse({
          kind: parentKind,
          id: selected.id,
          name: selected.name,
          revision: selected.revision,
          importance: selected.importance,
          difficulty: selected.difficulty,
          startAt: selected.startAt,
          endAt: selected.endAt,
          urgency: 'urgency' in selected ? (selected.urgency ?? 3) : 3,
        })
        const input = parsed(taskInput, {
          ...fields,
          parent,
          importance: fields.importance ?? parent.importance,
          difficulty: fields.difficulty ?? parent.difficulty,
        })
        const proposal = await ctx.trueNorthBusiness.propose(taskKind, input.title, input, execution)
        return { suggestionId: proposal.id, state: 'awaiting_confirmation' as const }
      },
      presentCall: args => ({ card: 'generic', title: 'Suggest task', kind: 'other', rawInput: args.title }),
      presentResult: () => ({ card: 'generic', title: 'Task ready for review' }),
    }),
  )
  ctx.tools.register(
    defineTool({
      name: 'suggest_repeat_todo',
      description:
        concise +
        ' Propose a recurring obligation or errand for review, such as monthly rent. Ask for missing schedule details. Use suggest_habit for behavior tracking. Confirmation creates one schedule and its first occurrence.',
      parameters: {
        title: { type: 'string', required: true },
        description: { type: 'string', description: 'Optional note.' },
        plannedTime: { type: 'string', description: 'Local HH:mm, defaults to 09:00.' },
        ...scheduleFields,
        repeatStartDate: {
          type: 'string',
          description: 'First eligible local YYYY-MM-DD. Defaults to the logged call day.',
        },
      },
      output: suggestionOutput,
      async execute(args, execution) {
        const {
          repeatStartDate,
          repeatMode,
          repeatConfig,
          repeatTimes,
          repeatEndDate,
          plannedTime,
          title,
          description,
        } = args
        if (repeatTimes !== undefined && repeatEndDate !== undefined)
          throw new ToolArgsError(['Choose one end condition.'])
        const rule = {
          repeatStartDate: repeatStartDate ?? dateFor(execution),
          repeatMode,
          ...(repeatConfig === undefined ? {} : { repeatConfig }),
          ...(repeatTimes !== undefined
            ? { repeatEndMode: 'forTimes', repeatTimes }
            : repeatEndDate !== undefined
              ? { repeatEndMode: 'toDate', repeatEndDate }
              : { repeatEndMode: 'forever' }),
        }
        const input = parsed(repeatInput, {
          title,
          description,
          rule,
          planStartTime: plannedTime,
          planEndTime: plannedTime,
        })
        const proposal = await ctx.trueNorthBusiness.propose(
          repeatKind,
          input.title,
          { ...input, reminder: null },
          execution,
        )
        return { suggestionId: proposal.id, state: 'awaiting_confirmation' as const }
      },
      presentCall: args => ({ card: 'generic', title: 'Suggest repeating todo', kind: 'other', rawInput: args.title }),
      presentResult: () => ({ card: 'generic', title: 'Repeating todo ready for review' }),
    }),
  )
  ctx.tools.register(
    defineTool({
      name: 'suggest_habit',
      description: 'Use for building a behavior, not recurring errands or bills. Propose a personal habit for review with its check-in schedule. Ask for missing frequency. Use search_goals for requested links only. For a flexible weekly goal confirmation starts tracking distinct days without scheduling a fixed date.',
      parameters: {
        ...creationFields,
        goalIds: { type: 'array', items: { type: 'string' }, description: 'Existing active Growth goal IDs.' },
        tags: { type: 'array', items: { type: 'string' } },
        reminderTimes: { type: 'array', items: { type: 'string' }, description: 'Local HH:mm times. Omit for defaults, [] disables reminders.' },
        ...scheduleFields,
        repeatConfig: { type: 'json', description: 'For weeklyGoal supply {"days":2} for two flexible days. ' + scheduleFields.repeatConfig.description },
        repeatMode: { ...scheduleFields.repeatMode, enum: [...scheduleFields.repeatMode.enum, 'weeklyGoal'],
          description: 'For any N distinct days per Monday week use weeklyGoal with repeatConfig {"days":N}, 1–7, without an end condition. For fixed weekdays use weekly.' },
      },
      output: suggestionOutput,
      async execute(args, execution) {
        const { repeatStartDate, repeatMode, repeatConfig, repeatTimes, repeatEndDate, ...fields } = args
        if (repeatTimes !== undefined && repeatEndDate !== undefined)
          throw new ToolArgsError(['Choose one habit end condition.'])
        const rule = {
          repeatStartDate, repeatMode,
          ...(repeatConfig === undefined ? {} : { repeatConfig }),
          ...(repeatTimes !== undefined ? { repeatEndMode: 'forTimes', repeatTimes }
            : repeatEndDate !== undefined ? { repeatEndMode: 'toDate', repeatEndDate } : { repeatEndMode: 'forever' }),
        }
        const input = parsed(habitInput, { ...fields, rule })
        const proposal = await ctx.trueNorthBusiness.propose(habitKind, input.title, input, execution)
        return { suggestionId: proposal.id, state: 'awaiting_confirmation' as const }
      },
      presentCall: args => ({ card: 'generic', title: 'Suggest habit', kind: 'other', rawInput: args.title }),
      presentResult: () => ({ card: 'generic', title: 'Habit ready for review' }),
    }),
  )
  ctx.tools.register(
    defineTool({
      name: 'suggest_todo',
      description:
        concise + ' Propose a one-off todo or reminder for user review and confirmation. For recurring errands use suggest_repeat_todo. Purchase reminders stay todos even when they mention quantities; tickets, hotels, services and subscriptions are actions, not stocked physical inventory.',
      parameters: {
        title: { type: 'string', required: true },
        planned: {
          type: 'string',
          description:
            'YYYY-MM-DD using the current runtime calendar; choose the nearest future occurrence for an ambiguous month/day. Omitted means the logged tool-call date.',
        },
        plannedTime: { type: 'string', description: 'HH:mm local planned clock; defaults to 09:00.' },
        note: { type: 'string', description: 'Extra details; do not repeat the planned date or time.' },
      },
      output: suggestionOutput,
      async execute(args, execution) {
        const resolved = parsed(todoInput, { ...args, planned: args.planned ?? dateFor(execution) })
        const input: BusinessFields = {
          title: resolved.title,
          planned: resolved.planned,
          plannedTime: resolved.plannedTime,
          note: resolved.note,
        }
        const proposal = await ctx.trueNorthBusiness.propose(todoKind, resolved.title, input, execution)
        return { suggestionId: proposal.id, state: 'awaiting_confirmation' as const }
      },
      presentCall: args => ({ card: 'generic', title: 'Suggest todo', kind: 'other', rawInput: args.title }),
      presentResult: () => ({ card: 'generic', title: 'Todo ready for review' }),
    }),
  )
}
