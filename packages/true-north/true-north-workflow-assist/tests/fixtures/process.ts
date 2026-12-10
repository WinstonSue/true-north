/** Process-only external model script over the configured native Loader services. */
import { boot } from '@deepseek-ai/dsh-app-boot'
import { DatabaseSync } from 'node:sqlite'
import { dirname, join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-true-north-library'
import type { LibraryCommandId } from '@deepseek-ai/dsh-true-north-library/types'
import { SessionId } from '@deepseek-ai/dsh-session'
import { LlmAdapter, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { WorkflowConflictSuggestion } from '../../src/types.ts'
import type {} from '../../src/index.ts'
import { mountConflictFixture } from './conflict.ts'

const [configPath, stage] = process.argv.slice(2)
if (!configPath || (stage !== 'seed' && stage !== 'read'))
  throw new Error('Conflict fixture requires config and seed/read stage')

class Adapter extends LlmAdapter {
  requests = 0
  private readonly suggestion: WorkflowConflictSuggestion
  private readonly resourceUri: string
  constructor(suggestion: WorkflowConflictSuggestion, resourceUri: string) {
    super()
    this.suggestion = suggestion
    this.resourceUri = resourceUri
  }
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { provider, id: model, name: model }
  }
  async *stream(_options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests++
    if (stage !== 'seed') throw new Error('Restoring an unchanged binding must not request a model')
    if (this.requests <= 3) {
      const name =
        this.requests === 1
          ? 'read_workflow_conflict'
          : this.requests === 2
            ? 'read_mcp_resource'
            : 'suggest_workflow_conflict_resolution'
      const id = ToolCallId(name),
        args = JSON.stringify(
          this.requests === 1
            ? {}
            : this.requests === 2
              ? { server: 'true-north', uri: this.resourceUri }
              : this.suggestion,
        )
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: args }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: args } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    } else {
      const text = 'A decision is ready for human review.'
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
}

const ctx = await boot('true-north-conflict-fixture', configPath)
let database: DatabaseSync | undefined
try {
  let reads = 0
  if (stage === 'seed') {
    const created = await ctx.trueNorthLibrary.execute(
      { kind: 'createBookmark', input: { title: 'At conflict', url: 'https://example.com/conflict' } },
      brandString<LibraryCommandId>('loader-bookmark'),
    )
    if (created.status !== 'applied') throw new Error('The real bookmark is missing')
    const createdItem = (await ctx.trueNorthLibrary.snapshot({})).items[0]
    if (!createdItem) throw new Error('The created bookmark is missing')
    await ctx.trueNorthLibrary.execute(
      {
        kind: 'updateBookmark',
        id: createdItem.id,
        expectedRevision: 1,
        input: { excerpt: 'Reviewed before conflict' },
      },
      brandString<LibraryCommandId>('loader-before-conflict'),
    )
  }
  const record = (await ctx.trueNorthLibrary.snapshot({})).items[0]
  if (!record) throw new Error('The persisted resource is missing')
  const resourceUri = `tn://library/bookmarks/${record.id}`
  const seed = mountConflictFixture(ctx, async () => {
    reads++
    return {
      status: 'conflict',
      reason: 'Resource changed',
      expectedRevision: '1',
      actualRevision: '2',
      resource: { uri: resourceUri, revision: '2' },
      current: { title: 'At conflict' },
    }
  })
  const ticket = stage === 'seed' ? await seed() : (await ctx.trueNorthWorkflow.snapshot()).tickets[0]
  if (!ticket) throw new Error('The persisted conflict is missing')
  if (stage === 'seed')
    await ctx.trueNorthLibrary.execute(
      { kind: 'updateBookmark', id: record.id, expectedRevision: 2, input: { title: 'Current value' } },
      brandString<LibraryCommandId>('loader-independent-change'),
    )
  const receiptDatabase = new DatabaseSync(join(dirname(configPath), 'library.sqlite'), { readOnly: true })
  database = receiptDatabase
  const receiptCount = () => receiptDatabase.prepare('SELECT count(*) AS total FROM library_receipt').get()?.total
  const before = receiptCount()
  const suggestion: WorkflowConflictSuggestion = {
    ticketId: ticket.id,
    ticketRevision: ticket.revision,
    action: 'retryWithRevision',
    expectedRevision: '2',
    reason: 'Review the changed resource before retrying.',
  }
  const adapter = new Adapter(suggestion, resourceUri)
  ctx.llm.registerAdapter(['test'], adapter)
  const setup = async (agentCtx: typeof ctx): Promise<void> => {
    await ctx.agentPresets.mount(agentCtx, 'conflict-test')
  }
  const handle =
    stage === 'seed'
      ? await ctx.agents.create({
        sessionId: SessionId('conflict-loader-root'),
        meta: { agentPreset: 'conflict-test' },
        agentOptions: { provider: 'test', model: 'test' },
        setup,
      })
      : await ctx.agents.resume({
        resumeSessionId: SessionId('conflict-loader-root'),
        agentOptions: { provider: 'test', model: 'test' },
        setup,
      })
  const binding = { ticketId: ticket.id, revision: ticket.revision }
  const started = await ctx.trueNorthWorkflowAssist.begin(handle.agent, binding)
  await handle.agent.whenIdle()
  await ctx.sessions.flush(handle.agent.session)
  const signal = new AbortController().signal
  const tools = await ctx.tools.resolve({
    agent: handle.agent,
    modelSelection: { provider: 'test', model: 'test' },
    signal,
  })
  try {
    const view = ctx.trueNorthWorkflowAssist.view(handle.agent.session)
    const snapshot = await ctx.trueNorthWorkflow.snapshot()
    const currentRecord = (await ctx.trueNorthLibrary.snapshot({})).items[0]
    const suggestions = handle.agent.session
      .snapshotEvents()
      .filter(
        event =>
          event.type === 'tool/result' &&
          event.data.meta &&
          typeof event.data.meta === 'object' &&
          !Array.isArray(event.data.meta) &&
          event.data.meta.kind === 'true-north-workflow-conflict-resolution',
      )
    console.log(
      `TRUE_NORTH_CONFLICT:${JSON.stringify({
        stage,
        bindingRestored: view.binding?.ticketId === ticket.id && view.binding.revision === ticket.revision,
        schemas: ctx.tools
          .schemas(handle.agent, tools)
          .map(schema => schema.name)
          .sort(),
        ticketOpen: snapshot.tickets[0]?.status === 'open',
        plans: snapshot.plans.length,
        modelRequests: adapter.requests,
        domainReads: reads,
        suggestions: suggestions.length,
        start: started.status,
        currentTitle: currentRecord?.title,
        currentRevision: currentRecord?.revision,
        recordedCurrent: snapshot.tickets[0]?.result.status === 'conflict' ? snapshot.tickets[0].result.current : null,
        businessReceiptsUnchanged: before === receiptCount(),
      })}`,
    )
  } finally {
    tools.dispose()
  }
} finally {
  database?.close()
  await ctx.fiber.dispose()
}
