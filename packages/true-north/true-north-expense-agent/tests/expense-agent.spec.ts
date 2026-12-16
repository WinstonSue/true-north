/** Native model calls propose Session state; only explicit confirmation changes the ledger. */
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
import Expense from '@deepseek-ai/dsh-true-north-expense'
import type { ExpenseCommandId } from '@deepseek-ai/dsh-true-north-expense/types'
import { expect, it, onTestFinished } from 'vitest'
import * as ExpenseAgent from '../src/index.ts'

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
  const root = await mkdtemp(join(tmpdir(), 'true-north-expense-agent-'))
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(Jsonl, { root: join(root, 'sessions'), compression: 'none' })
  await ctx.plugin(RemoteAccess)
  await ctx.plugin(SandboxPolicy, { mode: 'workspace-write', workspaceRoot: root })
  await mountAgentLoopTestHarness(ctx)
  await ctx.plugin(Business)
  await ctx.plugin(Expense, { databasePath: join(root, 'expense.sqlite'), maxImportFileBytes: 2048, maxImportRows: 100, maxImportRecordSize: 1024, maxPreviews: 5, previewTtlMs: 60000, maxCurrencyAssignmentRecords: 100, statementIntervalMs: 3600000, statementDebounceMs: 50, notificationRetryDelayMs: 1000 })
  const plugin = await ctx.plugin(ExpenseAgent, { maxResults: 50, maxOutputBytes: 1024 })
  const adapter = new Adapter()
  ctx.llm.registerAdapter(['expense-test'], adapter)
  const handle = await ctx.agents.create({ sessionId: SessionId('expense-review'), agentOptions: { provider: 'expense-test', model: 'test' } })
  const run = async (id: string, tool: string, input: object) => {
    adapter.calls.push({ id, tool, input })
    handle.agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Review my expense.' }] }))
    await handle.agent.whenIdle()
    return ctx.trueNorthBusiness.view(handle.agent.session).proposals[id]
  }
  return { ctx, plugin, adapter, handle, run }
}

it('requires explicit currency at the confirmation executor and preserves the proposed instant', async () => {
  const f = await fixture()
  const proposal = await f.run('lunch', 'suggest_transaction', { title: 'Lunch', amount: 12.3, transactionType: 'expense', category: 'dining' })
  await expect(JSON.stringify(f.adapter.requests[0]?.tools, null, 2) + '\n').toMatchFileSnapshot('./expense-tools.expected.json')
  expect(proposal).toMatchObject({ kind: 'expense.create-transaction', phase: 'draft', input: { currency: 'CNY' } })
  const occurredAt = proposal!.input.occurredAt
  expect(typeof occurredAt).toBe('string')
  expect((await f.ctx.trueNorthExpense.snapshot({})).transactions).toEqual([])
  const rejected = await f.ctx.trueNorthBusiness.confirm(f.handle.agent, proposal!, { ...proposal!.input,currency:null })
  expect(rejected).toMatchObject({ status: 'updated', proposal: { phase: 'draft', failure: { status: 'rejected', code: 'currencyRequired' } } })
  expect((await f.ctx.trueNorthExpense.snapshot({})).transactions).toEqual([])
  if (rejected.status === 'unavailable') throw new Error('Expected editable draft')
  const applied = await f.ctx.trueNorthBusiness.confirm(f.handle.agent, rejected.proposal, { ...rejected.proposal.input, currency: 'USD', amount: 15.5 })
  expect(applied).toMatchObject({ status: 'updated', proposal: { phase: 'applied' } })
  expect((await f.ctx.trueNorthExpense.snapshot({})).transactions).toEqual([expect.objectContaining({ description: 'Lunch', currency: 'USD', amount: 15.5, transactionDateTime: occurredAt })])
  expect(await f.ctx.trueNorthBusiness.confirm(f.handle.agent, proposal!, { ...proposal!.input, currency: 'CNY' })).toMatchObject({ proposal: { phase: 'applied' } })
  expect((await f.ctx.trueNorthExpense.snapshot({})).transactions).toHaveLength(1)
})

