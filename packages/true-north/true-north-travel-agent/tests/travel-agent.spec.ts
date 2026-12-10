/** Real model calls propose Session state; only explicit confirmation changes SQLite stock. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage, LlmAdapter, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import Business from '@deepseek-ai/dsh-true-north-business'
import Travel from '@deepseek-ai/dsh-true-north-travel'
import type { TravelCommandId, TripInput } from '@deepseek-ai/dsh-true-north-travel/types'
import { expect, it, onTestFinished } from 'vitest'
import * as TravelAgent from '../src/index.ts'
class Adapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  readonly calls: {
    id: string
    tool: string
    input: object
  }[] = []
  private followup = false
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return {
      provider,
      id: model,
      name: model,
    }
  }
  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    const call = this.followup ? undefined : this.calls.shift()
    this.followup = !!call
    if (call) {
      const id = ToolCallId(call.id)
      const args = JSON.stringify(call.input)
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id, name: call.tool, argumentsDelta: args }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: call.tool, arguments: args } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    }
    else {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: 'Ready for review.' }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: 'Ready for review.' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
}
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'true-north-travel-agent-'))
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(Jsonl, { root: join(root, 'sessions'), compression: 'none' })
  await ctx.plugin(RemoteAccess)
  await ctx.plugin(SandboxPolicy, { mode: 'workspace-write', workspaceRoot: root })
  await mountAgentLoopTestHarness(ctx)
  await ctx.plugin(Business)
  await ctx.plugin(Travel, { databasePath: join(root, 'travel.sqlite'), maxTripComponents: 1000, eventBatchSize: 100 })
  const plugin = await ctx.plugin(TravelAgent, { maxResults: 50, maxOutputBytes: 1024 })
  const adapter = new Adapter()
  ctx.llm.registerAdapter(['travel-test'], adapter)
  const handle = await ctx.agents.create({
    sessionId: SessionId('travel-review'),
    agentOptions: {
      provider: 'travel-test',
      model: 'test',
    },
  })
  const run = async (id: string, tool: string, input: object) => {
    adapter.calls.push({ id, tool, input })
    handle.agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Review my travel.' }] }))
    await handle.agent.whenIdle()
    return ctx.trueNorthBusiness.view(handle.agent.session).proposals[id]
  }
  return { ctx, plugin, adapter, handle, run }
}
const draft: TripInput = {
  title: 'Weekend travel',
  legs: [
    {
      key: 'out',
      origin: 'Shanghai',
      destination: 'Hangzhou',
      mode: 'train',
      departAt: '2026-11-20T08:00',
      arriveAt: '2026-11-20T10:00',
    },
  ],
  purchases: [
    {
      title: 'Train ticket',
      kind: 'train',
      amount: 80,
    },
  ],
}
it('records a native suggestion and writes no itinerary until the human confirms reviewed fields', async () => {
  const f = await fixture()
  const proposal = await f.run('trip', 'suggest_trip', draft)
  expect(proposal).toMatchObject({ kind: 'travel.create-trip', phase: 'draft' })
  expect((await f.ctx.trueNorthTravel.snapshot()).trips).toEqual([])
  expect(await f.ctx.trueNorthBusiness.confirm(f.handle.agent, proposal!, {
    ...proposal!.input,
    title: 'Reviewed weekend',
  })).toMatchObject({
    status: 'updated',
    proposal: {
      phase: 'applied',
    },
  })
  const saved = (await f.ctx.trueNorthTravel.snapshot()).trips
  expect(saved).toHaveLength(1)
  expect(saved[0]?.title).toBe('Reviewed weekend')
  expect(saved[0]?.purchases[0]?.paymentStatus).toBe('estimated')
  await f.ctx.trueNorthBusiness.confirm(f.handle.agent, proposal!, proposal!.input)
  expect((await f.ctx.trueNorthTravel.snapshot()).trips).toHaveLength(1)
  expect(f.adapter.requests[0]?.tools?.map(tool => tool.name)).toEqual(['read_travel', 'suggest_trip'])
})
it('rejects invalid route dates before creating a durable suggestion', async () => {
  const f = await fixture()
  expect(await f.run('invalid', 'suggest_trip', { ...draft, legs: [{ ...draft.legs[0], departAt: '2026-11-20T08:00Z' }] })).toBeUndefined()
  const result = f.handle.agent.session.snapshotEvents().find(event => event.type === 'tool/result')
  expect(result?.data.message.isError).toBe(true)
  expect((await f.ctx.trueNorthTravel.snapshot()).trips).toEqual([])
})
it('bounds complete model reads and removes tools and human-confirmation kinds on unload', async () => {
  const f = await fixture()
  await f.ctx.trueNorthTravel.execute({
    kind: 'createTrip',
    input: {
      ...draft,
      title: 'Journey'.repeat(500),
    },
  }, brandString<TravelCommandId>('seed'))
  await f.run('read', 'read_travel', { collection: 'trips' })
  const result = f.handle.agent.session.snapshotEvents().find(event => event.type === 'tool/result')
  const text = result?.data.message.content.find(block => block.type === 'text')
  expect(text?.type === 'text' ? Buffer.byteLength(text.text, 'utf8') : Infinity).toBeLessThanOrEqual(1024)
  expect(text?.type === 'text' ? (JSON.parse(text.text) as {
    omittedIds: string[]
  }).omittedIds : null).toHaveLength(1)
  const pending = await f.run('pending', 'suggest_trip', draft)
  await f.plugin.dispose()
  expect(await f.ctx.trueNorthBusiness.confirm(f.handle.agent, pending!, pending!.input)).toEqual({
    status: 'unavailable',
    reason: 'kind-unavailable',
  })
  await f.run('removed', 'suggest_trip', draft)
  expect(f.ctx.trueNorthBusiness.view(f.handle.agent.session).proposals.removed).toBeUndefined()
})
