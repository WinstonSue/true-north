/** Model drafting is current-conversation scoped and cannot authorize queued writes. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { SessionId } from '@deepseek-ai/dsh-session'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { brandString } from '@deepseek-ai/dsh-brand'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import Business from '@deepseek-ai/dsh-true-north-business'
import type { BusinessKindId, BusinessProposalId } from '@deepseek-ai/dsh-true-north-business/types'
import Workflow from '@deepseek-ai/dsh-true-north-workflow'
import { expect, it, onTestFinished } from 'vitest'
import * as WorkflowAgent from '../src/index.ts'

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'true-north-workflow-tools-'))
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(Jsonl, { root: join(root, 'sessions'), compression: 'none' })
  await ctx.plugin(RemoteAccess)
  await ctx.plugin(SandboxPolicy, { mode: 'workspace-write', workspaceRoot: root })
  await mountAgentLoopTestHarness(ctx)
  await ctx.plugin(Business)
  await ctx.plugin(Workflow, {
    databasePath: join(root, 'workflow.sqlite'),
    eventBatchSize: 10,
    maxEventAttempts: 3,
    diagnosticTextChars: 100,
    diagnosticArrayItems: 5,
    resourcePageSize: 10, notificationRetryDelayMs: 1000,
  })
  ctx.effect(() =>
    ctx.trueNorthBusiness.registerKind({
      id: brandString<BusinessKindId>('test.source'),
      schema: z.object({ amount: z.number() }),
      async execute() {
        throw new Error('Drafting cannot confirm source suggestions')
      },
    }),
  )
  const handle = await ctx.agents.create({
    sessionId: SessionId('workflow-tool-root'),
    agentOptions: { provider: 'test', model: 'test' },
  })
  for (const id of ['first', 'second'])
    handle.agent.session.append('business/proposal', {
      kind: 'business/proposal',
      version: 1,
      proposal: {
        id: brandString<BusinessProposalId>(id),
        revision: 1,
        kind: brandString<BusinessKindId>('test.source'),
        title: id,
        turn: 0,
        phase: 'draft',
        input: { amount: 2 },
      },
    })
  ctx.effect(() =>
    ctx.trueNorthWorkflow.registerProvider({
      namespace: 'business',
      workspaceSources: {
        proposal: {
          async resolve() {
            return { title: 'Source', kind: 'test.source', revision: 1, phase: 'draft', input: {}, receipt: null }
          },
        },
      },
    }),
  )
  ctx.effect(() =>
    ctx.trueNorthWorkflow.registerProvider({
      namespace: 'test',
      commands: {
        read: {
          readOnly: true,
          inputSchema: { type: 'object', properties: { amount: { type: 'number' } } },
          async execute() {
            throw new Error('Drafting cannot execute queued commands')
          },
        },
      },
    }),
  )
  const plugin = await ctx.plugin(WorkflowAgent, { maxResults: 50, maxOutputBytes: 1024 })
  const call = async (id: string, name: string, input: object, owningAgent = true) => {
    const result = await ctx.tools.execute({
      calls: [{ type: 'tool-call', id: ToolCallId(id), name, arguments: JSON.stringify(input) }],
      signal: new AbortController().signal,
      ...(owningAgent ? { agent: handle.agent } : {}),
    })
    return result.results[0]!.result
  }
  const request = {
    title: 'Reviewed queue',
    sources: [
      { key: 'a', suggestionId: 'first' },
      { key: 'b', suggestionId: 'second' },
    ],
    edges: [
      {
        key: 'connection',
        from: 'a',
        to: 'b',
        commands: [
          { commandId: 'test.read', input: {}, bindings: [{ from: 'nodes.a.input.amount', to: 'input.amount' }] },
        ],
      },
    ],
  }
  return { ctx, plugin, handle, call, request }
}

it('creates only a durable current-root draft and keeps an exact call identity on replay', async () => {
  const f = await fixture()
  expect(await f.call('draft', 'suggest_workflow', f.request)).toMatchObject({ isError: false })
  const before = await f.ctx.trueNorthWorkflow.snapshot()
  expect(before.compositions).toHaveLength(1)
  expect(before.compositions[0]?.nodes[0]?.workspace.id).toBe(JSON.stringify([f.handle.agent.session.id, 'first']))
  expect(before.plans).toEqual([])
  const first = f.ctx.trueNorthBusiness.view(f.handle.agent.session).proposals.first!
  await f.ctx.trueNorthBusiness.dismiss(f.handle.agent, first)
  expect(await f.call('draft', 'suggest_workflow', f.request)).toMatchObject({ isError: false })
  expect((await f.ctx.trueNorthWorkflow.snapshot()).compositions).toEqual(before.compositions)
  expect(f.ctx.trueNorthBusiness.view(f.handle.agent.session).proposals.first?.phase).toBe('dismissed')
  expect(await f.call('another-draft', 'suggest_workflow', f.request)).toMatchObject({ isError: true })
})

it('rejects absent current-conversation suggestions and missing root context without creating intent', async () => {
  const f = await fixture()
  expect(
    await f.call('foreign', 'suggest_workflow', {
      ...f.request,
      sources: [{ key: 'a', suggestionId: 'another-conversation' }],
    }),
  ).toMatchObject({ isError: true, error: { info: { name: 'ToolArgsError', code: 'INVALID_ARGS' } } })
  expect(await f.call('no-root', 'suggest_workflow', f.request, false)).toMatchObject({
    isError: true,
    error: { info: { name: 'ToolContextUnavailableError', code: 'TOOL_CONTEXT_UNAVAILABLE' } },
  })
  expect((await f.ctx.trueNorthWorkflow.snapshot()).compositions).toEqual([])
})

it('bounds discovery results and removes both native tools on plugin unload', async () => {
  const f = await fixture()
  const result = await f.call('read', 'read_workflow_capabilities', {})
  expect(result).toMatchObject({ isError: false })
  if (result.isError) throw new Error('Expected capability discovery')
  const block = result.content.find(block => block.type === 'text')
  if (!block || block.type !== 'text') throw new Error('Expected capability JSON')
  expect(Buffer.byteLength(block.text, 'utf8')).toBeLessThanOrEqual(1024)
  expect(JSON.parse(block.text)).toMatchObject({
    collection: 'workflow-capabilities',
    records: [expect.objectContaining({ id: 'test.read' })],
  })
  await f.plugin.dispose()
  for (const name of ['read_workflow_capabilities', 'suggest_workflow'])
    expect(await f.call(`removed-${name}`, name, {})).toMatchObject({
      isError: true,
      error: { info: { code: 'UNKNOWN_TOOL' } },
    })
})