it('returns editable amount-precision rejections and records only the reviewed transaction', async () => {
  const f = await fixture()
  const proposal = await f.run('precision', 'suggest_transaction', { title: 'Tea', amount: 1.001, currency: 'CNY', transactionType: 'expense', category: 'dining', occurredAt: '2026-10-01T12:00:00+08:00', note: 'Receipt reviewed', tags: ['food'] })
  const rejected = await f.ctx.trueNorthBusiness.confirm(f.handle.agent, proposal!, proposal!.input)
  expect(rejected).toMatchObject({ proposal: { phase: 'draft', failure: { status: 'rejected', code: 'invalidAmount' } } })
  if (rejected.status === 'unavailable') throw new Error('Expected editable draft')
  expect((await f.ctx.trueNorthExpense.snapshot({})).transactions).toEqual([])
  expect(await f.ctx.trueNorthBusiness.confirm(f.handle.agent, rejected.proposal, { ...rejected.proposal.input, amount: 1.01 })).toMatchObject({ proposal: { phase: 'applied' } })
  expect((await f.ctx.trueNorthExpense.snapshot({})).transactions[0]).toMatchObject({ description: 'Tea\nReceipt reviewed', amount: 1.01, tags: ['food'], transactionDateTime: '2026-10-01T04:00:00.000Z' })
})

it('reads currency-separated totals with filters and bounds oversized transaction output', async () => {
  const f = await fixture()
  for (const [id, currency, amount, description] of [['cny', 'CNY', 5, 'Lunch'], ['usd', 'USD', 9, 'Lunch'], ['large', 'CNY', 2, '午餐'.repeat(500)]] as const) {
    await f.ctx.trueNorthExpense.execute({ kind: 'createTransaction', input: { currency, amount, description, type: 'expense', category: 'dining', transactionDateTime: '2026-10-01T12:00:00+08:00' } }, brandString<ExpenseCommandId>(id))
  }
  const read = async (id: string, input: object): Promise<string> => {
    await f.run(id, 'read_expenses', input)
    const result = f.handle.agent.session.snapshotEvents().find(event => event.type === 'tool/result' && event.data.message.toolCallId === id)
    const text = result?.type === 'tool/result' ? result.data.message.content.find(block => block.type === 'text') : undefined
    if (!text || text.type !== 'text') throw new Error('Expected ledger read text')
    return text.text
  }
  const totals = JSON.parse(await read('totals', { collection: 'totals', from: '2026-10-01', to: '2026-10-01' })) as {
    records: unknown[]
  }
  expect(totals.records).toEqual([
    { currency: 'CNY', income: 0, expense: 7, net: -7 }, { currency: 'USD', income: 0, expense: 9, net: -9 },
  ])
  const text = await read('large-read', { collection: 'transactions', currency: 'CNY', limit: 1 })
  expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(1024)
  const value = JSON.parse(text) as { records: unknown[]; omittedIds: string[]; nextOffset: number | null }
  expect(value.records.length + value.omittedIds.length).toBe(1)
  expect(value.nextOffset).toBe(1)
})

it('removes financial tools and confirmation authority when its plugin unloads', async () => {
  const f = await fixture()
  const proposal = await f.run('pending', 'suggest_transaction', { title: 'Lunch', amount: 12.3, currency: 'CNY', transactionType: 'expense', category: 'dining' })
  await f.plugin.dispose()
  expect(await f.ctx.trueNorthBusiness.confirm(f.handle.agent, proposal!, proposal!.input)).toEqual({ status: 'unavailable', reason: 'kind-unavailable' })
  await f.run('after-unload', 'suggest_transaction', { title: 'Lunch', amount: 12.3, currency: 'CNY', transactionType: 'expense', category: 'dining' })
  expect(f.ctx.trueNorthBusiness.view(f.handle.agent.session).proposals['after-unload']).toBeUndefined()
  expect((await f.ctx.trueNorthExpense.snapshot({})).transactions).toEqual([])
})

