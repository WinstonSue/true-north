/** Durable proposals, exact confirmation and restart recovery over real Sessions and JSONL storage. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionLogOffset, SessionId } from '@deepseek-ai/dsh-session'
import { createUserMessage, LlmAdapter, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import Workflow from '@deepseek-ai/dsh-true-north-workflow'
import QuerySqlite from '@deepseek-ai/dsh-session-query-sqlite'
import type {
  WorkflowSourceWorkspaceRef,
  WorkflowSourceWorkspaceId,
  WorkflowWorkspaceSourceId,
  WorkflowCompositionId,
} from '@deepseek-ai/dsh-true-north-workflow/types'
import { z } from 'zod'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { proposalSchema, stateSchema } from '../src/schema.ts'
import { proposalSchema as legacyProposalSchema, stateSchema as legacyStateSchema } from './fixtures/schema-before-pending-review.ts'
import { expect, it, onTestFinished, vi } from 'vitest'
import TrueNorthBusiness from '../src/index.ts'
import type { BusinessKind } from '../src/index.ts'
import type { BusinessCommandId, BusinessKindId, BusinessProposal, BusinessReceipt } from '../src/types.ts'

const KIND = brandString<BusinessKindId>('test.create-record')
const inputSchema = z.object({ name: z.string().trim().min(1) }).strict()
type Input = z.infer<typeof inputSchema>

class MockAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  constructor(private readonly script: StreamChunk[][]) {
    super()
  }
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { provider, id: model, name: model }
  }
  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    const chunks = this.script.shift()
    if (!chunks) throw new Error('Business test model script exhausted')
    yield* chunks
  }
}

function textResponse(text: string): StreamChunk[] {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
}

function toolCallResponse(rawId: string, name: string, input: object): StreamChunk[] {
  const id = ToolCallId(rawId)
  const args = JSON.stringify(input)
  return [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: args },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: args } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ]
}

async function fixture(
  options: { root?: string; readOnly?: boolean; workflow?: boolean; execute?: BusinessKind<Input>['execute']; reviewPending?: BusinessKind<Input>['reviewPending'] } = {},
) {
  const root = options.root ?? (await mkdtemp(join(tmpdir(), 'true-north-business-')))
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    if (!options.root) await rm(root, { recursive: true, force: true })
  })
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(Jsonl, { root: join(root, 'sessions'), compression: 'none' })
  await ctx.plugin(RemoteAccess)
  await ctx.plugin(SandboxPolicy, { mode: options.readOnly ? 'read-only' : 'workspace-write', workspaceRoot: root })
  await mountAgentLoopTestHarness(ctx)
  const serviceFiber = await ctx.plugin(TrueNorthBusiness)
  if (options.workflow) {
    await ctx.plugin(Workflow, {
      databasePath: join(root, 'workflow.sqlite'),
      eventBatchSize: 10,
      maxEventAttempts: 3,
      diagnosticTextChars: 100,
      diagnosticArrayItems: 5,
      resourcePageSize: 10, notificationRetryDelayMs: 1000,
    })
    await ctx.plugin(QuerySqlite, { path: join(root, 'query.sqlite'), openAt: 'never' })
  }
  const executed = vi.fn<BusinessKind<Input>['execute']>(
    options.execute ??
      (async (input, id) => ({
        status: 'applied',
        resource: { uri: `tn://test/${id}`, revision: '1' },
        output: { name: input.name },
      })),
  )
  const kindStopping = Promise.withResolvers<undefined>()
  const kindFiber = await ctx.plugin({
    name: 'business-test-kind',
    inject: ['trueNorthBusiness', 'tools'],
    apply(inner: Context) {
      inner.effect(() => {
        const dispose = inner.trueNorthBusiness.registerKind({
          id: KIND, schema: inputSchema, execute: executed,
          ...(options.reviewPending ? { reviewPending: options.reviewPending } : {}),
        })
        return async () => { kindStopping.resolve(undefined); await dispose() }
      })
      inner.tools.register(
        defineTool({
          name: 'test_suggest_items',
          description: 'Propose multiple independent records from one test call.',
          parameters: { names: { type: 'array', items: { type: 'string' }, required: true } },
          output: {
            schema: {
              type: 'object',
              additionalProperties: false,
              properties: { ids: { type: 'array', items: { type: 'string' }, required: true } },
            },
            render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
          },
          async execute(args, execution) {
            const ids: string[] = []
            for (const [index, name] of args.names.entries()) {
              const proposal = await inner.trueNorthBusiness.proposeItem(KIND, name, { name }, execution, String(index))
              const retry = await inner.trueNorthBusiness.proposeItem(KIND, name, { name }, execution, String(index))
              expect(retry).toEqual(proposal)
              await expect(
                inner.trueNorthBusiness.proposeItem(KIND, 'Changed', { name: 'Changed' }, execution, String(index)),
              ).rejects.toThrow('already identifies another suggestion')
              ids.push(proposal.id)
            }
            return { ids }
          },
        }),
      )
      inner.tools.register(
        defineTool({
          name: 'test_suggest',
          description: 'Propose a test record for review.',
          parameters: { name: { type: 'string', required: true } },
          output: {
            schema: {
              type: 'object',
              additionalProperties: false,
              properties: { id: { type: 'string', required: true } },
            },
            render: (_args, value) => [{ type: 'text', text: value.id }],
          },
          async execute(args, execution) {
            const proposal = await inner.trueNorthBusiness.propose(KIND, args.name, args, execution)
            return { id: proposal.id }
          },
        }),
      )
    },
  })
  const script: ConstructorParameters<typeof MockAdapter>[0] = []
  const adapter = new MockAdapter(script)
  ctx.llm.registerAdapter(['mock'], adapter)
  const agentHandle = await ctx.agents.create({
    sessionId: SessionId('business-root'),
    agentOptions: { provider: 'mock', model: 'mock' },
  })
  const agent = agentHandle.agent
  const proposeMany = async (entries: { id: string; name: string }[]): Promise<BusinessProposal[]> => {
    script.push(
      ...entries.map(entry => toolCallResponse(entry.id, 'test_suggest', { name: entry.name })),
      textResponse('Suggestions are ready for review.'),
    )
    agent.followup(
      createUserMessage({
        source: { kind: 'user' },
        content: [{ type: 'text', text: 'Suggest these records for review.' }],
      }),
    )
    await agent.whenIdle()
    return entries.map((entry) => {
      const proposal = ctx.trueNorthBusiness.view(agent.session).proposals[entry.id]
      expect(proposal).toBeDefined()
      return proposal!
    })
  }
  const propose = async (id: string, name = 'First'): Promise<BusinessProposal> =>
    (await proposeMany([{ id, name }]))[0]!
  return {
    root,
    ctx,
    service: ctx.trueNorthBusiness,
    serviceFiber,
    kindFiber,
    kindStopping: kindStopping.promise,
    agent,
    agentHandle,
    propose,
    proposeMany,
    proposeItems: async (id: string, names: string[]): Promise<BusinessProposal[]> => {
      script.push(
        toolCallResponse(id, 'test_suggest_items', { names }),
        textResponse('Independent suggestions are ready.'),
      )
      agent.followup(
        createUserMessage({
          source: { kind: 'user' },
          content: [{ type: 'text', text: 'Suggest these independent items.' }],
        }),
      )
      await agent.whenIdle()
      return Object.values(ctx.trueNorthBusiness.view(agent.session).proposals)
    },
    executed,
    adapter,
  }
}

it('keeps multiple suggestions in one turn and persists edits without executing a domain command', async () => {
  const f = await fixture()
  const [first, second] = await f.proposeMany([
    { id: 'first', name: 'First' },
    { id: 'second', name: 'Second' },
  ])
  expect(first?.turn).toBe(second?.turn)
  expect(Object.keys(f.service.view(f.agent.session).proposals)).toEqual(['first', 'second'])
  const saved = await f.service.saveDraft(f.agent, first!, { name: ' Edited ' })
  expect(saved).toMatchObject({
    status: 'updated',
    proposal: { revision: 2, input: { name: 'Edited' }, phase: 'draft' },
  })
  expect(f.executed).not.toHaveBeenCalled()
  expect(await f.service.confirm(f.agent, first!, { name: 'stale' })).toMatchObject({
    status: 'conflict',
    proposal: { revision: 2 },
  })
  expect(f.executed).not.toHaveBeenCalled()
})

it('links existing suggestions as one-off drafts and reads their decisions after the root Session closes', async () => {
  const f = await fixture({ workflow: true })
  const proposal = await f.propose('source-for-composition')
  const reference: WorkflowSourceWorkspaceRef = {
    source: brandString<WorkflowWorkspaceSourceId>('business.proposal'),
    id: brandString<WorkflowSourceWorkspaceId>(JSON.stringify([f.agent.id, proposal.id])),
  }
  expect(await f.ctx.trueNorthWorkflow.sourceWorkspace(reference)).toMatchObject({
    phase: 'draft',
    input: { name: 'First' },
    receipt: null,
  })
  const id = brandString<WorkflowCompositionId>('one-off-existing-proposal')
  const input = { title: 'Existing suggestion plan', nodes: [{ key: 'suggestion', workspace: reference }], edges: [] }
  expect(await f.ctx.trueNorthWorkflow.composeDraft(id, input)).toMatchObject({
    status: 'updated',
    value: { revision: 1 },
  })
  expect(f.executed).not.toHaveBeenCalled()
  expect((await f.ctx.trueNorthWorkflow.snapshot()).definitions).toEqual([])
  expect(await f.ctx.trueNorthWorkflow.activateComposition(id, 1, true)).toMatchObject({
    status: 'updated',
    value: { status: 'awaiting_interaction', origin: { kind: 'composition' } },
  })
  await f.service.confirm(f.agent, proposal, { name: 'Reviewed source' })
  await expect.poll(async () => (await f.ctx.trueNorthWorkflow.snapshot()).plans[0]?.status).toBe('completed')
  await f.agentHandle.dispose()
  expect(f.ctx.sessions.get(f.agent.id)).toBeUndefined()
  const read = vi.spyOn(f.ctx.sessionPersistence, 'open')
  onTestFinished(() => {
    read.mockRestore()
  })
  expect(await f.ctx.trueNorthWorkflow.sourceWorkspace(reference)).toMatchObject({
    phase: 'applied',
    input: { name: 'Reviewed source' },
    receipt: { output: { name: 'Reviewed source' } },
  })
  expect(f.ctx.sessions.get(f.agent.id)).toBeUndefined()
  const reads = read.mock.calls.length
  expect(await f.ctx.trueNorthWorkflow.sourceWorkspace(reference)).toMatchObject({ phase: 'applied' })
  expect(read.mock.calls.length).toBe(reads)
  expect(f.executed).toHaveBeenCalledOnce()
  const detached = await f.ctx.trueNorthWorkflow.sourceWorkspace(reference)
  detached!.input.name = 'Changed reader value'
  expect(await f.ctx.trueNorthWorkflow.sourceWorkspace(reference)).toMatchObject({ input: { name: 'Reviewed source' } })
  await f.serviceFiber.dispose()
  await expect(f.ctx.trueNorthWorkflow.sourceWorkspace(reference)).rejects.toMatchObject({
    code: 'business-workflow/resource-unavailable',
  })
})

it('requires a live applied suggestion checkpoint before activation and permits an unchanged retry', async () => {
  const f = await fixture({ workflow: true })
  const proposal = await f.propose('checkpoint-source')
  await f.service.confirm(f.agent, proposal, { name: 'Reviewed source' })
  await f.ctx.trueNorthWorkflow.recover()
  const reference: WorkflowSourceWorkspaceRef = {
    source: brandString<WorkflowWorkspaceSourceId>('business.proposal'),
    id: brandString<WorkflowSourceWorkspaceId>(JSON.stringify([f.agent.id, proposal.id])),
  }
  const id = brandString<WorkflowCompositionId>('checkpoint-activation')
  await f.ctx.trueNorthWorkflow.composeDraft(id, {
    title: 'Checkpoint source',
    nodes: [{ key: 'source', workspace: reference }],
    edges: [],
  })
  const entered = Promise.withResolvers<undefined>(),
    release = Promise.withResolvers<undefined>()
  const flush = vi.spyOn(f.ctx.sessions, 'flush').mockImplementationOnce(async () => {
    entered.resolve(undefined)
    await release.promise
    throw new Error('Checkpoint unavailable')
  })
  onTestFinished(() => {
    release.resolve(undefined)
    flush.mockRestore()
  })
  const activation = f.ctx.trueNorthWorkflow.activateComposition(id, 1, true)
  const rejected = expect(activation).rejects.toMatchObject({ code: 'business/persistence' })
  await entered.promise
  expect((await f.ctx.trueNorthWorkflow.snapshot()).plans).toEqual([])
  release.resolve(undefined)
  await rejected
  expect((await f.ctx.trueNorthWorkflow.snapshot()).plans).toEqual([])
  expect(await f.ctx.trueNorthWorkflow.activateComposition(id, 1, true)).toMatchObject({
    status: 'updated',
    value: { status: 'completed' },
  })
  expect(f.executed).toHaveBeenCalledOnce()
})

it('checkpoints the exact confirmation before execution and applies rapid confirmations only once', async () => {
  const f = await fixture()
  const proposal = await f.propose('confirm')
  const outcomes = await Promise.all([
    f.service.confirm(f.agent, proposal, { name: 'Edited' }),
    f.service.confirm(f.agent, proposal, { name: 'Edited' }),
  ])
  expect(outcomes.map(result => result.status)).toEqual(['updated', 'updated'])
  expect(f.executed).toHaveBeenCalledTimes(1)
  expect(f.executed.mock.calls[0]?.[0]).toEqual({ name: 'Edited' })
  const events = f.agent.session.snapshotEvents().filter(event => event.type === 'business/proposal')
  expect(events.map(event => event.data.proposal.phase)).toEqual(['draft', 'committing', 'applied'])
  expect(outcomes[0]).toMatchObject({ proposal: { phase: 'applied', receipt: { output: { name: 'Edited' } } } })
  await f.agentHandle.dispose()
  const resumed = await f.ctx.agents.resume({ resumeSessionId: f.agent.id })
  expect(f.service.view(resumed.agent.session).proposals.confirm).toMatchObject({ phase: 'applied' })
})

it('retains the attempt identity after an unknown outcome and retries without accepting changed input', async () => {
  const ledger = new Map<BusinessCommandId, BusinessReceipt>()
  let writes = 0
  const f = await fixture({
    execute: async (input, id) => {
      const existing = ledger.get(id)
      if (existing) return { ...existing, status: 'noop' }
      writes++
      ledger.set(id, { status: 'applied', resource: { uri: 'tn://test/committed', revision: '1' }, output: input })
      throw new Error('Connection lost after commit')
    },
  })
  const warn = vi.spyOn(f.ctx.logger, 'warn').mockImplementation(() => {})
  onTestFinished(() => {
    warn.mockRestore()
  })
  const proposal = await f.propose('uncertain')
  expect(await f.service.confirm(f.agent, proposal, proposal.input)).toMatchObject({
    status: 'unconfirmed',
    proposal: { phase: 'committing' },
  })
  const pending = f.service.view(f.agent.session).proposals.uncertain!
  expect(await f.service.dismiss(f.agent, pending)).toMatchObject({ status: 'conflict' })
  expect(await f.service.confirm(f.agent, pending, { name: 'Changed' })).toMatchObject({ status: 'conflict' })
  await f.agentHandle.dispose()
  const resumed = await f.ctx.agents.resume({ resumeSessionId: f.agent.id })
  const restored = f.service.view(resumed.agent.session).proposals.uncertain!
  expect(await f.service.confirm(resumed.agent, restored, restored.input)).toMatchObject({
    status: 'updated',
    proposal: { phase: 'applied', receipt: { status: 'noop' } },
  })
  expect(writes).toBe(1)
  expect(f.executed.mock.calls[0]?.[1]).toBe(f.executed.mock.calls[1]?.[1])
})

it('does not call a domain executor when confirmation cannot be made durable', async () => {
  const f = await fixture()
  const proposal = await f.propose('flush')
  const release = f.ctx.on('session/flush', () => {
    throw new Error('Storage unavailable')
  })
  await expect(f.service.confirm(f.agent, proposal, proposal.input)).rejects.toMatchObject({
    code: 'business/persistence',
  })
  expect(f.executed).not.toHaveBeenCalled()
  release()
  expect(await f.service.confirm(f.agent, proposal, proposal.input)).toMatchObject({
    status: 'updated',
    proposal: { phase: 'applied' },
  })
})

it('keeps known no-write conflicts editable and enforces read-only mode in confirmation', async () => {
  const f = await fixture({ execute: async () => ({ status: 'conflict', expectedRevision: '1', actualRevision: '2' }) })
  const proposal = await f.propose('conflict')
  expect(await f.service.confirm(f.agent, proposal, proposal.input)).toMatchObject({
    status: 'updated',
    proposal: { phase: 'draft', revision: 3, failure: { status: 'conflict' } },
  })
  const readOnly = await fixture({ readOnly: true })
  const readOnlyProposal = await readOnly.propose('read-only')
  expect(await readOnly.service.confirm(readOnly.agent, readOnlyProposal, readOnlyProposal.input)).toEqual({
    status: 'unavailable',
    reason: 'read-only',
  })
  expect(readOnly.executed).not.toHaveBeenCalled()
})

it('drains an admitted confirmation before releasing its domain registration', async () => {
  const started = Promise.withResolvers<undefined>()
  const finish = Promise.withResolvers<BusinessReceipt>()
  onTestFinished(() => {
    finish.resolve({ status: 'applied', resource: { uri: 'tn://test/finished', revision: '1' }, output: {} })
  })
  const f = await fixture({
    execute: async () => {
      started.resolve(undefined)
      return finish.promise
    },
  })
  const proposal = await f.propose('drain')
  const confirmation = f.service.confirm(f.agent, proposal, proposal.input)
  await started.promise
  let released = false
  const disposing = f.kindFiber.dispose().then(() => {
    released = true
  })
  expect(released).toBe(false)
  finish.resolve({ status: 'applied', resource: { uri: 'tn://test/finished', revision: '1' }, output: {} })
  expect(await confirmation).toMatchObject({ status: 'updated', proposal: { phase: 'applied' } })
  await disposing
  expect(released).toBe(true)
  expect(await f.service.confirm(f.agent, proposal, proposal.input)).toMatchObject({
    status: 'unavailable',
    reason: 'kind-unavailable',
  })
})

it('logs a confirmed receipt in the next model request and acknowledges it once', async () => {
  const f = await fixture()
  const proposal = await f.propose('receipt')
  await f.service.confirm(f.agent, proposal, proposal.input)
  await f.proposeMany([])
  const notices = () =>
    f.agent.session
      .snapshotEvents()
      .filter(event => event.type === 'user/message' && event.data.source.kind === 'true-north-business')
  expect(notices()).toHaveLength(1)
  expect(JSON.stringify(f.adapter.requests.at(-1)?.messages)).toContain(
    'Only applied receipts confirm a business write',
  )
  expect(JSON.stringify(notices())).toContain('tn://test/')
  await f.proposeMany([])
  expect(notices()).toHaveLength(1)
})

it('independently edits and confirms sibling suggestions from one actual native call and restores their decisions', async () => {
  const f = await fixture()
  const proposals = await f.proposeItems('one-call', ['First', 'Second'])
  expect(proposals).toHaveLength(2)
  expect(new Set(proposals.map(value => value.id)).size).toBe(2)
  expect(proposals.map(value => value.turn)).toEqual([1, 1])
  expect(f.agent.session.snapshotEvents().filter(event => event.type === 'tool/call')).toHaveLength(1)
  expect(f.agent.session.snapshotEvents().filter(event => event.type === 'business/proposal')).toHaveLength(2)
  const results = f.agent.session.snapshotEvents().filter(event => event.type === 'tool/result')
  expect(results[0]?.data.message.isError).toBeFalsy()
  expect(f.executed).not.toHaveBeenCalled()
  const first = proposals[0]!,
    second = proposals[1]!
  const saved = await f.service.saveDraft(f.agent, first, { name: 'Edited first' })
  expect(saved.status).toBe('updated')
  if (saved.status !== 'updated') throw new Error('The first suggestion was not saved')
  expect((await f.service.confirm(f.agent, saved.proposal, saved.proposal.input)).status).toBe('updated')
  expect((await f.service.dismiss(f.agent, second)).status).toBe('updated')
  expect(f.executed).toHaveBeenCalledOnce()
  await f.agentHandle.dispose()
  const restored = await f.ctx.agents.resume({
    resumeSessionId: SessionId('business-root'),
    agentOptions: { provider: 'mock', model: 'mock' },
  })
  const view = f.service.view(restored.agent.session)
  expect(view.proposals[first.id]).toMatchObject({ phase: 'applied', input: { name: 'Edited first' } })
  expect(view.proposals[second.id]).toMatchObject({ phase: 'dismissed', input: { name: 'Second' } })
  expect(f.executed).toHaveBeenCalledOnce()
})


it('re-reviews only a pending command, preserves its identity and restores the reviewed continuation after restart', async () => {
  const hook = vi.fn<NonNullable<BusinessKind<Input>['reviewPending']>>().mockResolvedValue(undefined)
  let attempts = 0
  const f = await fixture({
    reviewPending: hook,
    execute: async (input, id) => {
      if (++attempts === 1) throw new Error('The first effect committed but its continuation needs review')
      return { status: 'noop', resource: { uri: `tn://test/${id}`, revision: '1' }, output: input }
    },
  })
  const draft = await f.propose('review-continuation')
  await f.service.confirm(f.agent, draft, draft.input)
  const pending = f.service.view(f.agent.session).proposals[draft.id]!
  if (pending.phase !== 'committing') throw new Error('The command did not remain pending')
  const approved = await f.service.reviewPending(f.agent, pending, { name: ' Reviewed continuation ' })
  expect(approved).toMatchObject({ status: 'updated', proposal: {
    phase: 'committing', revision: pending.revision + 1, commandId: pending.commandId,
    input: { name: 'Reviewed continuation' }, pendingReview: { fromRevision: pending.revision },
  } })
  expect(hook).toHaveBeenCalledExactlyOnceWith(pending.input, { name: 'Reviewed continuation' }, pending.commandId)
  expect(f.executed).toHaveBeenCalledOnce()
  const count = f.agent.session.snapshotEvents().length
  expect(await f.service.reviewPending(f.agent, pending, { name: 'Reviewed continuation' })).toEqual(approved)
  expect(f.agent.session.snapshotEvents()).toHaveLength(count)
  expect(hook).toHaveBeenCalledOnce()
  expect(await f.service.reviewPending(f.agent, draft, { name: 'Reviewed continuation' })).toMatchObject({ status: 'conflict' })
  expect(await f.service.reviewPending(f.agent, pending, { name: 'Different retry' })).toMatchObject({ status: 'conflict' })
  await f.agentHandle.dispose()
  const restored = await f.ctx.agents.resume({ resumeSessionId: f.agent.id })
  const reviewed = f.service.view(restored.agent.session).proposals[draft.id]!
  expect(reviewed).toEqual(approved.status === 'updated' ? approved.proposal : null)
  expect(await f.service.confirm(restored.agent, reviewed, reviewed.input)).toMatchObject({
    status: 'updated', proposal: { phase: 'applied', commandId: pending.commandId, receipt: { status: 'noop' } },
  })
  expect(f.executed.mock.calls[1]).toEqual([{ name: 'Reviewed continuation' }, pending.commandId])
})

it('rejects unsupported and invalid pending reviews without editing or invoking the executor', async () => {
  const f = await fixture({ execute: async () => { throw new Error('Unconfirmed') } })
  const draft = await f.propose('unsupported-review')
  expect(await f.service.reviewPending(f.agent, draft, draft.input)).toMatchObject({ status: 'conflict' })
  await f.service.confirm(f.agent, draft, draft.input)
  const pending = f.service.view(f.agent.session).proposals[draft.id]!
  const count = f.agent.session.snapshotEvents().length
  await expect(f.service.reviewPending(f.agent, pending, { name: 'Replacement' })).rejects.toMatchObject({ code: 'business/invalid-input' })
  expect(f.agent.session.snapshotEvents()).toHaveLength(count)
  expect(f.executed).toHaveBeenCalledOnce()
  const hook = vi.fn<NonNullable<BusinessKind<Input>['reviewPending']>>().mockRejectedValue(
    new RemoteError('business/invalid-input', 'The first effect fields must remain unchanged', {}),
  )
  const g = await fixture({ reviewPending: hook, execute: async () => { throw new Error('Unconfirmed') } })
  const original = await g.propose('rejected-review')
  await g.service.confirm(g.agent, original, original.input)
  const current = g.service.view(g.agent.session).proposals[original.id]!
  await expect(g.service.reviewPending(g.agent, current, { name: 'Different effect' })).rejects.toMatchObject({ code: 'business/invalid-input' })
  await expect(g.service.reviewPending(g.agent, current, { name: '' })).rejects.toMatchObject({ code: 'business/invalid-input' })
  expect(hook).toHaveBeenCalledOnce()
  expect(g.service.view(g.agent.session).proposals[original.id]).toEqual(current)
  expect(g.executed).toHaveBeenCalledOnce()
})

it('keeps a failed pending-review checkpoint frozen for exact retry without revalidating or executing', async () => {
  const hook = vi.fn<NonNullable<BusinessKind<Input>['reviewPending']>>().mockResolvedValue(undefined)
  const f = await fixture({ reviewPending: hook, execute: async () => { throw new Error('Unconfirmed') } })
  const draft = await f.propose('review-checkpoint')
  await f.service.confirm(f.agent, draft, draft.input)
  const pending = f.service.view(f.agent.session).proposals[draft.id]!
  const removeFailure = f.ctx.on('session/flush', () => { throw new Error('Checkpoint unavailable') })
  await expect(f.service.reviewPending(f.agent, pending, { name: 'Reviewed' })).rejects.toMatchObject({ code: 'business/persistence' })
  expect(f.service.view(f.agent.session).proposals[draft.id]).toMatchObject({
    phase: 'committing', input: { name: 'Reviewed' }, pendingReview: { fromRevision: pending.revision },
  })
  expect(await f.service.reviewPending(f.agent, pending, { name: 'Another input' })).toMatchObject({ status: 'conflict' })
  removeFailure()
  expect(await f.service.reviewPending(f.agent, pending, { name: 'Reviewed' })).toMatchObject({ status: 'updated' })
  expect(hook).toHaveBeenCalledOnce()
  expect(f.executed).toHaveBeenCalledOnce()
})

it('drains a pending-review validator and stops before appending when its domain registration unloads', async () => {
  const entered = Promise.withResolvers<undefined>(), release = Promise.withResolvers<undefined>()
  const hook = vi.fn<NonNullable<BusinessKind<Input>['reviewPending']>>(async () => {
    entered.resolve(undefined)
    await release.promise
  })
  const f = await fixture({ reviewPending: hook, execute: async () => { throw new Error('Unconfirmed') } })
  onTestFinished(() => { release.resolve(undefined) })
  const draft = await f.propose('review-unload')
  await f.service.confirm(f.agent, draft, draft.input)
  const pending = f.service.view(f.agent.session).proposals[draft.id]!
  const reviewing = f.service.reviewPending(f.agent, pending, { name: 'Reviewed' })
  await entered.promise
  const disposing = f.kindFiber.dispose()
  await f.kindStopping
  expect(await f.service.reviewPending(f.agent, pending, { name: 'Other review' })).toMatchObject({ status: 'unavailable', reason: 'kind-unavailable' })
  release.resolve(undefined)
  expect(await reviewing).toMatchObject({ status: 'unavailable', reason: 'kind-unavailable' })
  await disposing
  expect(f.service.view(f.agent.session).proposals[draft.id]).toEqual(pending)
  expect(f.executed).toHaveBeenCalledOnce()
})

it('preserves legacy checkpoints and rejects unmarked or mismatched pending-review transitions', async () => {
  const f = await fixture({
    reviewPending: async () => {},
    execute: async (input) => {
      if (input.name === 'Pending') throw new Error('Unconfirmed')
      if (input.name === 'Conflict') return { status: 'conflict', expectedRevision: '1', actualRevision: '2' }
      return { status: 'applied', resource: { uri: 'tn://test/legacy', revision: '1' }, output: input }
    },
  })
  const [draft, conflict, applied, dismissed] = await f.proposeMany([
    { id: 'legacy-pending', name: 'Pending' }, { id: 'legacy-conflict', name: 'Conflict' },
    { id: 'legacy-applied', name: 'Applied' }, { id: 'legacy-dismissed', name: 'Dismissed' },
  ])
  const saved = await f.service.saveDraft(f.agent, draft!, draft!.input)
  if (saved.status !== 'updated') throw new Error('The draft was not saved')
  await f.service.confirm(f.agent, saved.proposal, saved.proposal.input)
  await f.service.confirm(f.agent, conflict!, conflict!.input)
  await f.service.confirm(f.agent, applied!, applied!.input)
  await f.service.dismiss(f.agent, dismissed!)
  const checkpoint = f.ctx.sessionProjections.checkpoint(f.agent.session)
  const row = checkpoint.trueNorthBusiness!
  expect(row.ver).toBe(2)
  const { followups, ...legacy } = stateSchema.parse(row.val)
  expect(followups).toEqual({})
  expect(legacyStateSchema.safeParse(legacy).success).toBe(true)
  const oldEvents = f.agent.session.snapshotEvents()
  for (const event of oldEvents) if (event.type === 'business/proposal') {
    expect(legacyProposalSchema.safeParse(event.data.proposal).success).toBe(true)
    expect(proposalSchema.safeParse(event.data.proposal).success).toBe(true)
  }
  const current = f.service.view(f.agent.session).proposals[draft!.id]!
  await f.service.reviewPending(f.agent, current, { name: 'Approved continuation' })
  const events = f.agent.session.snapshotEvents()
  const reviewEvent = events.findLast(event => event.type === 'business/proposal')
  if (reviewEvent?.type !== 'business/proposal') throw new Error('The reviewed snapshot was not recorded')
  expect(legacyProposalSchema.safeParse(reviewEvent.data.proposal).success).toBe(false)
  expect(proposalSchema.safeParse(reviewEvent.data.proposal).success).toBe(true)
  const registry = f.ctx.sessionProjections, session = f.agent.session
  const full = registry.restore({}, events, SessionLogOffset(0), session.header, session.inheritedEventCount)
  const suffix = registry.restore(
    checkpoint, events.filter(event => event.seq > row.seq), SessionLogOffset(row.seq + 1), session.header, session.inheritedEventCount,
  )
  expect(suffix.checkpoint.trueNorthBusiness).toEqual(full.checkpoint.trueNorthBusiness)
  expect(stateSchema.parse(full.checkpoint.trueNorthBusiness!.val).view.failure).toBeNull()
  const mismatched = { ...checkpoint, trueNorthBusiness: { ...row, ver: 99 } }
  expect(registry.restoreFloor(mismatched)).toBe(0)
  expect(registry.restore(mismatched, events, SessionLogOffset(0), session.header, session.inheritedEventCount)
    .checkpoint.trueNorthBusiness).toEqual(full.checkpoint.trueNorthBusiness)
  if (reviewEvent.data.proposal.phase !== 'committing') throw new Error('The review created another phase')
  const reviewed = reviewEvent.data.proposal
  expect(proposalSchema.safeParse({ ...reviewed, pendingReview: { fromRevision: reviewed.revision } }).success).toBe(false)
  const unmarked = { ...reviewed }
  delete unmarked.pendingReview
  const invalid = [
    unmarked,
    { ...reviewed, pendingReview: { fromRevision: current.revision - 1 } },
    { ...reviewed, commandId: brandString<BusinessCommandId>('another-command') },
    { ...reviewed, title: 'Changed title' },
    { ...reviewed, kind: brandString<BusinessKindId>('another-kind') },
    { ...reviewed, turn: reviewed.turn + 1 },
    { ...reviewed, revision: reviewed.revision + 1 },
  ]
  for (const proposal of invalid) {
    const restored = registry.restore(
      checkpoint, [{ ...reviewEvent, data: { ...reviewEvent.data, proposal } }],
      SessionLogOffset(row.seq + 1), session.header, session.inheritedEventCount,
    )
    expect(stateSchema.parse(restored.checkpoint.trueNorthBusiness!.val).view.failure).toBe('invalid-record')
  }
  expect(f.executed).toHaveBeenCalledTimes(3)
})


it('requires current owner access, a writable live root and a valid committing revision before reviewing', async () => {
  const hook = vi.fn<NonNullable<BusinessKind<Input>['reviewPending']>>().mockResolvedValue(undefined)
  const f = await fixture({ reviewPending: hook, execute: async () => { throw new Error('Unconfirmed') } })
  const draft = await f.propose('review-permissions')
  await f.service.confirm(f.agent, draft, draft.input)
  const pending = f.service.view(f.agent.session).proposals[draft.id]!
  const access = vi.spyOn(f.ctx.remoteAccess, 'allows').mockReturnValue(false)
  onTestFinished(() => { access.mockRestore() })
  expect(await f.service.reviewPending(f.agent, pending, { name: 'Reviewed' })).toEqual({ status: 'unavailable', reason: 'access-denied' })
  access.mockRestore()
  const policy = f.ctx.sandboxPolicy.resolve.bind(f.ctx.sandboxPolicy)
  const readOnly = vi.spyOn(f.ctx.sandboxPolicy, 'resolve').mockImplementation(request => ({ ...policy(request), mode: 'read-only' }))
  onTestFinished(() => { readOnly.mockRestore() })
  expect(await f.service.reviewPending(f.agent, pending, { name: 'Reviewed' })).toEqual({ status: 'unavailable', reason: 'read-only' })
  readOnly.mockRestore()
  expect(hook).not.toHaveBeenCalled()
  expect(f.service.view(f.agent.session).proposals[draft.id]).toEqual(pending)
  await f.agentHandle.dispose()
  expect(await f.service.reviewPending(f.agent, pending, { name: 'Reviewed' })).toEqual({ status: 'unavailable', reason: 'closed' })
  expect(f.executed).toHaveBeenCalledOnce()
})

it('bridges storage maintenance RPC calls when registered and respects global access and disposal', async () => {
  const f = await fixture()
  expect(await f.service.maintenanceOverview()).toEqual({
    available: false, lastRunAt: null, lastError: null, lastDeleted: null, backups: [],
  })
  expect(await f.service.pruneStorage()).toEqual({ status: 'unavailable', reason: 'not-configured' })
  expect(await f.service.createLocalBackup()).toEqual({ status: 'unavailable', reason: 'not-configured' })

  const sampleBackup = {
    name: 'backup-20261211-040000-1234',
    createdAt: '2026-12-11T04:00:00.000Z',
    databases: ['true-north.sqlite', 'accounts.sqlite'],
    fileCount: 2,
    totalBytes: 2048,
  }
  const dispose = f.service.registerMaintenance({
    status: () => ({
      lastSummary: { scannedDatabases: ['true-north.sqlite'], deletedByTable: { expense_receipt: 3 }, totalDeleted: 3 },
      lastRunAt: '2026-12-11T04:00:00.000Z',
      lastError: null,
    }),
    pruneNow: async () => ({ scannedDatabases: ['true-north.sqlite'], deletedByTable: { expense_receipt: 5 }, totalDeleted: 5 }),
    createManagedBackup: async () => sampleBackup,
    listManagedBackups: async () => [sampleBackup],
  })

  expect(await f.service.maintenanceOverview()).toEqual({
    available: true,
    lastRunAt: '2026-12-11T04:00:00.000Z',
    lastError: null,
    lastDeleted: 3,
    backups: [sampleBackup],
  })
  expect(await f.service.pruneStorage()).toEqual({
    status: 'ok', totalDeleted: 5, scannedDatabases: ['true-north.sqlite'], deletedByTable: { expense_receipt: 5 },
  })
  expect(await f.service.createLocalBackup()).toEqual({ status: 'ok', backup: sampleBackup })

  const access = vi.spyOn(f.ctx.remoteAccess, 'allows').mockReturnValue(false)
  onTestFinished(() => { access.mockRestore() })
  expect(await f.service.pruneStorage()).toEqual({ status: 'unavailable', reason: 'access-denied' })
  expect(await f.service.createLocalBackup()).toEqual({ status: 'unavailable', reason: 'access-denied' })
  access.mockRestore()

  dispose()
  expect((await f.service.maintenanceOverview()).available).toBe(false)
})
