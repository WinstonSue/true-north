/** Controlled external responses drive real native tools, Business review, SQLite and Session persistence. */
import { LlmAdapter } from '@deepseek-ai/dsh-llm'

export const name = 'growth-workflow-recovery-recording-model'
export const inject = ['llm', 'growthRecoveryClock']

class GrowthRecoveryAdapter extends LlmAdapter {
  index = 0
  providerInfo(provider) { return { id: provider, name: 'DeepSeek' } }
  async resolveModel(provider, model) { return { provider, id: model, name: model } }
  async *stream(options) {
    const index = this.index++
    let call
    if (index === 0) call = { id: 'call_recovery_todo', name: 'suggest_todo', input: { title: 'Recovery todo', planned: '2026-11-20' } }
    else if (index === 2) call = { id: 'call_recovery_resources', name: 'list_mcp_resources', input: { server: 'true-north' } }
    else if (index === 3) {
      let uri
      for (const message of options.messages) {
        if (message.role !== 'tool') continue
        for (const block of message.content) {
          if (block.type !== 'text' || !block.text.startsWith('MCP server: ')) continue
          const result = JSON.parse(block.text.slice(block.text.indexOf('\n') + 1))
          uri ??= result.resources?.find(resource => resource.name === 'Recovery todo')?.uri
        }
      }
      if (!uri) throw new Error('Discover the real saved todo before reading it.')
      call = { id: 'call_recovery_saved', name: 'read_mcp_resource', input: { server: 'true-north', uri } }
    } else if (index !== 1 && index !== 4) throw new Error(`Unexpected recovery model request ${index}.`)
    if (call) {
      const args = JSON.stringify(call.input)
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id: call.id, name: call.name, argumentsDelta: args }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: call.id, name: call.name, arguments: args } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    } else {
      const text = index === 1 ? 'The todo suggestion is ready for your field and completion-workflow review.' : 'The saved todo remains at revision 1. Your second-stage workflow review completed without recreating it.'
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
}

/** Register only external model chunks; no cloud API request is made. */
export function apply(ctx) {
  ctx.effect(() => ctx.llm.registerAdapter(['deepseek-official'], new GrowthRecoveryAdapter()))
}
