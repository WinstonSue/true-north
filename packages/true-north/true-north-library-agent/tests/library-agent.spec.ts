/** Actual native model suggestions remain Session drafts until explicit confirmation. */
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
import Library from '@deepseek-ai/dsh-true-north-library'
import type { LibraryCommandId } from '@deepseek-ai/dsh-true-north-library/types'
import { expect, it, onTestFinished } from 'vitest'
import * as LibraryAgent from '../src/index.ts'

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
      const id = ToolCallId(call.id),
        args = JSON.stringify(call.input)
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
  const root = await mkdtemp(join(tmpdir(), 'true-north-library-agent-')),
    ctx = new Context()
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
  await ctx.plugin(Library, {
    databasePath: join(root, 'library.sqlite'),
    documentsPath: join(root, 'documents'),
    maxBatchItems: 10,
    maxDocumentBytes: 4096,
    maxCaptureBytes: 16384,
    maxCaptureAssets: 10,
  })
  const plugin = await ctx.plugin(LibraryAgent, { maxResults: 50, maxOutputBytes: 1024 }),
    adapter = new Adapter()
  ctx.llm.registerAdapter(['library-test'], adapter)
  const handle = await ctx.agents.create({
    sessionId: SessionId('library-review'),
    agentOptions: { provider: 'library-test', model: 'test' },
  })
  const run = async (id: string, tool: string, input: object) => {
    adapter.calls.push({ id, tool, input })
    handle.agent.followup(
      createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Review my library.' }] }),
    )
    await handle.agent.whenIdle()
    return ctx.trueNorthBusiness.view(handle.agent.session).proposals[id]
  }
  return { ctx, plugin, adapter, handle, run }
}

it('keeps model-authored URLs out of Library until the user confirms edited values once', async () => {
  const f = await fixture(),
    proposal = await f.run('bookmark', 'suggest_bookmark', {
      title: 'Suggested',
      url: 'https://example.com/article',
      note: 'Original note',
    })
  expect(proposal).toMatchObject({ phase: 'draft', kind: 'library.create-bookmark' })
  expect((await f.ctx.trueNorthLibrary.snapshot({})).items).toEqual([])
  expect(
    await f.ctx.trueNorthBusiness.confirm(f.handle.agent, proposal!, {
      ...proposal!.input,
      title: 'Human title',
      note: 'Reviewed note',
    }),
  ).toMatchObject({ status: 'updated', proposal: { phase: 'applied' } })
  await f.ctx.trueNorthBusiness.confirm(f.handle.agent, proposal!, proposal!.input)
  expect((await f.ctx.trueNorthLibrary.snapshot({})).items).toMatchObject([
    { title: 'Human title', excerpt: 'Reviewed note', url: 'https://example.com/article' },
  ])
  expect(await f.ctx.trueNorthLibrary.pendingEvents(100)).toHaveLength(1)
})
it('returns an explicit no-write duplicate decision and preserves the existing bookmark', async () => {
  const f = await fixture()
  await f.ctx.trueNorthLibrary.execute(
    { kind: 'createBookmark', input: { title: 'Existing', url: 'https://example.com/article', excerpt: 'Keep me' } },
    brandString<LibraryCommandId>('existing'),
  )
  const proposal = await f.run('duplicate', 'suggest_bookmark', {
    title: 'Replacement',
    url: 'https://example.com/article',
  })
  expect(await f.ctx.trueNorthBusiness.confirm(f.handle.agent, proposal!, proposal!.input)).toMatchObject({
    status: 'updated',
    proposal: { phase: 'draft', failure: { status: 'rejected', code: 'duplicateUrl' } },
  })
  expect((await f.ctx.trueNorthLibrary.snapshot({})).items).toMatchObject([{ title: 'Existing', excerpt: 'Keep me' }])
})
it('omits oversized whole metadata records within the complete UTF-8 budget and validates model arguments', async () => {
  const f = await fixture()
  await f.ctx.trueNorthLibrary.execute(
    {
      kind: 'createBookmark',
      input: { title: 'Large excerpt', url: 'https://example.com/large', excerpt: '界'.repeat(1000) },
    },
    brandString<LibraryCommandId>('large'),
  )
  await f.run('read', 'read_library', { collection: 'items' })
  const results = f.handle.agent.session.snapshotEvents().filter(event => event.type === 'tool/result'),
    result = results.at(-1)!
  const text = result.data.message.content.find(block => block.type === 'text')
  expect(text?.type === 'text' ? Buffer.byteLength(text.text, 'utf8') : Infinity).toBeLessThanOrEqual(1024)
  expect(JSON.stringify(result.data.message)).toContain('omittedIds')
  expect(JSON.stringify(result.data.message)).not.toContain('界')
  await f.run('invalid', 'suggest_bookmark', { title: 'File', url: 'file:///tmp/file' })
  const error = f.handle.agent.session
    .snapshotEvents()
    .filter(event => event.type === 'tool/result')
    .at(-1)!
  expect(error.data.error).toMatchObject({ name: 'ToolArgsError', code: 'INVALID_ARGS' })
  expect(f.ctx.trueNorthBusiness.view(f.handle.agent.session).proposals.invalid).toBeUndefined()
})
it('removes both model tools and confirmation kinds when their owning provider unloads', async () => {
  const f = await fixture(),
    proposal = await f.run('pending', 'suggest_bookmark', { title: 'Pending', url: 'https://example.com/pending' })
  await f.plugin.dispose()
  expect(await f.ctx.trueNorthBusiness.confirm(f.handle.agent, proposal!, proposal!.input)).toEqual({
    status: 'unavailable',
    reason: 'kind-unavailable',
  })
  expect(
    f.ctx.tools
      .definitions(f.handle.agent)
      .some(tool => tool.name === 'read_library' || tool.name === 'suggest_bookmark'),
  ).toBe(false)
})
