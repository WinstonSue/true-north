/** Controlled external model responses; native tools, user operations, SQLite and Session writing are real. */
import { LlmAdapter } from '@deepseek-ai/dsh-llm'

export const name = 'workflow-composition-recording-model'
export const inject = ['llm', 'workflowSnapshotClock']

function results(options) {
  return options.messages.filter(message => message.role === 'tool').flatMap(message => message.content.flatMap(block => {
    if (block.type !== 'text') return []
    try { return [JSON.parse(block.text.startsWith('MCP server: ') ? block.text.slice(block.text.indexOf('\n') + 1) : block.text)] } catch (_error) { return [] }
  }))
}

class CompositionRecordingAdapter extends LlmAdapter {
  index = 0
  providerInfo(provider) { return { id: provider, name: 'DeepSeek' } }
  async resolveModel(provider, model) { return { provider, id: model, name: model } }
  async *stream(options) {
    const index = this.index++
    let call
    if (index === 0) call = { id: 'call_composition_first', name: 'suggest_todo', input: { title: 'Chapter draft source', planned: '2026-11-20' } }
    else if (index === 1) call = { id: 'call_composition_second', name: 'suggest_todo', input: { title: 'Chapter review source', planned: '2026-11-21' } }
    else if (index === 2) call = { id: 'call_composition_capabilities', name: 'read_workflow_capabilities', input: { id: 'growth.createTodo' } }
    else if (index === 3) {
      const sources = results(options).filter(result => result.state === 'awaiting_confirmation')
      if (sources.length !== 2) throw new Error('The model must reference two actual native suggestion results.')
      call = { id: 'call_composition_draft', name: 'suggest_workflow', input: { title: 'Chapter workflow draft', sources: [{ key: 'draft', suggestionId: sources[0].suggestionId }, { key: 'review', suggestionId: sources[1].suggestionId }], edges: [{ key: 'follow-up', from: 'draft', to: 'review', commands: [{ commandId: 'growth.createTodo', input: { title: 'Proposed queued follow-up', planned: '2026-11-22' }, bindings: [] }] }] } }
    } else if (index === 5) call = { id: 'call_composition_saved_resources', name: 'list_mcp_resources', input: { server: 'true-north' } }
    else if (index === 6) {
      const page = results(options).find(result => result.resources?.some(resource => resource.name === 'Chapter draft source'))
      const resource = page?.resources.find(row => row.name === 'Chapter draft source')
      if (!resource) throw new Error('The model must discover a real saved resource before reading it.')
      call = { id: 'call_composition_saved_todo', name: 'read_mcp_resource', input: { server: 'true-north', uri: resource.uri } }
    } else if (index !== 4 && index !== 7) throw new Error(`Unexpected composition model request ${index}.`)
    if (call) {
      const args = JSON.stringify(call.input)
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id: call.id, name: call.name, argumentsDelta: args }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: call.id, name: call.name, arguments: args } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    } else {
      const text = index === 4 ? 'The two suggestions and one-off workflow draft are ready for your separate review and approval.' : 'Both source todos remain saved. The reviewed queued follow-up was compensated; retries did not create another run.'
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
}

/** Register an external response fixture; this is not a cloud API recording. */
export function apply(ctx) {
  ctx.effect(() => ctx.llm.registerAdapter(['deepseek-official'], new CompositionRecordingAdapter()))
}
