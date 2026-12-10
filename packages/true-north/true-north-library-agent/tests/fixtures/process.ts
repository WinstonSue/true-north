/** Test-only external model script over the real Library, Business and Workflow Loader composition. */
import { boot } from '@deepseek-ai/dsh-app-boot'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createUserMessage, LlmAdapter, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-true-north-library'
import type {} from '@deepseek-ai/dsh-true-north-business'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type { LibraryCommandId, LibraryItemId } from '@deepseek-ai/dsh-true-north-library/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'

const [config, stage] = process.argv.slice(2)
if (!config || (stage !== 'seed' && stage !== 'read'))
  throw new Error('Expected Library agent composition and seed/read stage')
class Adapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { provider, id: model, name: model }
  }
  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    if (stage === 'read') throw new Error('An unchanged restored confirmation must not request a model')
    const count = this.requests.length
    if (count <= 2 || count === 4) {
      const name = count === 1 ? 'suggest_bookmark' : 'read_library',
        id = ToolCallId(count === 1 ? 'library_bookmark' : count === 4 ? 'library_read_saved' : 'library_read')
      const args = JSON.stringify(
        count === 1
          ? { title: 'Suggested bookmark', url: 'https://example.com/human', note: 'Model note' }
          : { collection: 'bookmarks' },
      )
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: args }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: args } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    } else {
      const text = count === 3 ? 'The bookmark is ready for your review.' : 'The reviewed bookmark is saved.'
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
}
const ctx = await boot('true-north-library-agent-fixture', config),
  observer = new AbortController()
try {
  const adapter = new Adapter()
  ctx.llm.registerAdapter(['library-test'], adapter)
  const handle =
    stage === 'seed'
      ? await ctx.agents.create({
        sessionId: SessionId('library-native-loader'),
        agentOptions: { provider: 'library-test', model: 'test' },
      })
      : await ctx.agents.resume({
        resumeSessionId: SessionId('library-native-loader'),
        agentOptions: { provider: 'library-test', model: 'test' },
      })
  if (stage === 'seed') {
    handle.agent.followup(
      createUserMessage({
        source: { kind: 'user' },
        content: [{ type: 'text', text: 'Suggest saving this article, then read my bookmarks.' }],
      }),
    )
    await handle.agent.whenIdle()
    if ((await ctx.trueNorthLibrary.snapshot({})).items.length !== 0)
      throw new Error('Model suggestions must not write bookmarks')
  }
  const proposal = ctx.trueNorthBusiness.view(handle.agent.session).proposals.library_bookmark
  if (!proposal) throw new Error('The actual model-authored suggestion must exist')
  const confirmed = await ctx.trueNorthBusiness.confirm(handle.agent, proposal, {
    ...proposal.input,
    title: 'Human-reviewed title',
    note: 'Human-reviewed note',
  })
  if (confirmed.status !== 'updated' || confirmed.proposal.phase !== 'applied')
    throw new Error('Expected an explicitly confirmed bookmark')
  await ctx.trueNorthBusiness.confirm(handle.agent, confirmed.proposal, confirmed.proposal.input)
  if (stage === 'seed') {
    handle.agent.followup(
      createUserMessage({
        source: { kind: 'user' },
        content: [{ type: 'text', text: 'Report the saved bookmark status.' }],
      }),
    )
    await handle.agent.whenIdle()
    const history = JSON.stringify(adapter.requests.at(-1)?.messages)
    if (!history.includes('applied') || !history.includes('Human-reviewed title'))
      throw new Error('The next model request must receive the logged confirmed status')
  }
  const watch = ctx.trueNorthWorkflow.watch(observer.signal)[Symbol.asyncIterator]()
  let snapshot = await watch.next()
  const create = await ctx.trueNorthWorkflow.runCommand({
    commandId: brandString<W.WorkflowContributionId>('library.createBookmark'),
    idempotencyKey: brandString<W.WorkflowCommandKey>('library-workflow-create'),
    input: { title: 'Workflow bookmark', url: 'https://example.com/workflow' },
  })
  const output = create.status === 'applied' || create.status === 'noop' ? create.output : null
  const outputId = output && typeof output === 'object' && !Array.isArray(output) ? output.id : null
  if ((create.status !== 'applied' && create.status !== 'noop') || !create.resource || typeof outputId !== 'string')
    throw new Error('Expected a native Workflow bookmark receipt')
  const id = brandString<LibraryItemId>(outputId)
  await ctx.trueNorthLibrary.execute(
    { kind: 'updateBookmark', id, expectedRevision: 1, input: { title: 'Changed after review' } },
    brandString<LibraryCommandId>('library-other-editor'),
  )
  const stale = await ctx.trueNorthWorkflow.runCommand({
    commandId: brandString<W.WorkflowContributionId>('library.deleteBookmark'),
    idempotencyKey: brandString<W.WorkflowCommandKey>('library-workflow-stale'),
    input: { uri: create.resource.uri, expectedRevision: '1' },
  })
  if (stale.status !== (stage === 'seed' ? 'conflict' : 'notFound'))
    throw new Error('The inverse must reflect the actual reviewed or removed resource state')
  const inverse = await ctx.trueNorthWorkflow.runCommand({
    commandId: brandString<W.WorkflowContributionId>('library.deleteBookmark'),
    idempotencyKey: brandString<W.WorkflowCommandKey>('library-workflow-delete'),
    input: { uri: create.resource.uri, expectedRevision: '2' },
  })
  if (inverse.status !== 'applied' && inverse.status !== 'noop')
    throw new Error('Expected a separately reviewed inverse')
  while (!snapshot.done && snapshot.value.events.filter(event => event.type.startsWith('library.')).length < 4)
    snapshot = await watch.next()
  observer.abort()
  await watch.return?.()
  const library = await ctx.trueNorthLibrary.snapshot({})
  if (library.items.length !== 1 || library.items[0]?.title !== 'Human-reviewed title')
    throw new Error('Only the explicitly confirmed source bookmark should remain')
  await ctx.sessions.flush(handle.agent.session)
  console.log(
    'LIBRARY_NATIVE:' +
      JSON.stringify({
        stage,
        modelRequests: adapter.requests.length,
        bookmarkCount: library.items.length,
        title: library.items[0]?.title,
        proposal: confirmed.proposal.phase,
        workflowCreate: create.status,
        staleInverse: stale.status,
        inverse: inverse.status,
        workflowEvents: 4,
      }),
  )
} finally {
  observer.abort()
  await ctx.fiber.dispose()
}
