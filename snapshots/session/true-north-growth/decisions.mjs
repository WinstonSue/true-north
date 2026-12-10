/** Test-only explicit user decisions and cold native projection recovery between recorded model turns. */
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { Session } from '@deepseek-ai/dsh-session'

export const name = 'growth-snapshot-decisions'
export const inject = ['trueNorthBusiness', 'trueNorthGrowth', 'sessionPersistence', 'sessions', 'growthSnapshotClock']

function group(view) {
  return Object.values(view.proposals).filter(proposal => proposal.kind === 'growth.decompose-item' && proposal.input.batchId === 'call_growth_decompose')
}

/** Seed through the actual domain executor, then drive independent user decisions through Business. */
export async function apply(ctx) {
  const seeded = await ctx.trueNorthGrowth.execute({ kind: 'createGoal', input: { name: 'Snapshot Growth goal', description: 'Write and review one chapter.', type: 'vision', importance: 3, difficulty: 2, startAt: '2026-11-01T00:00:00.000Z', endAt: '2026-12-31T00:00:00.000Z' } }, brandString('snapshot-growth-seed'))
  if (!('output' in seeded)) throw new Error('The Growth seed must commit through its actual executor.')
  const handled = new Set()
  ctx.on('agent/turn-stopping', async ({ agent }) => {
    if (handled.has(agent.session.id)) return
    const proposals = group(ctx.trueNorthBusiness.view(agent.session))
    if (proposals.length !== 3) throw new Error('One actual decomposition call must create three independently reviewable items.')
    handled.add(agent.session.id)
    const [first, second, rejected] = proposals
    const before = await ctx.trueNorthGrowth.snapshot()
    if (before.tasks.length || before.todos.length) throw new Error('Proposals must not create business children before user confirmation.')
    const edited = await ctx.trueNorthBusiness.saveDraft(agent, first, { ...first.input, title: 'Edited snapshot chapter' })
    if (edited.status !== 'updated') throw new Error('The first item must remain independently editable.')
    const applied = await ctx.trueNorthBusiness.confirm(agent, edited.proposal, edited.proposal.input)
    if (applied.status !== 'updated' || applied.proposal.phase !== 'applied') throw new Error('The edited first item must commit.')
    await ctx.trueNorthBusiness.confirm(agent, edited.proposal, edited.proposal.input)
    const sibling = await ctx.trueNorthBusiness.confirm(agent, second, second.input)
    if (sibling.status !== 'updated' || sibling.proposal.phase !== 'applied') throw new Error('Sibling creation must not invalidate the unchanged parent version.')
    const dismissed = await ctx.trueNorthBusiness.dismiss(agent, rejected)
    if (dismissed.status !== 'updated' || dismissed.proposal.phase !== 'dismissed') throw new Error('The third item must be independently dismissed.')
    if (!await ctx.sessions.flush(agent.session)) throw new Error('User decisions must checkpoint before cold recovery.')
    const persisted = await ctx.sessionPersistence.open(agent.id, 'read')
    try {
      const stored = await persisted.read()
      const restored = Session.create(agent.id, stored.events, stored.meta, stored.inheritedEventCount)
      const recovered = group(ctx.trueNorthBusiness.view(restored))
      if (recovered.map(proposal => proposal.phase).join(',') !== 'applied,applied,dismissed' || recovered[0].input.title !== 'Edited snapshot chapter')
        throw new Error('Cold Session recovery must retain independent edits and decisions.')
    } finally { await persisted.close() }
    const saved = await ctx.trueNorthGrowth.snapshot()
    if (saved.goals[0].revision !== 1 || saved.tasks.length !== 1 || saved.tasks[0].name !== 'Edited snapshot chapter' || saved.todos.length !== 1 || saved.todos[0].name !== 'Snapshot outline review')
      throw new Error('Only the two independently confirmed children may exist.')
    agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'I edited and adopted the chapter task, independently adopted the outline todo, and dismissed the third suggestion. Their persisted Session decisions recovered correctly. Read the actual saved goal context and tasks, then report the saved state without proposing again.' }] }))
  })
}
