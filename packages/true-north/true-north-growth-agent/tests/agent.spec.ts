/** Real native calls persist independent review items; only explicit confirmation changes Growth. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import {
  createUserMessage,
  LlmAdapter,
  ToolCallId,
  type GenerateOptions,
  type LlmResolvedModelInfo,
  type StreamChunk,
} from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import Business from '../../true-north-business/src/index.ts'
import Growth from '../../true-north-growth/src/index.ts'
import Workflow from '../../true-north-workflow/src/index.ts'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type * as G from '@deepseek-ai/dsh-true-north-growth/types'
import { expect, it, onTestFinished, vi } from 'vitest'
import * as GrowthAgent from '../src/index.ts'
import { growthCallTimeProjection } from '../src/call-time.ts'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'

const agentConfig = GrowthAgent.Config({
  maxResults: 8,
  maxOutputBytes: 1024,
  maxSuggestions: 8,
  maxSuggestionsPerKind: 2,
  timeZone: 'Asia/Shanghai',
})

class Adapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  readonly calls: { id: string; tool: string; input: object }[] = []
  private followup = false
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { provider, id: model, name: model }
  }
  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    const call = this.followup ? undefined : this.calls.shift()
    this.followup = Boolean(call)
    if (call) {
      const id = ToolCallId(call.id),
        args = JSON.stringify(call.input)
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id, name: call.tool, argumentsDelta: args }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: call.tool, arguments: args } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    } else {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: 'Review the selected Growth suggestions.' }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: 'Review the selected Growth suggestions.' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
}

async function fixture(options: { root?: string; workflow?: boolean; resume?: boolean } = {}) {
  const root = options.root ?? (await mkdtemp(join(tmpdir(), 'growth-agent-'))),
    ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    if (!options.root) await rm(root, { recursive: true, force: true })
  })
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(Jsonl, { root: join(root, 'sessions'), compression: 'none' })
  await ctx.plugin(RemoteAccess)
  await ctx.plugin(SandboxPolicy, { mode: 'workspace-write', workspaceRoot: root })
  await mountAgentLoopTestHarness(ctx)
  await ctx.plugin(Business)
  await ctx.plugin(Growth, {
    databasePath: join(root, 'growth.sqlite'),
    catchUpBatchSize: 20,
    eventBatchSize: 10,
    maintenanceIntervalMs: 0,
    maintenanceRetryDelayMs: 1000,
    notificationRetryDelayMs: 1000,
    timeZone: 'Asia/Shanghai',
  })
  if (options.workflow) {
    await ctx.plugin(
      Workflow,
      Workflow.Config({
        databasePath: join(root, 'workflow.sqlite'),
        eventBatchSize: 100,
        maxEventAttempts: 8,
        diagnosticTextChars: 400,
        diagnosticArrayItems: 20,
        resourcePageSize: 50,
        notificationRetryDelayMs: 1000,
      }),
    )
    ctx.effect(() =>
      ctx.trueNorthWorkflow.registerProvider({
        namespace: 'growth',
        resources: {
          todo: {
            nameKey: 'trueNorthGrowth.todo',
            async search() {
              return { items: [], nextOffset: null }
            },
            async resolve(id) {
              const row = (await ctx.trueNorthGrowth.snapshot()).todos.find(value => String(value.id) === String(id))
              return row ? { id, title: row.name } : null
            },
          },
        },
        events: { todoCompleted: { payloadSchema: { type: 'object', properties: {} } } },
        commands: {
          inspect: {
            readOnly: true,
            inputSchema: { type: 'object', properties: {} },
            async execute() {
              return { status: 'applied', output: { todos: (await ctx.trueNorthGrowth.snapshot()).todos.length } }
            },
          },
        },
      }),
    )
  }
  const plugin = await ctx.plugin(GrowthAgent, agentConfig)
  const adapter = new Adapter()
  ctx.llm.registerAdapter(['growth-test'], adapter)
  const handle = options.resume
    ? await ctx.agents.resume({
      resumeSessionId: SessionId('growth-review'),
      agentOptions: { provider: 'growth-test', model: 'test' },
    })
    : await ctx.agents.create({
      sessionId: SessionId('growth-review'),
      agentOptions: { provider: 'growth-test', model: 'test' },
    })
  const run = async (id: string, tool: string, input: object) => {
    adapter.calls.push({ id, tool, input })
    handle.agent.followup(
      createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Review my Growth plan.' }] }),
    )
    await handle.agent.whenIdle()
    return Object.values(ctx.trueNorthBusiness.view(handle.agent.session).proposals).filter(
      proposal => proposal.id === id || proposal.input.batchId === id,
    )
  }
  const apply = async (command: G.GrowthCommand) => {
    const result = await ctx.trueNorthGrowth.execute(command, brandString<G.GrowthCommandId>(randomUUID()))
    if (!('output' in result)) throw new Error(JSON.stringify(result))
    return result
  }
  const parent = async () =>
    (
      await apply({
        kind: 'createGoal',
        input: {
          name: 'Launch a book',
          type: 'vision',
          importance: 3,
          difficulty: 2,
          startAt: '2026-11-01T00:00:00.000Z',
          endAt: '2026-12-31T00:00:00.000Z',
        },
      })
    ).output.id
  const completionDefinition = async () => {
    const definition = await ctx.trueNorthWorkflow.createDefinition({
      title: 'Completion review',
      graph: {
        schemaVersion: 1,
        start: { eventContributionId: brandString<W.WorkflowContributionId>('growth.todoCompleted') },
        nodes: [
          {
            key: 'inspect',
            kind: 'command',
            contributionId: brandString<W.WorkflowContributionId>('growth.inspect'),
            config: {},
          },
        ],
        edges: [{ key: 'start-inspect', from: 'start', to: 'inspect' }],
        bindings: [],
        rollbackPolicy: 'confirmThenCompensate',
      },
    })
    if (definition.status !== 'updated') throw new Error('The actual definition must save')
    const published = await ctx.trueNorthWorkflow.publishDefinition(definition.value.id, definition.value.revision)
    if (published.status !== 'updated') throw new Error('The actual definition must publish')
    return published.value.definitionId
  }
  const text = (id: string) => {
    const event = handle.agent.session
      .snapshotEvents()
      .find(event => event.type === 'tool/result' && event.data.message.toolCallId === id)
    if (event?.type !== 'tool/result') throw new Error('Expected logged tool result.')
    const block = event.data.message.content.find(block => block.type === 'text')
    if (block?.type !== 'text') throw new Error('Expected result text.')
    return { text: block.text, event }
  }
  return { root, ctx, plugin, adapter, handle, run, apply, parent, completionDefinition, text }
}

it('recovers the same native proposal and SQLite domain receipt before reviewing only a refused association', async () => {
  const first = await fixture({ workflow: true })
  const definitionId = await first.completionDefinition()
  const proposal = (
    await first.run('workflow-todo', 'suggest_todo', { title: 'Persisted two-stage todo', planned: '2026-11-20' })
  )[0]!
  const draft = await first.ctx.trueNorthBusiness.saveDraft(first.handle.agent, proposal, {
    ...proposal.input,
    workflow: { definitionId, expectedRevision: null },
  })
  if (draft.status !== 'updated') throw new Error('The workflow choice must be explicitly saved')
  const original = first.ctx.trueNorthWorkflow.associateReviewed.bind(first.ctx.trueNorthWorkflow)
  const interleave = vi
    .spyOn(first.ctx.trueNorthWorkflow, 'associateReviewed')
    .mockImplementationOnce(async (id, input) => {
      const independent = await first.ctx.trueNorthWorkflow.associate(input)
      if (independent.status !== 'updated') throw new Error('The independent human association must commit first')
      return original(id, input)
    })
  onTestFinished(() => {
    interleave.mockRestore()
  })
  const incomplete = await first.ctx.trueNorthBusiness.confirm(first.handle.agent, draft.proposal, draft.proposal.input)
  interleave.mockRestore()
  expect(incomplete.status).toBe('unconfirmed')
  const pending = first.ctx.trueNorthBusiness.view(first.handle.agent.session).proposals[proposal.id]!
  if (pending.phase !== 'committing') throw new Error('The original confirmation must remain committing')
  const committed = await first.ctx.trueNorthGrowth.receipt(brandString<G.GrowthCommandId>(pending.commandId))
  expect(committed?.output.name).toBe('Persisted two-stage todo')
  await first.handle.dispose()
  await first.ctx.fiber.dispose()
  const restored = await fixture({ root: first.root, workflow: true, resume: true })
  const current = restored.ctx.trueNorthBusiness.view(restored.handle.agent.session).proposals[proposal.id]!
  if (current.phase !== 'committing') throw new Error('The persisted confirmation must recover')
  expect(current.commandId).toBe(pending.commandId)
  const replacement = {
    ...current.input,
    workflow: { definitionId, expectedRevision: 1, requestId: 'second-stage-review' },
  }
  await expect(
    restored.ctx.trueNorthBusiness.reviewPending(restored.handle.agent, current, {
      ...replacement,
      title: 'Changed saved title',
    }),
  ).rejects.toMatchObject({ code: 'growth/workflow-association-incomplete' })
  const reviewed = await restored.ctx.trueNorthBusiness.reviewPending(restored.handle.agent, current, replacement)
  expect(reviewed).toMatchObject({
    status: 'updated',
    proposal: { phase: 'committing', commandId: pending.commandId, pendingReview: { fromRevision: current.revision } },
  })
  if (reviewed.status !== 'updated') throw new Error('The exact remaining association must be reviewable')
  expect(
    await restored.ctx.trueNorthBusiness.confirm(restored.handle.agent, reviewed.proposal, reviewed.proposal.input),
  ).toMatchObject({ status: 'updated', proposal: { phase: 'applied', commandId: pending.commandId } })
  expect(
    await restored.ctx.trueNorthBusiness.confirm(restored.handle.agent, reviewed.proposal, reviewed.proposal.input),
  ).toMatchObject({ status: 'updated', proposal: { phase: 'applied' } })
  expect((await restored.ctx.trueNorthGrowth.snapshot()).todos).toMatchObject([
    { name: 'Persisted two-stage todo', revision: 1 },
  ])
  const growth = new DatabaseSync(join(first.root, 'growth.sqlite'), { readOnly: true }),
    workflow = new DatabaseSync(join(first.root, 'workflow.sqlite'), { readOnly: true })
  try {
    expect(growth.prepare('SELECT count(*) AS n FROM growth_receipt').get()?.n).toBe(1)
    const receipts = workflow
      .prepare('SELECT value FROM workflow_association_review')
      .all()
      .map(row => JSON.parse(String(row.value)) as { result: W.WorkflowMutationResult<W.WorkflowAssociation | null> })
    expect(receipts.map(value => value.result.status).sort()).toEqual(['conflict', 'updated'])
  } finally {
    workflow.close()
    growth.close()
  }
  await restored.handle.dispose()
})

it('associates only the explicitly reviewed decomposed todo while preserving its parent transaction and independent siblings', async () => {
  const f = await fixture({ workflow: true }),
    parentId = await f.parent(),
    definitionId = await f.completionDefinition()
  const proposals = await f.run('decomposition-with-workflow', 'decompose_goal', {
    id: parentId,
    suggestions: [
      { kind: 'todo', title: 'Review chapter', planned: '2026-11-20' },
      { kind: 'task', title: 'Draft next chapter' },
    ],
  })
  const todo = proposals.find(proposal => proposal.input.kind === 'todo')!,
    task = proposals.find(proposal => proposal.input.kind === 'task')!
  expect(todo.input).not.toHaveProperty('workflow')
  await expect(
    f.ctx.trueNorthBusiness.saveDraft(f.handle.agent, task, {
      ...task.input,
      workflow: { definitionId, expectedRevision: null },
    }),
  ).rejects.toMatchObject({ code: 'business/invalid-input' })
  const draft = await f.ctx.trueNorthBusiness.saveDraft(f.handle.agent, todo, {
    ...todo.input,
    workflow: { definitionId, expectedRevision: null },
  })
  if (draft.status !== 'updated') throw new Error('The todo workflow must be explicitly reviewed')
  const result = await f.ctx.trueNorthBusiness.confirm(f.handle.agent, draft.proposal, draft.proposal.input)
  if (result.status !== 'updated' || result.proposal.phase !== 'applied')
    throw new Error('The original decomposition must commit')
  expect(await f.ctx.trueNorthBusiness.confirm(f.handle.agent, draft.proposal, draft.proposal.input)).toMatchObject({
    status: 'updated',
    proposal: { commandId: result.proposal.commandId, phase: 'applied' },
  })
  const snapshot = await f.ctx.trueNorthGrowth.snapshot(),
    receipt = await f.ctx.trueNorthGrowth.receipt(brandString<G.GrowthCommandId>(result.proposal.commandId))
  expect(snapshot.goals[0]?.revision).toBe(1)
  expect(snapshot.todos).toMatchObject([
    { id: receipt?.output.id, source: { kind: 'goal', id: parentId }, name: 'Review chapter', revision: 1 },
  ])
  expect((await f.ctx.trueNorthWorkflow.snapshot()).associations).toMatchObject([
    { owner: { namespace: 'growth', kind: 'todo', id: receipt?.output.id }, definitionId },
  ])
  expect(f.ctx.trueNorthBusiness.view(f.handle.agent.session).proposals[task.id]?.phase).toBe('draft')
  await f.handle.dispose()
})

it('clears a known missing association target after its todo was independently deleted without recreating the domain record', async () => {
  const f = await fixture({ workflow: true }),
    definitionId = await f.completionDefinition()
  const [proposal] = await f.run('removed-before-association', 'suggest_todo', {
    title: 'Removed todo',
    planned: '2026-11-20',
  })
  const draft = await f.ctx.trueNorthBusiness.saveDraft(f.handle.agent, proposal!, {
    ...proposal!.input,
    workflow: { definitionId, expectedRevision: null },
  })
  if (draft.status !== 'updated') throw new Error('The original association must be explicitly reviewed.')
  const original = f.ctx.trueNorthWorkflow.associateReviewed.bind(f.ctx.trueNorthWorkflow)
  const race = vi.spyOn(f.ctx.trueNorthWorkflow, 'associateReviewed').mockImplementationOnce(async (id, input) => {
    await f.apply({
      kind: 'delete',
      collection: 'todos',
      id: brandString<G.GrowthId>(input.owner.id),
      expectedRevision: 1,
    })
    return original(id, input)
  })
  onTestFinished(() => {
    race.mockRestore()
  })
  expect((await f.ctx.trueNorthBusiness.confirm(f.handle.agent, draft.proposal, draft.proposal.input)).status).toBe(
    'unconfirmed',
  )
  race.mockRestore()
  const pending = f.ctx.trueNorthBusiness.view(f.handle.agent.session).proposals[proposal!.id]!
  if (pending.phase !== 'committing') throw new Error('The original domain command must stay frozen.')
  const reviewed = await f.ctx.trueNorthBusiness.reviewPending(f.handle.agent, pending, {
    ...pending.input,
    workflow: { definitionId: null, expectedRevision: null, requestId: 'clear-missing-target' },
  })
  if (reviewed.status !== 'updated') throw new Error('A confirmed missing target must allow explicit clearing.')
  expect(
    await f.ctx.trueNorthBusiness.confirm(f.handle.agent, reviewed.proposal, reviewed.proposal.input),
  ).toMatchObject({ status: 'updated', proposal: { phase: 'applied', commandId: pending.commandId } })
  expect((await f.ctx.trueNorthGrowth.snapshot()).todos).toEqual([])
  const db = new DatabaseSync(join(f.root, 'growth.sqlite'), { readOnly: true }),
    workflow = new DatabaseSync(join(f.root, 'workflow.sqlite'), { readOnly: true })
  try {
    expect(db.prepare('SELECT count(*) AS n FROM growth_receipt WHERE id = ?').get(pending.commandId)?.n).toBe(1)
    expect(db.prepare("SELECT count(*) AS n FROM growth_record WHERE collection = 'todos'").get()?.n).toBe(1)
    expect(db.prepare('SELECT count(*) AS n FROM growth_receipt').get()?.n).toBe(2)
    const results = workflow
      .prepare('SELECT value FROM workflow_association_review')
      .all()
      .map(row => JSON.parse(String(row.value)) as { result: W.WorkflowMutationResult<W.WorkflowAssociation | null> })
    expect(results.map(value => value.result.status).sort()).toEqual(['notFound', 'updated'])
  } finally {
    workflow.close()
    db.close()
  }
})

it('uses a later call date when the model repeats an already settled tool identity', async () => {
  const f = await fixture(),
    clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-13T15:59:00Z'))
  onTestFinished(() => {
    clock.mockRestore()
  })
  const [first] = await f.run('call-0', 'suggest_todo', { title: 'Review this reminder' })
  expect(first?.input.planned).toBe('2026-11-13')
  clock.mockReturnValue(Date.parse('2026-11-13T16:01:00Z'))
  await f.run('call-0', 'suggest_todo', { title: 'Review this reminder' })
  const result = f.handle.agent.session
    .snapshotEvents()
    .filter(event => event.type === 'tool/result' && event.data.message.toolCallId === 'call-0')
    .at(-1)
  expect(result?.type === 'tool/result' && result.data.message.isError).toBe(true)
  expect(JSON.stringify(result)).toContain('already identifies another suggestion')
  expect(f.ctx.trueNorthBusiness.view(f.handle.agent.session).proposals[first!.id]?.input.planned).toBe('2026-11-13')
})

it.each(['ready', 'reject', 'dispose'] as const)(
  'publishes Growth tools only after required projection registration is %s',
  async (outcome) => {
    const f = await fixture()
    await f.plugin.dispose()
    const entered = Promise.withResolvers<undefined>(),
      release = Promise.withResolvers<undefined>()
    onTestFinished(() => {
      release.resolve(undefined)
    })
    const spy = vi.spyOn(f.ctx.sessionProjections, 'register').mockImplementation(async function (
      this: SessionProjectionRegistry,
      definition,
    ) {
      const handle = await SessionProjectionRegistry.prototype.register.call(this, definition)
      if (definition.key === growthCallTimeProjection.key) {
        entered.resolve(undefined)
        await release.promise
      }
      return handle
    })
    onTestFinished(() => {
      spy.mockRestore()
    })
    const error = vi.spyOn(f.ctx.logger, 'error').mockImplementation(() => {})
    onTestFinished(() => {
      error.mockRestore()
    })
    const activation = f.ctx.plugin(GrowthAgent, agentConfig)
    await entered.promise
    expect(f.ctx.tools.get('suggest_todo')).toBeUndefined()
    if (outcome === 'reject') {
      const failed = expect(Promise.resolve(activation)).rejects.toThrow('Growth timestamp registration failed')
      release.reject(new Error('Growth timestamp registration failed'))
      await failed
      expect(error).toHaveBeenCalledOnce()
    } else if (outcome === 'dispose') {
      const disposed = activation.dispose()
      release.resolve(undefined)
      await disposed
    } else {
      release.resolve(undefined)
      await activation
      expect(f.ctx.tools.get('suggest_todo')).toBeDefined()
      await activation.dispose()
    }
    expect(f.ctx.tools.get('suggest_todo')).toBeUndefined()
    expect(f.ctx.sessionProjections.checkpoint(f.ctx.sessions.create())).not.toHaveProperty(
      growthCallTimeProjection.key,
    )
  },
)

it('creates several independent items in one actual call and confirms siblings without invalidating the parent version', async () => {
  const f = await fixture(),
    parent = await f.parent()
  const proposals = await f.run('book-breakdown', 'decompose_goal', {
    id: parent,
    analysisSummary: 'Separate drafting and revision.',
    suggestions: [
      { kind: 'task', title: 'Draft chapter', reason: 'Create the first draft.', impact: 'Build material.' },
      { kind: 'todo', title: 'Review the outline', planned: '2026-11-20', importance: 2 },
    ],
  })
  expect(proposals).toHaveLength(2)
  expect(proposals.map(proposal => proposal.id)).toEqual([
    '["item","book-breakdown","0"]',
    '["item","book-breakdown","1"]',
  ])
  expect(proposals.every(proposal => proposal.phase === 'draft' && proposal.input.parent !== null)).toBe(true)
  expect((await f.ctx.trueNorthGrowth.snapshot()).tasks).toHaveLength(0)
  await expect(JSON.stringify(f.adapter.requests[0]?.tools, null, 2) + '\n').toMatchFileSnapshot(
    './growth-tools.expected.json',
  )
  const first = await f.ctx.trueNorthBusiness.saveDraft(f.handle.agent, proposals[0]!, {
    ...proposals[0]!.input,
    title: 'Draft first chapter',
  })
  if (first.status === 'unavailable') throw new Error('Expected editable suggestion.')
  const confirmed = await Promise.all([
    f.ctx.trueNorthBusiness.confirm(f.handle.agent, first.proposal, first.proposal.input),
    f.ctx.trueNorthBusiness.confirm(f.handle.agent, proposals[1]!, proposals[1]!.input),
  ])
  expect(confirmed.map(value => value.status)).toEqual(['updated', 'updated'])
  const snapshot = await f.ctx.trueNorthGrowth.snapshot()
  expect(snapshot.goals[0]!.revision).toBe(1)
  expect(snapshot.tasks[0]).toMatchObject({
    name: 'Draft first chapter',
    goalId: parent,
    estimateSeconds: null,
    importance: 3,
    difficulty: 2,
  })
  expect(snapshot.todos[0]).toMatchObject({
    name: 'Review the outline',
    source: { kind: 'goal', id: parent },
    planDate: '2026-11-20',
  })
  expect(await f.ctx.trueNorthBusiness.confirm(f.handle.agent, proposals[1]!, proposals[1]!.input)).toMatchObject({
    proposal: { phase: 'applied' },
  })
  expect((await f.ctx.trueNorthGrowth.snapshot()).todos).toHaveLength(1)
  await f.handle.dispose()
  const resumed = await f.ctx.agents.resume({ resumeSessionId: SessionId('growth-review') })
  const restored = Object.values(f.ctx.trueNorthBusiness.view(resumed.agent.session).proposals)
  expect(restored).toHaveLength(2)
  expect(restored.every(proposal => proposal.phase === 'applied')).toBe(true)
})

it('retains bounds conflicts as editable suggestions and refuses stale parent confirmation without partial children', async () => {
  const f = await fixture(),
    parent = await f.parent()
  const [proposal] = await f.run('bounds', 'decompose_goal', {
    id: parent,
    suggestions: [{ kind: 'todo', title: 'Too important', importance: 5, planned: '2026-11-20' }],
  })
  expect(await f.ctx.trueNorthBusiness.confirm(f.handle.agent, proposal!, proposal!.input)).toMatchObject({
    proposal: { phase: 'draft', failure: { status: 'rejected', code: 'parentBounds' } },
  })
  const current = f.ctx.trueNorthBusiness.view(f.handle.agent.session).proposals[proposal!.id]!
  expect(
    await f.ctx.trueNorthBusiness.confirm(f.handle.agent, current, { ...current.input, importance: 2 }),
  ).toMatchObject({ proposal: { phase: 'applied' } })
  const [stale] = await f.run('stale', 'decompose_goal', {
    id: parent,
    suggestions: [{ kind: 'task', title: 'Review structure' }],
  })
  await f.apply({ kind: 'updateGoal', id: parent, expectedRevision: 1, input: { name: 'Updated book plan' } })
  expect(await f.ctx.trueNorthBusiness.confirm(f.handle.agent, stale!, stale!.input)).toMatchObject({
    proposal: { phase: 'draft', failure: { status: 'conflict', expectedRevision: '1', actualRevision: '2' } },
  })
  expect((await f.ctx.trueNorthGrowth.snapshot()).tasks).toHaveLength(0)
})

it('validates the complete authored group before logging its first item and preserves native argument error codes', async () => {
  const f = await fixture(),
    parent = await f.parent()
  const proposals = await f.run('invalid-later-item', 'decompose_goal', {
    id: parent,
    suggestions: [
      { kind: 'task', title: 'Valid first' },
      { kind: 'todo', title: '', planned: '2026-02-31' },
    ],
  })
  expect(proposals).toHaveLength(0)
  expect(f.text('invalid-later-item').event.data).toMatchObject({
    error: { name: 'ToolArgsError', code: 'INVALID_ARGS' },
  })
  expect(
    await f.run('too-many-one-kind', 'decompose_goal', {
      id: parent,
      suggestions: [
        { kind: 'task', title: 'One' },
        { kind: 'task', title: 'Two' },
        { kind: 'task', title: 'Three' },
      ],
    }),
  ).toHaveLength(0)
  expect((await f.ctx.trueNorthGrowth.snapshot()).tasks).toHaveLength(0)
})

it('uses the logged runtime date for an omitted todo date and requires confirmation', async () => {
  const f = await fixture(),
    [proposal] = await f.run('buy-milk', 'suggest_todo', {
      title: 'Buy two cartons of milk',
      plannedTime: '18:30',
      note: 'On the way home',
    })
  expect(proposal).toMatchObject({
    kind: 'growth.create-todo',
    phase: 'draft',
    input: { plannedTime: '18:30', note: 'On the way home' },
  })
  const call = f.handle.agent.session
    .snapshotEvents()
    .find(event => event.type === 'tool/call' && event.data.callId === 'buy-milk')!
  const expected = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(call.time))
  expect(proposal!.input.planned).toBe(expected)
  expect((await f.ctx.trueNorthGrowth.snapshot()).todos).toHaveLength(0)
  expect(await f.ctx.trueNorthBusiness.confirm(f.handle.agent, proposal!, proposal!.input)).toMatchObject({
    proposal: { phase: 'applied' },
  })
  expect((await f.ctx.trueNorthGrowth.snapshot()).todos[0]).toMatchObject({
    name: 'Buy two cartons of milk',
    planStartTime: '18:30',
    planEndTime: '18:30',
  })
})

it('bounds the complete hierarchy read result and identifies an oversized omitted parent', async () => {
  const f = await fixture(),
    parent = await f.apply({
      kind: 'createGoal',
      input: { name: 'Extremely detailed goal', description: '计划'.repeat(1000), type: 'vision' },
    })
  await f.run('large-context', 'get_growth_goal', { id: parent.output.id })
  const result = f.text('large-context').text
  expect(Buffer.byteLength(result, 'utf8')).toBeLessThanOrEqual(1024)
  expect(JSON.parse(result)).toMatchObject({ omittedIds: [parent.output.id], records: [] })
  await f.run('find-goal', 'search_goals', { query: 'Extremely' })
  expect(JSON.parse(f.text('find-goal').text)).toMatchObject({ records: [{ id: parent.output.id, revision: 1 }] })
})

it('removes tools and confirmation authority on unload without changing pending business data', async () => {
  const f = await fixture(),
    [proposal] = await f.run('pending-todo', 'suggest_todo', { title: 'Pending review', planned: '2026-11-20' })
  await f.plugin.dispose()
  expect(await f.ctx.trueNorthBusiness.confirm(f.handle.agent, proposal!, proposal!.input)).toEqual({
    status: 'unavailable',
    reason: 'kind-unavailable',
  })
  expect((await f.ctx.trueNorthGrowth.snapshot()).todos).toHaveLength(0)
})

it('decomposes a task whose optional urgency is unset using the original inherited fallback', async () => {
  const f = await fixture(),
    goal = await f.parent(),
    task = await f.apply({ kind: 'createTask', input: { name: 'Draft chapter', goalId: goal, urgency: null } })
  const [proposal] = await f.run('task-without-urgency', 'decompose_task', {
    id: task.output.id,
    suggestions: [{ kind: 'task', title: 'Draft introduction' }],
  })
  expect(proposal!.input.parent).toMatchObject({ urgency: 3 })
  expect(await f.ctx.trueNorthBusiness.confirm(f.handle.agent, proposal!, proposal!.input)).toMatchObject({
    proposal: { phase: 'applied' },
  })
  expect((await f.ctx.trueNorthGrowth.snapshot()).tasks.find(row => row.name === 'Draft introduction')).toMatchObject(
    { parentId: task.output.id, urgency: 3 },
  )
})

it('refuses a changed parent even when all authored fields retain the same request hash', async () => {
  const f = await fixture(),
    first = await f.parent(),
    second = await f.parent(),
    input = { id: first, suggestions: [{ kind: 'task', title: 'Same authored item' }] }
  const [proposal] = await f.run('stable-authored-group', 'decompose_goal', input)
  const captured = proposal!.input.parent
  if (!captured || typeof captured !== 'object' || Array.isArray(captured)) throw new Error('Expected captured parent.')
  await f.ctx.trueNorthBusiness.saveDraft(f.handle.agent, proposal!, {
    ...proposal!.input,
    parent: { ...captured, id: second },
  })
  await f.run('stable-authored-group', 'decompose_goal', input)
  const result = f.handle.agent.session
    .snapshotEvents()
    .findLast(event => event.type === 'tool/result' && event.data.message.toolCallId === 'stable-authored-group')
  expect(result?.data).toMatchObject({ error: { name: 'ToolArgsError', code: 'INVALID_ARGS' } })
  expect((await f.ctx.trueNorthGrowth.snapshot()).tasks).toHaveLength(0)
})

it('refuses an unverifiable earlier request fingerprint without discarding its existing editable item', async () => {
  const f = await fixture(),
    parent = await f.parent(),
    input = { id: parent, suggestions: [{ kind: 'todo', title: 'Retained earlier draft' }] }
  const [proposal] = await f.run('earlier-fingerprint', 'decompose_goal', input)
  await f.ctx.trueNorthBusiness.saveDraft(f.handle.agent, proposal!, {
    ...proposal!.input,
    requestHash: 'earlier-fingerprint-format',
  })
  await f.run('earlier-fingerprint', 'decompose_goal', input)
  const result = f.handle.agent.session
    .snapshotEvents()
    .findLast(event => event.type === 'tool/result' && event.data.message.toolCallId === 'earlier-fingerprint')
  expect(result?.data).toMatchObject({ error: { name: 'ToolArgsError', code: 'INVALID_ARGS' } })
  const current = f.ctx.trueNorthBusiness.view(f.handle.agent.session).proposals[proposal!.id]!
  expect(current.phase).toBe('draft')
  expect(await f.ctx.trueNorthBusiness.confirm(f.handle.agent, current, current.input)).toMatchObject({
    proposal: { phase: 'applied' },
  })
})

it('creates a reviewed standalone goal and scheduled habit exactly once after confirmation', async () => {
  const f = await fixture()
  const [goal] = await f.run('personal-goal', 'suggest_growth_goal', {
    title: 'Run a race', endAt: '2027-12-31T23:59:00+08:00',
  })
  expect(goal?.phase).toBe('draft')
  expect((await f.ctx.trueNorthGrowth.snapshot()).goals).toHaveLength(0)
  const saved = await f.ctx.trueNorthBusiness.saveDraft(f.handle.agent, goal!, { ...goal!.input, title: 'Run a 5K' })
  if (saved.status === 'unavailable') throw new Error('Expected editable goal.')
  await f.ctx.trueNorthBusiness.confirm(f.handle.agent, saved.proposal, saved.proposal.input)
  await f.handle.agent.whenIdle()
  await f.ctx.trueNorthBusiness.confirm(f.handle.agent, saved.proposal, saved.proposal.input)
  await f.handle.agent.whenIdle()
  const [parent] = (await f.ctx.trueNorthGrowth.snapshot()).goals
  expect(f.handle.agent.session.snapshotEvents().filter(event => event.type === 'user/message' &&
    event.data.source.kind === 'true-north-followup')).toHaveLength(1)
  expect(parent).toMatchObject({ name: 'Run a 5K', parentId: null, type: 'vision' })
  const [habit] = await f.run('run-weekly', 'suggest_habit', {
    title: 'Jog', repeatStartDate: '2027-01-04', repeatMode: 'weekly', repeatConfig: { weekdays: [1, 3, 5] },
    reminderTimes: ['19:30'], goalIds: [parent!.id], repeatTimes: 10,
  })
  expect(habit?.phase).toBe('draft')
  expect((await f.ctx.trueNorthGrowth.snapshot()).habits).toHaveLength(0)
  const changed = { ...habit!.input, title: 'Jog 30 minutes', reminderTimes: ['20:00'] }
  await f.ctx.trueNorthBusiness.confirm(f.handle.agent, habit!, changed)
  await f.ctx.trueNorthBusiness.confirm(f.handle.agent, habit!, changed)
  const snapshot = await f.ctx.trueNorthGrowth.snapshot()
  expect(snapshot.habits).toHaveLength(1)
  expect(snapshot.habits[0]).toMatchObject({
    name: 'Jog 30 minutes', goalIds: [parent!.id], reminder: { times: ['20:00'] },
    schedule: { rule: { repeatMode: 'weekly', repeatConfig: { weekdays: [1, 3, 5] }, repeatTimes: 10 } },
  })
  expect(snapshot.todos).toHaveLength(1)
  expect(snapshot.todos[0]).toMatchObject({
    planDate: '2027-01-04', source: { kind: 'habit', id: snapshot.habits[0]!.id },
  })
})

it('dismisses an independent habit without creating a check-in and rejects invalid dates and rules', async () => {
  const f = await fixture()
  const daily = { title: 'Walk', repeatStartDate: '2027-01-01', repeatMode: 'daily' }
  const [habit] = await f.run('daily-walk', 'suggest_habit', daily)
  expect(habit?.input.goalIds).toEqual([])
  await f.ctx.trueNorthBusiness.dismiss(f.handle.agent, habit!)
  expect(await f.run('bad-rule', 'suggest_habit', { ...daily, repeatMode: 'weekly', repeatConfig: { weekdays: [8] } })).toEqual([])
  expect(await f.run('bad-limit', 'suggest_habit', { ...daily, repeatTimes: 2, repeatEndDate: '2027-01-31' })).toEqual([])
  expect(await f.run('bad-goal', 'suggest_growth_goal', {
    title: 'Read', goalType: 'vision', startAt: '2027-03-01T00:00:00Z', endAt: '2027-02-01T00:00:00Z',
  })).toEqual([])
  expect(await f.ctx.trueNorthGrowth.snapshot()).toMatchObject({ goals: [], habits: [], todos: [] })
  const [standalone] = await f.run('standalone', 'suggest_habit', daily)
  await f.ctx.trueNorthBusiness.confirm(f.handle.agent, standalone!, standalone!.input)
  expect(await f.ctx.trueNorthGrowth.snapshot()).toMatchObject({
    goals: [], habits: [{ name: 'Walk', goalIds: [] }], todos: [{ name: 'Walk', source: { kind: 'habit' } }],
  })
})

it('creates one edited repeat and its first occurrence only after confirmation', async () => {
  const f = await fixture()
  const args = {
    title: 'Pay rent', repeatMode: 'monthly', repeatStartDate: '2027-01-01',
    repeatConfig: { monthlyType: 'day', day: 10 }, repeatTimes: 6,
  }
  const [ignored] = await f.run('ignore-rent', 'suggest_repeat_todo', args)
  await f.ctx.trueNorthBusiness.dismiss(f.handle.agent, ignored!)
  const [draft] = await f.run('rent', 'suggest_repeat_todo', args)
  expect(await f.ctx.trueNorthGrowth.snapshot()).toMatchObject({ repeats: [], todos: [] })
  const edited = {
    ...draft!.input, title: 'Pay rent, 320', planStartTime: '08:00',
    rule: {
      repeatMode: args.repeatMode, repeatStartDate: args.repeatStartDate, repeatConfig: { monthlyType: 'day', day: 12 },
      repeatEndMode: 'forTimes', repeatTimes: 6,
    },
  }
  for (let i = 0; i < 2; i++) await f.ctx.trueNorthBusiness.confirm(f.handle.agent, draft!, edited)
  expect(await f.ctx.trueNorthGrowth.snapshot()).toMatchObject({
    repeats: [{ name: 'Pay rent, 320' }], todos: [{ planDate: '2027-01-12', planStartTime: '08:00', source: { kind: 'repeat' } }],
  })
  for (let month = 1; month <= 6; month++) {
    const current = (await f.ctx.trueNorthGrowth.snapshot()).todos.filter(row => row.status === 'todo')
    expect(current).toMatchObject([{ planDate: `2027-0${month}-12` }])
    await f.apply({ kind: 'transition', collection: 'todos', id: current[0]!.id, expectedRevision: 1, action: 'complete' })
  }
  expect((await f.ctx.trueNorthGrowth.snapshot()).repeats[0]).toMatchObject({ status: 'ended', cycleTodoId: null })
})

it('targets the confirmed direct task in a single follow-up turn', async () => {
  const f = await fixture()
  const parentId = await f.parent()
  const [draft] = await f.run('direct-task', 'suggest_growth_task', { title: 'Choose venue', parentKind: 'goal', parentId })
  f.adapter.calls.push({ id: 'nested-task', tool: 'suggest_growth_task', input: { title: 'Bypass', parentKind: 'goal', parentId } })
  await f.ctx.trueNorthBusiness.confirm(f.handle.agent, draft!, draft!.input)
  await f.handle.agent.whenIdle()
  expect(Object.values(f.ctx.trueNorthBusiness.view(f.handle.agent.session).proposals)).toHaveLength(1)
  expect(f.handle.agent.session.snapshotEvents().some(event => event.type === 'tool/result' &&
    event.data.message.toolCallId === 'nested-task' && event.data.message.isError)).toBe(true)
  const [task] = (await f.ctx.trueNorthGrowth.snapshot()).tasks
  expect(task?.name).toBe('Choose venue')
  const messages = f.handle.agent.session.snapshotEvents().filter(event => event.type === 'user/message' &&
    event.data.source.kind === 'true-north-followup')
  expect(messages).toHaveLength(1)
  expect(JSON.stringify(messages)).toContain(task!.id)
})

it('recovers a durable goal whose follow-up could not queue and does not repeat a consumed message', async () => {
  const first = await fixture()
  const [goal] = await first.run('resume-goal', 'suggest_growth_goal', { title: 'Publish a chapter' })
  vi.spyOn(first.handle.agent, 'followup').mockImplementationOnce(() => { throw new Error('Interrupted before enqueue') })
  expect(await first.ctx.trueNorthBusiness.confirm(first.handle.agent, goal!, goal!.input)).toMatchObject({
    proposal: { phase: 'applied' },
  })
  await first.handle.dispose()
  await first.ctx.fiber.dispose()
  for (const count of [1, 0]) {
    const restored = await fixture({ root: first.root, resume: true })
    await restored.handle.agent.whenIdle()
    expect(restored.adapter.requests).toHaveLength(count)
    expect((await restored.ctx.trueNorthGrowth.snapshot()).goals).toHaveLength(1)
    await restored.handle.dispose()
    await restored.ctx.fiber.dispose()
  }
})

it('keeps flexible weekly targets and selected weekdays distinct through decomposition confirmation', async () => {
  const f = await fixture()
  const parent = await f.parent()
  const base = { repeatStartDate: '2026-11-20', repeatEndMode: 'forever' }
  const rules = [
    { ...base, repeatMode: 'weeklyGoal', repeatConfig: { days: 2 } },
    { ...base, repeatMode: 'weekly', repeatConfig: { weekdays: [2, 6] } },
  ]
  const proposals = await f.run('weekly-habits', 'decompose_goal', {
    id: parent, suggestions: rules.map((rule, index) => ({ kind: 'habit', title: 'Train ' + index, rule })),
  })
  expect(proposals).toHaveLength(2)
  for (const proposal of proposals) await f.ctx.trueNorthBusiness.confirm(f.handle.agent, proposal, proposal.input)
  const snapshot = await f.ctx.trueNorthGrowth.snapshot()
  expect(snapshot.habits.map(h => h.schedule.rule)).toEqual(expect.arrayContaining(rules))
  expect(snapshot.todos).toHaveLength(1)
})

it('asks for missing habit frequency and rejects targets outside a seven-day week', async () => {
  const f = await fixture()
  const id = await f.parent()
  for (const days of [undefined, 0, 1.5, 8]) {
    const call = 'frequency-' + String(days)
    const rule = days === undefined ? {} : { rule: {
      repeatMode: 'weeklyGoal', repeatConfig: { days }, repeatEndMode: 'forever', repeatStartDate: '2026-11-20',
    } }
    expect(await f.run(call, 'decompose_goal', {
      id, suggestions: [{ kind: 'habit', title: 'Practice', ...rule }],
    })).toHaveLength(0)
    expect(f.text(call).event.data).toMatchObject({ error: { code: 'INVALID_ARGS' } })
  }
  expect((await f.ctx.trueNorthGrowth.snapshot()).habits).toHaveLength(0)
})
