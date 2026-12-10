/** Native Sessions confine conflict suggestions to recorded evidence and preserve bindings on restart. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import AgentPresets from '@deepseek-ai/dsh-agent-preset-registry'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createUserMessage, LlmAdapter, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import McpResources from '@deepseek-ai/dsh-mcp-resources'
import Library from '@deepseek-ai/dsh-true-north-library'
import type { LibraryCommandId } from '@deepseek-ai/dsh-true-north-library/types'
import * as Resources from '@deepseek-ai/dsh-true-north-resources'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import Workflow from '@deepseek-ai/dsh-true-north-workflow'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { expect, it, onTestFinished, vi } from 'vitest'
import Assistance from '../src/index.ts'
import { mountConflictFixture } from './fixtures/conflict.ts'

class Adapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  readonly script: StreamChunk[][] = []
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { provider, id: model, name: model }
  }
  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    yield* this.script.shift() ?? [
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'text-delta', index: 0, text: 'Awaiting human review.' },
      { type: 'block-end', index: 0, block: { type: 'text', text: 'Awaiting human review.' } },
      { type: 'finish', reason: { kind: 'stop' } },
    ]
  }
}

function response(name: string, input: object): StreamChunk[] {
  const id = ToolCallId(name)
  const args = JSON.stringify(input)
  return [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: args },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: args } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ]
}

async function fixture(
  maxOutputBytes = 16384,
  conflictReason = 'Resource changed',
  current?: JsonValue,
  liveResources = false,
) {
  const root = await mkdtemp(join(tmpdir(), 'true-north-conflict-assistance-'))
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await ctx.plugin(Loader)
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(Jsonl, { root: join(root, 'sessions'), compression: 'none' })
  await ctx.plugin(RemoteAccess)
  await mountAgentLoopTestHarness(ctx)
  await ctx.plugin(AgentPresets, { default: 'conflict-test' })
  await ctx.plugin(Workflow, {
    databasePath: join(root, 'workflow.sqlite'),
    eventBatchSize: 10,
    maxEventAttempts: 3,
    diagnosticTextChars: 200,
    diagnosticArrayItems: 10,
    resourcePageSize: 10, notificationRetryDelayMs: 1000,
  })
  const resources = liveResources
    ? await (async () => {
      await ctx.plugin(McpResources)
      const libraryFiber = await ctx.plugin(
        Library,
        Library.Config({
          databasePath: join(root, 'library.sqlite'),
          documentsPath: join(root, 'documents'),
          maxBatchItems: 100,
          maxDocumentBytes: 16384,
          maxCaptureBytes: 65536,
          maxCaptureAssets: 4,
        }),
      )
      const fiber = await ctx.plugin(Resources, Resources.Config({ pageSize: 50, maxOutputBytes: 16384 }))
      const bookmark = await ctx.trueNorthLibrary.execute(
        { kind: 'createBookmark', input: { title: 'At conflict', url: 'https://example.com/conflict' } },
        brandString<LibraryCommandId>('conflict-bookmark'),
      )
      if (bookmark.status !== 'applied') throw new Error('The real bookmark was not created')
      const item = (await ctx.trueNorthLibrary.snapshot({})).items[0]
      if (!item) throw new Error('The created bookmark is missing')
      await ctx.trueNorthLibrary.execute(
        {
          kind: 'updateBookmark',
          id: item.id,
          expectedRevision: 1,
          input: { excerpt: 'Reviewed before conflict' },
        },
        brandString<LibraryCommandId>('reviewed-before-conflict'),
      )
      return { fiber, libraryFiber, bookmark, itemId: item.id }
    })()
    : null
  const command = vi.fn(
    async (): Promise<W.WorkflowCommandResult> => ({
      status: 'conflict',
      reason: conflictReason,
      actualRevision: '2',
      expectedRevision: '1',
      resource: { uri: resources?.bookmark.resource.uri ?? 'test://record/first', revision: '2' },
      ...(current === undefined ? {} : { current }),
    }),
  )
  const ticket = await mountConflictFixture(ctx, command)()
  expect(ticket).toMatchObject({ status: 'open', revision: 1 })
  const fiber = await ctx.plugin(Assistance, { presetId: 'conflict-test', maxOutputBytes, maxReasonChars: 2000 })
  const removePreset = await ctx.agentPresets.register({
    id: 'conflict-test',
    plugins: [
      { name: new URL('../src/policy.ts', import.meta.url).href },
      { name: new URL('../src/preset.ts', import.meta.url).href },
    ],
  })
  ctx.effect(() => removePreset)
  const adapter = new Adapter()
  ctx.llm.registerAdapter(['test'], adapter)
  const setup = async (agentCtx: Context): Promise<void> => {
    await ctx.agentPresets.mount(agentCtx, 'conflict-test')
  }
  const handle = await ctx.agents.create({
    sessionId: SessionId('conflict-root'),
    meta: { agentPreset: 'conflict-test' },
    agentOptions: { provider: 'test', model: 'test' },
    setup,
  })
  const binding = { ticketId: ticket.id, revision: ticket.revision }
  const suggestion = {
    ticketId: ticket.id,
    ticketRevision: ticket.revision,
    action: 'retryWithRevision',
    expectedRevision: '2',
    reason: 'Review the changed resource before retrying.',
  }
  let callId = 0
  const call = async (name: string, input: object, agent = handle.agent) => {
    const signal = new AbortController().signal
    const toolSet = await ctx.tools.resolve({
      agent,
      modelSelection: { provider: 'test', model: 'test' },
      signal,
    })
    try {
      const result = await ctx.tools.execute({
        agent,
        toolSet,
        calls: [{ type: 'tool-call', id: ToolCallId(`direct-${++callId}`), name, arguments: JSON.stringify(input) }],
        signal,
      })
      return result.results[0]!.result
    } finally {
      toolSet.dispose()
    }
  }
  return { ctx, root, fiber, adapter, handle, binding, suggestion, command, call, setup, resources }
}

it('compares recorded conflict evidence with current business resources through the bound native conversation', async () => {
  const f = await fixture(16384, 'Resource changed', { title: 'At conflict' }, true)
  const resource = f.resources
  if (!resource) throw new Error('The real resource fixture is missing')
  expect(
    await f.ctx.trueNorthLibrary.execute(
      {
        kind: 'updateBookmark',
        id: resource.itemId,
        expectedRevision: 2,
        input: { title: 'Current value' },
      },
      brandString<LibraryCommandId>('independent-change'),
    ),
  ).toMatchObject({ status: 'applied', resource: { revision: 3 } })
  const database = new DatabaseSync(join(f.root, 'library.sqlite'), { readOnly: true })
  onTestFinished(() => {
    database.close()
  })
  const receipts = database.prepare('SELECT count(*) AS total FROM library_receipt').get()
  const before = await f.ctx.trueNorthWorkflow.snapshot()
  f.adapter.script.push(
    response('read_workflow_conflict', {}),
    response('read_mcp_resource', { server: 'true-north', uri: resource.bookmark.resource.uri }),
    response('suggest_workflow_conflict_resolution', f.suggestion),
  )
  expect(await f.ctx.trueNorthWorkflowAssist.begin(f.handle.agent, f.binding)).toEqual({ status: 'started' })
  await f.handle.agent.whenIdle()
  expect(f.adapter.requests).toHaveLength(4)
  expect(f.adapter.requests[0]?.tools?.map(tool => tool.name).sort()).toEqual([
    'list_mcp_resource_templates',
    'list_mcp_resources',
    'read_mcp_resource',
    'read_workflow_conflict',
    'suggest_workflow_conflict_resolution',
  ])
  const history = JSON.stringify(f.adapter.requests.at(-1)?.messages)
  expect(history).toContain('At conflict')
  expect(history).toContain('Current value')
  const results = f.handle.agent.session.snapshotEvents().filter(event => event.type === 'tool/result')
  expect(results).toHaveLength(3)
  expect(results.every(event => !event.data.message.isError)).toBe(true)
  expect(await f.ctx.trueNorthWorkflow.snapshot()).toEqual(before)
  expect(database.prepare('SELECT count(*) AS total FROM library_receipt').get()).toEqual(receipts)
  expect(f.command).toHaveBeenCalledOnce()
  expect(
    await f.call('suggest_workflow_conflict_resolution', { ...f.suggestion, expectedRevision: '3' }),
  ).toMatchObject({ isError: true })
})

it('denies current business reads without an own root binding, including forks, subagents and provider removal', async () => {
  const f = await fixture(16384, 'Resource changed', undefined, true)
  const args = { server: 'true-north' }
  expect(await f.call('list_mcp_resources', args)).toMatchObject({ isError: true })
  await f.ctx.trueNorthWorkflowAssist.begin(f.handle.agent, f.binding)
  await f.handle.agent.whenIdle()
  expect(await f.call('list_mcp_resources', args)).toMatchObject({ isError: false })
  const fork = f.ctx.sessions.fork(f.handle.agent.session)
  const inherited = await f.ctx.agents.create({
    sessionId: SessionId('conflict-read-fork'),
    seed: fork.snapshotEvents(),
    inheritedEventCount: fork.inheritedEventCount,
    meta: { isSeeded: true },
    setup: f.setup,
    agentOptions: { provider: 'test', model: 'test' },
  })
  const child = await f.ctx.agents.create({
    sessionId: SessionId('conflict-read-child'),
    meta: { origin: 'subagent', parentSession: f.handle.agent.session.id, agentPreset: 'conflict-test' },
    setup: f.setup,
    agentOptions: { provider: 'test', model: 'test' },
  })
  expect(await f.call('list_mcp_resources', args, inherited.agent)).toMatchObject({ isError: true })
  expect(await f.call('list_mcp_resources', args, child.agent)).toMatchObject({ isError: true })
  expect(await f.ctx.trueNorthWorkflowAssist.begin(child.agent, f.binding)).toEqual({ status: 'unavailable' })
  await f.fiber.dispose()
  expect(await f.call('list_mcp_resources', args)).toMatchObject({ isError: true })
})

it('rejects nested resource dispatch before entering the real provider', async () => {
  const f = await fixture(16384, 'Resource changed', undefined, true)
  await f.ctx.trueNorthWorkflowAssist.begin(f.handle.agent, f.binding)
  await f.handle.agent.whenIdle()
  const snapshot = vi.spyOn(f.ctx.trueNorthLibrary, 'snapshot')
  let nestedDenied = false
  f.ctx.on('tools/execute', async (execution, next) => {
    if (execution.name === 'list_mcp_resources') {
      const result = await executeToolFixture(f.ctx, {
        name: execution.name,
        callId: ToolCallId('nested-resource'),
        ...(execution.agent === undefined ? {} : { agent: execution.agent }),
        ...(execution.toolSet === undefined ? {} : { toolSet: execution.toolSet }),
        parent: execution.token,
        signal: execution.signal,
        arguments: { server: 'true-north' },
      })
      nestedDenied = result.isError
    }
    return next()
  })
  expect(await f.call('list_mcp_resources', { server: 'true-north' })).toMatchObject({ isError: false })
  expect(nestedDenied).toBe(true)
  expect(snapshot).toHaveBeenCalledOnce()
})

it('confines conflict resource reads to the business server while ordinary conversations retain their configured servers', async () => {
  const f = await fixture(16384, 'Resource changed', undefined, true)
  const request = vi.fn(async () => ({ resources: [] }))
  f.ctx.mcpResources.register('other-server', { request })
  await f.ctx.trueNorthWorkflowAssist.begin(f.handle.agent, f.binding)
  await f.handle.agent.whenIdle()
  for (const name of ['list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource'])
    expect(await f.call(name, { server: 'other-server', uri: 'external://record/one' })).toMatchObject({
      isError: true,
    })
  expect(request).not.toHaveBeenCalled()
  expect(await f.call('list_mcp_resources', { server: 'true-north' })).toMatchObject({ isError: false })
  const ordinary = await f.ctx.agents.create({
    sessionId: SessionId('ordinary-resources'),
    agentOptions: { provider: 'test', model: 'test' },
  })
  expect(await f.call('list_mcp_resources', { server: 'other-server' }, ordinary.agent)).toMatchObject({
    isError: false,
  })
  expect(request).toHaveBeenCalledOnce()
})

it('runs native read and suggestion steps, logs immutable presentation metadata and never resolves the ticket', async () => {
  const f = await fixture()
  f.adapter.script.push(
    response('read_workflow_conflict', {}),
    response('suggest_workflow_conflict_resolution', f.suggestion),
  )
  const before = await f.ctx.trueNorthWorkflow.snapshot()
  expect(await f.ctx.trueNorthWorkflowAssist.begin(f.handle.agent, f.binding)).toEqual({ status: 'started' })
  await f.handle.agent.whenIdle()
  expect(f.adapter.requests).toHaveLength(3)
  for (const request of f.adapter.requests)
    expect(request.tools?.map(tool => tool.name).sort()).toEqual([
      'read_workflow_conflict',
      'suggest_workflow_conflict_resolution',
    ])
  const results = f.handle.agent.session.snapshotEvents().filter(event => event.type === 'tool/result')
  expect(results).toHaveLength(2)
  expect(results[1]?.data).toMatchObject({
    message: { isError: false },
    meta: {
      kind: 'true-north-workflow-conflict-resolution',
      value: { state: 'awaiting_review', suggestion: f.suggestion },
    },
  })
  expect(await f.ctx.trueNorthWorkflow.snapshot()).toEqual(before)
  expect(f.command).toHaveBeenCalledOnce()
  expect(await f.ctx.trueNorthWorkflowAssist.begin(f.handle.agent, f.binding)).toEqual({ status: 'existing' })
  await f.handle.agent.whenIdle()
  expect(f.adapter.requests).toHaveLength(3)
})

it('rejects foreign tickets, stale evidence, unsupported decisions and unreviewed resource versions', async () => {
  const f = await fixture()
  await f.ctx.trueNorthWorkflowAssist.begin(f.handle.agent, f.binding)
  await f.handle.agent.whenIdle()
  for (const input of [
    { ...f.suggestion, ticketId: 'another-ticket' },
    { ...f.suggestion, ticketRevision: 2 },
    { ...f.suggestion, action: 'acceptCurrent' },
    { ...f.suggestion, expectedRevision: '1' },
    { ...f.suggestion, expectedRevision: undefined },
    { ...f.suggestion, reason: ' ' },
  ])
    expect(await f.call('suggest_workflow_conflict_resolution', input)).toMatchObject({ isError: true })
  expect(await f.call('suggest_workflow_conflict_resolution', f.suggestion)).toMatchObject({ isError: false })
  expect((await f.ctx.trueNorthWorkflow.snapshot()).tickets[0]?.status).toBe('open')
  expect(f.command).toHaveBeenCalledOnce()
})

it('denies a scope-local write even when it bypasses the preset global-tool mask', async () => {
  const f = await fixture()
  await f.ctx.trueNorthWorkflowAssist.begin(f.handle.agent, f.binding)
  await f.handle.agent.whenIdle()
  const execute = vi.fn(async () => ({ written: true }))
  f.handle.agent.ctx.tools.register(
    defineTool({
      name: 'test_write',
      description: 'Test-only external write.',
      parameters: {},
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: { written: { type: 'boolean', required: true } },
        },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
      },
      execute,
    }),
  )
  expect(await f.call('test_write', {})).toMatchObject({ isError: true })
  expect(execute).not.toHaveBeenCalled()
  await f.fiber.dispose()
  expect(await f.call('test_write', {})).toMatchObject({ isError: true })
  expect(execute).not.toHaveBeenCalled()
})

it('restores its binding from JSONL, does not inherit authority through forks and unloads its tool registrations', async () => {
  const f = await fixture()
  await f.ctx.trueNorthWorkflowAssist.begin(f.handle.agent, f.binding)
  await f.handle.agent.whenIdle()
  await f.ctx.sessions.flush(f.handle.agent.session)
  const fork = f.ctx.sessions.fork(f.handle.agent.session)
  expect(f.ctx.trueNorthWorkflowAssist.view(fork)).toEqual({ restricted: true, binding: null, failure: null })
  await f.handle.dispose()
  const resumed = await f.ctx.agents.resume({
    resumeSessionId: SessionId('conflict-root'),
    agentOptions: { provider: 'test', model: 'test' },
    setup: f.setup,
  })
  expect(f.ctx.trueNorthWorkflowAssist.view(resumed.agent.session)).toEqual({
    restricted: true,
    binding: f.binding,
    failure: null,
  })
  expect(await f.ctx.trueNorthWorkflowAssist.begin(resumed.agent, f.binding)).toEqual({ status: 'existing' })
  expect(f.adapter.requests).toHaveLength(1)
  const write = vi.fn(async () => ({ written: true }))
  f.ctx.tools.register(
    defineTool({
      name: 'global_write',
      description: 'Test-only external write.',
      parameters: {},
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: { written: { type: 'boolean', required: true } },
        },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
      },
      execute: write,
    }),
  )
  await f.fiber.dispose()
  expect(
    f.ctx.tools
      .definitions(resumed.agent)
      .some(tool => tool.name === 'read_workflow_conflict' || tool.name === 'suggest_workflow_conflict_resolution'),
  ).toBe(false)
  const signal = new AbortController().signal
  const tools = await f.ctx.tools.resolve({
    agent: resumed.agent,
    modelSelection: { provider: 'test', model: 'test' },
    signal,
  })
  try {
    const denied = await f.ctx.tools.execute({
      agent: resumed.agent,
      toolSet: tools,
      signal,
      calls: [{ type: 'tool-call', id: ToolCallId('write-after-unload'), name: 'global_write', arguments: '{}' }],
    })
    expect(denied.results[0]?.result.isError).toBe(true)
  } finally {
    tools.dispose()
  }
  expect(write).not.toHaveBeenCalled()
})

it('bounds the whole recommendation including persisted presentation metadata', async () => {
  const f = await fixture(1024)
  await f.ctx.trueNorthWorkflowAssist.begin(f.handle.agent, f.binding)
  await f.handle.agent.whenIdle()
  expect(
    await f.call('suggest_workflow_conflict_resolution', { ...f.suggestion, reason: '界'.repeat(200) }),
  ).toMatchObject({ isError: true })
  const result = await f.call('suggest_workflow_conflict_resolution', f.suggestion)
  expect(result.isError).toBe(false)
  expect(Buffer.byteLength(JSON.stringify({ content: result.content, meta: result.meta }), 'utf8')).toBeLessThanOrEqual(
    1024,
  )
})

it('refuses a stale start and an already used conversation before binding it', async () => {
  const f = await fixture()
  expect(await f.call('read_workflow_conflict', {})).toMatchObject({ isError: true })
  expect(await f.ctx.trueNorthWorkflowAssist.begin(f.handle.agent, { ...f.binding, revision: 2 })).toEqual({
    status: 'conflict',
    actualRevision: 1,
  })
  expect(f.ctx.trueNorthWorkflowAssist.view(f.handle.agent.session)).toEqual({
    restricted: false,
    binding: null,
    failure: null,
  })
  f.handle.agent.followup(
    createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'An ordinary message.' }] }),
  )
  await f.handle.agent.whenIdle()
  expect(await f.ctx.trueNorthWorkflowAssist.begin(f.handle.agent, f.binding)).toEqual({ status: 'unavailable' })
})

it('reports a closed ticket without suggesting another decision', async () => {
  const f = await fixture()
  await f.ctx.trueNorthWorkflowAssist.begin(f.handle.agent, f.binding)
  await f.handle.agent.whenIdle()
  expect(await f.ctx.trueNorthWorkflow.resolveConflict({ ...f.binding, action: 'cancelPlan' })).toMatchObject({
    status: 'applied',
  })
  expect(await f.call('read_workflow_conflict', {})).toMatchObject({ isError: false })
  expect(await f.call('suggest_workflow_conflict_resolution', f.suggestion)).toMatchObject({ isError: true })
  expect(f.command).toHaveBeenCalledOnce()
})

it('persists authority before waking the model and retries a failed checkpoint without duplicate intent', async () => {
  const f = await fixture()
  const release = f.ctx.on('session/flush', () => {
    throw new Error('Test-only storage failure')
  })
  await expect(f.ctx.trueNorthWorkflowAssist.begin(f.handle.agent, f.binding)).rejects.toMatchObject({
    code: 'workflow-assist/persistence',
  })
  release()
  await f.handle.agent.whenIdle()
  expect(f.adapter.requests).toHaveLength(0)
  expect(await f.ctx.trueNorthWorkflowAssist.begin(f.handle.agent, f.binding)).toEqual({ status: 'started' })
  await f.handle.agent.whenIdle()
  expect(f.adapter.requests).toHaveLength(1)
  expect(
    f.handle.agent.session.snapshotEvents().filter(event => event.type === 'workflow/conflict-assistance'),
  ).toHaveLength(1)
  expect(f.ctx.trueNorthWorkflowAssist.view(f.handle.agent.session).binding).toEqual(f.binding)
})

it('coalesces simultaneous starts and refuses a different binding while admission is pending', async () => {
  const f = await fixture()
  const first = f.ctx.trueNorthWorkflowAssist.begin(f.handle.agent, f.binding)
  const retry = f.ctx.trueNorthWorkflowAssist.begin(f.handle.agent, f.binding)
  expect(first).toBe(retry)
  expect(await f.ctx.trueNorthWorkflowAssist.begin(f.handle.agent, { ...f.binding, revision: 2 })).toEqual({
    status: 'unavailable',
  })
  expect(await first).toEqual({ status: 'started' })
  await f.handle.agent.whenIdle()
  expect(f.adapter.requests).toHaveLength(1)
  expect(
    f.handle.agent.session.snapshotEvents().filter(event => event.type === 'workflow/conflict-assistance'),
  ).toHaveLength(1)
})

it('fails a complete evidence read visibly when its recorded values exceed the byte limit', async () => {
  const f = await fixture(1024, '界'.repeat(1000))
  await f.ctx.trueNorthWorkflowAssist.begin(f.handle.agent, f.binding)
  await f.handle.agent.whenIdle()
  expect(await f.call('read_workflow_conflict', {})).toMatchObject({ isError: true })
})

it('does not grant ticket authority from a context source without its required binding event', async () => {
  const f = await fixture()
  f.handle.agent.inject(
    createUserMessage({
      source: {
        kind: 'true-north-workflow-conflict',
        ...f.binding,
        form: 'notice',
        summary: 'Recorded conflict context',
      },
      content: [{ type: 'text', text: 'Context without authority.' }],
    }),
  )
  await f.handle.agent.whenIdle()
  expect(f.ctx.trueNorthWorkflowAssist.view(f.handle.agent.session)).toEqual({
    restricted: false,
    binding: null,
    failure: null,
  })
  const signal = new AbortController().signal
  const tools = await f.ctx.tools.resolve({
    agent: f.handle.agent,
    modelSelection: { provider: 'test', model: 'test' },
    signal,
  })
  try {
    expect(f.ctx.tools.schemas(f.handle.agent, tools)).toEqual([])
  } finally {
    tools.dispose()
  }
  expect(await f.call('suggest_workflow_conflict_resolution', f.suggestion)).toMatchObject({ isError: true })
})

it('omits private fields from actual model history while retaining ordinary conflict evidence', async () => {
  const f = await fixture(16384, 'Resource changed', {
    passwordHint: 'PRIVATE_RECOVERY_HINT',
    amount: 9,
    nested: { token: 'PRIVATE_TOKEN', name: 'Reviewed record' },
  })
  f.adapter.script.push(response('read_workflow_conflict', {}))
  await f.ctx.trueNorthWorkflowAssist.begin(f.handle.agent, f.binding)
  await f.handle.agent.whenIdle()
  expect(f.adapter.requests).toHaveLength(2)
  expect(JSON.stringify(f.adapter.requests)).not.toContain('PRIVATE_')
  const results = f.handle.agent.session.snapshotEvents().filter(event => event.type === 'tool/result')
  expect(results).toHaveLength(1)
  expect(JSON.stringify(results)).not.toContain('PRIVATE_')
  expect(JSON.stringify(results)).toContain('Reviewed record')
  expect(JSON.stringify((await f.ctx.trueNorthWorkflow.snapshot()).tickets)).toContain('PRIVATE_RECOVERY_HINT')
  expect(f.command).toHaveBeenCalledOnce()
})
