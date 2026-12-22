/** A keyless recording provider streams actual native calls; replay derives its response script from writer JSONL. */
import { LlmAdapter } from '@deepseek-ai/dsh-llm'

export const name = 'growth-recording-model'
export const inject = ['llm', 'growthSnapshotClock']

function parentId(options) {
  for (const message of options.messages) {
    if (message.role !== 'tool') continue
    for (const block of message.content) {
      if (block.type !== 'text') continue
      let page
      try { page = JSON.parse(block.text) } catch (_error) { continue }
      const parent = page.records?.find(record => record.name === 'Snapshot Growth goal')
      if (parent?.id) return parent.id
    }
  }
  throw new Error('The recording model must read the actual goal id before using it.')
}

/** Native provider fixture controls response chunks without impersonating tool results or user decisions. */
class GrowthRecordingAdapter extends LlmAdapter {
  index = 0
  providerInfo(provider) { return { id: provider, name: 'DeepSeek' } }
  async resolveModel(provider, model) { return { provider, id: model, name: model } }

  async *stream(options) {
    const index = this.index++
    let call
    if (index === 0) call = { id: 'chapter', name: 'suggest_growth_goal', input: { title: 'Snapshot Growth goal', description: 'One chapter ready for publication.' } }
    else if (index === 1) call = { id: 'rent', name: 'suggest_repeat_todo', input: { title: 'Pay rent', repeatMode: 'monthly', repeatConfig: { monthlyType: 'day', day: 10 }, repeatStartDate: '2027-01-01', repeatTimes: 6 } }
    else if (index === 3) call = { id: 'call_growth_search', name: 'search_goals', input: { query: 'Snapshot Growth goal' } }
    else if (index === 4) call = { id: 'call_growth_context', name: 'get_growth_goal', input: { id: parentId(options) } }
    else if (index === 5) call = { id: 'call_growth_decompose', name: 'decompose_goal', input: { id: parentId(options), analysisSummary: 'Prepare the chapter for review.', suggestions: [
      { kind: 'task', title: 'Prepare draft', reason: 'One complete chapter available for review.' },
    ] } }
    else if (index !== 2 && index !== 6) throw new Error('Unexpected extra turn.')
    if (call) {
      const args = JSON.stringify(call.input)
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id: call.id, name: call.name, argumentsDelta: args }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: call.id, name: call.name, arguments: args } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    } else {
      const text = index === 2 ? 'Goal and rent are ready for review.' : 'The draft task is ready for review.'
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
}

/** Register only the recording route; the ordinary replay patch uses the official replay provider. */
export function apply(ctx) {
  ctx.effect(() => ctx.llm.registerAdapter(['deepseek-official'], new GrowthRecordingAdapter()))
}
