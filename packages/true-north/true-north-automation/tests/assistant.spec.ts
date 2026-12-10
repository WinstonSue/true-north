/** Real AgentLoop and tool execution settle internal work without an external Agent client. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { LlmAdapter, ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionId as SessionIdentity } from '@deepseek-ai/dsh-session'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { expect, it, type TestContext } from 'vitest'
import Automation from '../src/index.ts'
import type * as T from '../src/types.ts'

class ScriptedModel extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  constructor(private readonly result: boolean) { super() }
  override resolveModel(provider: string, model: string) { return Promise.resolve({ provider, id: model, name: model }) }
  async *stream(input: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(input)
    if (this.result && this.requests.length === 1) {
      const call = { type: 'tool-call' as const, id: ToolCallId('internal-result'), name: 'submit_automation_result', arguments: JSON.stringify({
        result: { outcome: 'done', summary: 'Personal task completed internally.', output: { checked: true }, questions: [], notices: [], rechecks: [], events: [] },
      }) }
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id: call.id, name: call.name, argumentsDelta: call.arguments }
      yield { type: 'block-end', index: 0, block: call }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'The turn has ended.' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'The turn has ended.' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

async function fixture(test: TestContext, withResult: boolean, pageSize = 100) {
  const root = await mkdtemp(join(tmpdir(), 'automation-assistant-')), ctx = new Context()
  test.onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  await mountAgentLoopTestDependencies(ctx)
  const driver = await mountAgentLoopTestHarness(ctx)
  const model = new ScriptedModel(withResult)
  ctx.llm.registerAdapter(['fixture'], model)
  ctx.on('session/flush', async () => {})
  // This fixture selects the model; Session creation, Inbox, AgentLoop and tools stay production implementations.
  class FixtureController extends Service {
    constructor(scope: Context) { super(scope, 'sessionController') }
    async resolveAgent(id: SessionIdentity) {
      const agent = ctx.agents.get(id)
      return agent ? { agent } : { error: new RemoteError('session/not-found', 'Fixture Session does not exist.', { sessionId: id }) }
    }
    async create(input: { sessionId?: SessionIdentity | undefined }) {
      if (!input.sessionId) throw new Error('A reserved Session identity is required')
      await driver.create(input.sessionId, { provider: 'fixture', model: 'fixture' })
    }
  }
  await ctx.plugin(FixtureController)
  await ctx.plugin(Automation, { databasePath: join(root, 'automation.sqlite'), pollIntervalMs: 5, pageSize, maxDepth: 8,
    maxInputBytes: 262144, maxResultItems: 100, ingressPath: '', ingressSecretRef: '', ingressSource: 'http', publicUrl: '',
    replyLifetimeMs: 604800000, notificationRetryDelayMs: 30000 })
  const automation = ctx.trueNorthAutomation
  const rule: T.AutomationRuleInput = { id: brandString<T.AutomationRuleId>('personal'), title: 'Personal summary', enabled: true,
    source: 'manual', eventTypes: ['manual.run'], action: { kind: 'assistant', instructions: 'Summarize the supplied material.', preset: 'personal' },
    outputSchema: { type: 'object', properties: { checked: { type: 'boolean' } }, required: ['checked'] }, derivedEventTypes: [], childRuleIds: [], notificationConnectionIds: [] }
  await automation.saveRule({ requestId: brandString<T.AutomationRequestId>('save-personal'), rule })
  const request = { requestId: brandString<T.AutomationRequestId>('run-personal'), ruleId: rule.id, matterKey: 'summary', payload: { text: 'Personal notes.' } }
  const operation = await automation.start(request)
  return { ctx, model, automation, request, operation }
}

it('completes personal work through the real internal loop and retains a single identified input on exact retry', async (test) => {
  const f = await fixture(test, true)
  await expect.poll(async () => (await f.automation.operation(f.operation.id))?.status).toBe('completed')
  const completed = (await f.automation.operation(f.operation.id))!
  expect(completed.output).toEqual({ checked: true })
  expect(completed.execution?.kind).toBe('assistant')
  expect(f.ctx.agents.list()).toHaveLength(1)
  const agent = f.ctx.agents.get(SessionId(completed.execution!.sessionId!))!
  await agent.whenIdle()
  expect(agent.session.snapshotEvents().filter(event => event.type === 'user/message' && event.data.source.kind === 'automation')).toHaveLength(1)
  expect(agent.session.snapshotEvents().filter(event => event.type === 'tool/result').every(event => event.type !== 'tool/result' || !event.data.message.isError)).toBe(true)
  expect((await f.automation.start(f.request)).id).toBe(f.operation.id)
  expect(f.ctx.agents.list()).toHaveLength(1)
  expect(f.model.requests).toHaveLength(2)
})

it('keeps a finished assistant turn without a result unknown and does not start a replacement conversation', async (test) => {
  const f = await fixture(test, false)
  await expect.poll(async () => (await f.automation.operation(f.operation.id))?.status).toBe('result_unknown')
  expect((await f.automation.operation(f.operation.id))?.problem).toContain('without submitting a structured result')
  expect(f.model.requests).toHaveLength(1)
  expect(f.ctx.agents.list()).toHaveLength(1)
})

it('consumes the next rule page through the real native tool runtime and rejects a negative offset', async (test) => {
  const f = await fixture(test, true, 1)
  await expect.poll(async () => (await f.automation.operation(f.operation.id))?.status).toBe('completed')
  await f.automation.saveRule({ requestId: brandString<T.AutomationRequestId>('save-second'), rule: {
    id: brandString<T.AutomationRuleId>('second'), title: 'Second personal rule', enabled: true, source: 'manual',
    eventTypes: ['manual.run'], action: { kind: 'assistant', instructions: 'Read the material.', preset: 'personal' },
    outputSchema: { type: 'object' }, derivedEventTypes: [], childRuleIds: [], notificationConnectionIds: [],
  } })
  let call = 0
  const read = async (args: object) => (await f.ctx.tools.execute({ signal: new AbortController().signal,
    calls: [{ type: 'tool-call', id: ToolCallId(`rules-${++call}`), name: 'read_automation_rules', arguments: JSON.stringify(args) }],
  })).results[0]!.result
  const first = await read({})
  expect(first).toMatchObject({ isError: false, value: { collection: 'automation-rules', total: 2,
    offset: 0, nextOffset: 1, records: [{ id: 'personal' }] } })
  if (first.isError || !first.value || typeof first.value !== 'object' || Array.isArray(first.value))
    throw new Error('Expected the rule discovery page')
  const second = await read({ offset: first.value.nextOffset })
  expect(second).toMatchObject({ isError: false, value: { collection: 'automation-rules', total: 2,
    offset: 1, nextOffset: null, records: [{ id: 'second' }] } })
  expect(await read({ offset: -1 })).toMatchObject({ isError: true, error: { info: { code: 'INVALID_ARGS' } } })
})
