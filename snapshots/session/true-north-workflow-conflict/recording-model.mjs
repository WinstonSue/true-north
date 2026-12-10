/** Controlled external model responses; evidence, MCP reads, suggestions and Session writing use native providers. */
import { LlmAdapter } from '@deepseek-ai/dsh-llm'

export const name = 'workflow-conflict-recording-model'
export const inject = ['llm', 'workflowSnapshotClock']

function evidence(options) {
  for (const message of options.messages) {
    if (message.role !== 'tool') continue
    for (const block of message.content) {
      if (block.type !== 'text') continue
      let value
      try { value = JSON.parse(block.text) } catch (_error) { continue }
      if (value.ticket) return value.ticket
    }
  }
  throw new Error('Read the bound native conflict before referencing its resource or suggesting a decision.')
}

class ConflictRecordingAdapter extends LlmAdapter {
  index = 0
  providerInfo(provider) { return { id: provider, name: 'DeepSeek' } }
  async resolveModel(provider, model) { return { provider, id: model, name: model } }
  async *stream(options) {
    const index = this.index++
    let call
    if (index === 0) call = { id: 'call_conflict_evidence', name: 'read_workflow_conflict', input: {} }
    else if (index === 1 || index === 4) call = { id: index === 1 ? 'call_conflict_current' : 'call_conflict_saved', name: 'read_mcp_resource', input: { server: 'true-north', uri: evidence(options).result.resource.uri } }
    else if (index === 2) {
      const ticket = evidence(options)
      call = { id: 'call_conflict_suggestion', name: 'suggest_workflow_conflict_resolution', input: { ticketId: ticket.id, ticketRevision: ticket.revision, action: 'retryWithRevision', expectedRevision: ticket.result.actualRevision, reason: 'The ticket records revision 2, while the live resource is already revision 3. Review the current value and explicitly choose the revision to retry; this suggestion applies no decision.' } }
    } else if (index !== 3 && index !== 5) throw new Error(`Unexpected conflict model request ${index}.`)
    if (call) {
      const args = JSON.stringify(call.input)
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id: call.id, name: call.name, argumentsDelta: args }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: call.id, name: call.name, arguments: args } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    } else {
      const text = index === 3 ? 'The recorded conflict concerns revision 2; the current todo is revision 3. The recommendation is ready for human review and has not changed the todo or resolved the ticket.' : 'Your explicit retry against reviewed revision 3 completed the todo at revision 4. The stale ticket and stale current-value decisions were refused.'
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
}

/** Register response chunks only; this fixture makes no cloud API request. */
export function apply(ctx) {
  ctx.effect(() => ctx.llm.registerAdapter(['deepseek-official'], new ConflictRecordingAdapter()))
}
