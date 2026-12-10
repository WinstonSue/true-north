/** Explicit user operations use the actual Business and Workflow services between native model turns. */
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { Session } from '@deepseek-ai/dsh-session'

export const name = 'workflow-composition-decisions'
export const inject = ['trueNorthBusiness', 'trueNorthGrowth', 'trueNorthWorkflow', 'sessions', 'sessionPersistence', 'workflowSnapshotClock']

function requireUpdated(result, operation) {
  if (result.status !== 'updated') throw new Error(`${operation}: ${JSON.stringify(result)}`)
  return result.value
}

/** Review, approve, independently confirm sources, and compensate only the approved queue. */
export function apply(ctx) {
  const handled = new WeakSet()
  ctx.on('agent/turn-stopping', async ({ agent }) => {
    if (handled.has(agent)) return
    handled.add(agent)
    const before = await ctx.trueNorthWorkflow.snapshot()
    if (before.compositions.length !== 1 || before.plans.length || (await ctx.trueNorthGrowth.snapshot()).todos.length)
      throw new Error('Model drafting must persist only one editable intent and no business write or execution plan.')
    const draft = before.compositions[0]
    const original = { title: draft.title, nodes: draft.nodes, edges: draft.edges }
    const replayed = requireUpdated(await ctx.trueNorthWorkflow.composeDraft(draft.id, original), 'Exact draft retry')
    if (replayed.revision !== draft.revision) throw new Error('An exact creation retry must retain the existing draft revision.')
    const edited = structuredClone(original)
    edited.title = 'Reviewed chapter workflow'
    edited.edges[0].commands[0].input.title = 'Reviewed queued follow-up'
    const saved = requireUpdated(await ctx.trueNorthWorkflow.saveComposition(draft.id, draft.revision, edited), 'User save')
    if (saved.revision !== 2 || (await ctx.trueNorthWorkflow.snapshot()).plans.length)
      throw new Error('Saving reviewed intent must increment its revision without authorizing execution.')
    const activated = requireUpdated(await ctx.trueNorthWorkflow.activateComposition(draft.id, saved.revision, true), 'User approval')
    const retried = requireUpdated(await ctx.trueNorthWorkflow.activateComposition(draft.id, saved.revision, true), 'Exact approval retry')
    if (activated.id !== retried.id || (await ctx.trueNorthGrowth.snapshot()).todos.length)
      throw new Error('Approval retries must identify one frozen run; unconfirmed sources must block its queue.')
    const proposals = Object.values(ctx.trueNorthBusiness.view(agent.session).proposals)
    if (proposals.length !== 2) throw new Error('The source workspaces must be two actual native suggestions.')
    const [first, second] = proposals
    const applied = await ctx.trueNorthBusiness.confirm(agent, first, first.input)
    if (applied.status !== 'updated' || applied.proposal.phase !== 'applied') throw new Error('The first source must commit independently.')
    await ctx.trueNorthWorkflow.recover()
    if ((await ctx.trueNorthGrowth.snapshot()).todos.length !== 1)
      throw new Error('A single confirmed source must not release the two-source queue.')
    const sibling = await ctx.trueNorthBusiness.confirm(agent, second, second.input)
    if (sibling.status !== 'updated' || sibling.proposal.phase !== 'applied') throw new Error('The second source must commit independently.')
    await ctx.trueNorthWorkflow.recover()
    const completed = (await ctx.trueNorthWorkflow.snapshot()).plans[0]
    const todos = (await ctx.trueNorthGrowth.snapshot()).todos
    if (completed.status !== 'completed' || todos.length !== 3 || !todos.some(row => row.name === 'Reviewed queued follow-up'))
      throw new Error('Both actual receipts must release exactly the reviewed queued action.')
    const completedRetry = requireUpdated(await ctx.trueNorthWorkflow.activateComposition(draft.id, saved.revision, true), 'Completed approval retry')
    if (completedRetry.id !== completed.id) throw new Error('The approved revision must never acquire another plan.')
    await ctx.trueNorthWorkflow.recover()
    const inverse = await ctx.trueNorthWorkflow.rollback(completed.id, completed.revision, true)
    if (inverse.status !== 'applied') throw new Error(`User compensation: ${JSON.stringify(inverse)}`)
    const inverseRetry = await ctx.trueNorthWorkflow.rollback(completed.id, completed.revision, true)
    if (inverseRetry.status !== 'noop') throw new Error('An exact compensation retry must not execute another inverse.')
    const remaining = (await ctx.trueNorthGrowth.snapshot()).todos
    if (remaining.length !== 2 || remaining.some(row => row.name === 'Reviewed queued follow-up'))
      throw new Error('Compensation may remove only the queue-owned todo, never the independently confirmed source records.')
    if (!await ctx.sessions.flush(agent.session)) throw new Error('Source confirmations must be durable before recovery.')
    const persisted = await ctx.sessionPersistence.open(agent.id, 'read')
    try {
      const stored = await persisted.read()
      const restored = Session.create(agent.id, stored.events, stored.meta, stored.inheritedEventCount)
      if (Object.values(ctx.trueNorthBusiness.view(restored).proposals).some(proposal => proposal.phase !== 'applied'))
        throw new Error('Cold Session recovery must preserve both independent source receipts.')
    } finally { await persisted.close() }
    agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'I saved the edited workflow, explicitly approved revision 2, confirmed both source suggestions, and compensated the resulting queue. Exact approval and compensation retries did not duplicate work. Read the actual Growth resources and report what remains.' }] }))
  })
}
