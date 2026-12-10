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
import Inventory from '@deepseek-ai/dsh-true-north-inventory'
import type { InventoryCommandId } from '@deepseek-ai/dsh-true-north-inventory/types'
import { expect, it, onTestFinished } from 'vitest'
import * as InventoryAgent from '../src/index.ts'

class Adapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  readonly calls: { id: string; tool: string; input: object }[] = []
  private followup = false
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> { return { provider, id: model, name: model } }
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
    } else {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: 'Ready for review.' }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: 'Ready for review.' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'true-north-inventory-agent-'))
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(Jsonl, { root: join(root, 'sessions'), compression: 'none' })
  await ctx.plugin(RemoteAccess)
  await ctx.plugin(SandboxPolicy, { mode: 'workspace-write', workspaceRoot: root })
  await mountAgentLoopTestHarness(ctx)
  await ctx.plugin(Business)
  await ctx.plugin(Inventory, { databasePath: join(root, 'inventory.sqlite') })
  const plugin = await ctx.plugin(InventoryAgent, { maxResults: 50, maxOutputBytes: 1024 })
  const adapter = new Adapter()
  ctx.llm.registerAdapter(['inventory-test'], adapter)
  const handle = await ctx.agents.create({ sessionId: SessionId('inventory-review'), agentOptions: { provider: 'inventory-test', model: 'test' } })
  const run = async (id: string, tool: string, input: object) => {
    adapter.calls.push({ id, tool, input })
    handle.agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Review my inventory.' }] }))
    await handle.agent.whenIdle()
    return ctx.trueNorthBusiness.view(handle.agent.session).proposals[id]
  }
  return { ctx, plugin, adapter, handle, run }
}

it('keeps a proposed item out of stock until the reviewed values are confirmed', async () => {
  const f = await fixture()
  const proposal = await f.run('item', 'suggest_item', { title: '滤芯', quantity: 3, locationName: '厨房', minStock: 2 })
  expect(proposal).toMatchObject({ kind: 'inventory.create-item', phase: 'draft' })
  expect((await f.ctx.trueNorthInventory.snapshot()).items).toEqual([])
  expect(await f.ctx.trueNorthBusiness.confirm(f.handle.agent, proposal!, { ...proposal!.input, quantity: 4 })).toMatchObject({
    status: 'updated', proposal: { phase: 'applied', receipt: { status: 'applied', output: { name: '滤芯' } } },
  })
  const inventory = await f.ctx.trueNorthInventory.snapshot()
  expect(inventory.items[0]).toMatchObject({ name: '滤芯', totalQuantity: 4 })
  expect(inventory.movements).toHaveLength(1)
  expect(await f.ctx.trueNorthBusiness.confirm(f.handle.agent, proposal!, proposal!.input)).toMatchObject({ proposal: { phase: 'applied' } })
  expect((await f.ctx.trueNorthInventory.snapshot()).movements).toHaveLength(1)
})

it('retains the reviewed balance revision and rejects confirmation after another stock change', async () => {
  const f = await fixture()
  await f.ctx.trueNorthInventory.execute({ kind: 'createItem', input: { name: '滤芯', quantity: 3 } }, brandString<InventoryCommandId>('seed'))
  const snapshot = await f.ctx.trueNorthInventory.snapshot()
  const itemId = snapshot.items[0]!.id
  const locationId = snapshot.locations[0]!.id
  const proposal = await f.run('movement', 'suggest_movement', { itemId, locationId, type: 'outbound', quantity: 1 })
  expect(proposal?.input.expectedRevision).toBe(1)
  await f.ctx.trueNorthInventory.execute({ kind: 'recordMovement', itemId, locationId, type: 'inbound', quantity: 2 }, brandString<InventoryCommandId>('other'))
  expect(await f.ctx.trueNorthBusiness.confirm(f.handle.agent, proposal!, proposal!.input)).toMatchObject({
    status: 'updated', proposal: { phase: 'draft', failure: { status: 'conflict', expectedRevision: '1', actualRevision: '2' } },
  })
  expect((await f.ctx.trueNorthInventory.snapshot()).items[0]?.totalQuantity).toBe(5)
})

it('returns bounded read facts and removes tools and confirmation kinds on unload', async () => {
  const f = await fixture()
  await f.ctx.trueNorthInventory.execute({ kind: 'createItem', input: { name: '滤芯'.repeat(300), quantity: 3 } }, brandString<InventoryCommandId>('seed'))
  await f.run('read', 'read_inventory', { collection: 'items' })
  const result = f.handle.agent.session.snapshotEvents().find(event => event.type === 'tool/result')
  expect(result?.data.message.content).toEqual([expect.objectContaining({ type: 'text', text: expect.stringContaining('omittedIds') })])
  const text = result?.data.message.content.find(block => block.type === 'text')
  expect(text?.type === 'text' ? Buffer.byteLength(text.text, 'utf8') : Infinity).toBeLessThanOrEqual(1024)
  expect(JSON.stringify(result?.data.message.content)).not.toContain('滤芯')
  const proposal = await f.run('pending', 'suggest_item', { title: 'Pending' })
  await f.plugin.dispose()
  expect(await f.ctx.trueNorthBusiness.confirm(f.handle.agent, proposal!, proposal!.input)).toEqual({ status: 'unavailable', reason: 'kind-unavailable' })
  await f.run('after-unload', 'suggest_item', { title: 'Unavailable' })
  expect(f.ctx.trueNorthBusiness.view(f.handle.agent.session).proposals['after-unload']).toBeUndefined()
})
