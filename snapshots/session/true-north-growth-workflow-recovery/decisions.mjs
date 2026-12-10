/** A real independent human association interleaves between the confirmed todo and its second stage. */
import { mock } from 'node:test'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { Session } from '@deepseek-ai/dsh-session'

export const name = 'growth-workflow-recovery-decisions'
export const inject = ['trueNorthBusiness', 'trueNorthGrowth', 'trueNorthWorkflow', 'sessions', 'sessionPersistence', 'growthRecoveryClock']

/** Perform native user operations; the interception schedules a real competing write and never fabricates its result. */
export function apply(ctx) {
  const handled = new WeakSet()
  ctx.on('agent/turn-stopping', async ({ agent }) => {
    if (handled.has(agent)) return
    handled.add(agent)
    const proposals = Object.values(ctx.trueNorthBusiness.view(agent.session).proposals)
    if (proposals.length !== 1 || (await ctx.trueNorthGrowth.snapshot()).todos.length) throw new Error('The native model must create only one unconfirmed suggestion.')
    const definition = await ctx.trueNorthWorkflow.createDefinition({ id: brandString('recorded-growth-completion'), title: 'Recorded completion workflow', graph: {
      schemaVersion: 1, start: { eventContributionId: brandString('growth.todoCompleted') },
      nodes: [{ key: 'follow-up', kind: 'command', contributionId: brandString('growth.createTodo'), config: { title: 'Later follow-up', planned: '2026-11-21' } }],
      edges: [{ key: 'start-follow-up', from: 'start', to: 'follow-up' }], bindings: [], rollbackPolicy: 'confirmThenCompensate',
    } })
    if (definition.status !== 'updated') throw new Error('The actual workflow definition must save.')
    const published = await ctx.trueNorthWorkflow.publishDefinition(definition.value.id, definition.value.revision)
    if (published.status !== 'updated') throw new Error('The actual workflow definition must publish.')
    const draft = await ctx.trueNorthBusiness.saveDraft(agent, proposals[0], { ...proposals[0].input, workflow: { definitionId: definition.value.id, expectedRevision: null } })
    if (draft.status !== 'updated') throw new Error('The human workflow choice must checkpoint before confirmation.')
    const workflow = ctx.trueNorthWorkflow, native = workflow.associateReviewed.bind(workflow)
    let originalRequest
    const interleave = mock.method(workflow, 'associateReviewed', async (id, input) => {
      interleave.mock.restore()
      originalRequest = { id, input: structuredClone(input) }
      const competing = await workflow.associate(input)
      if (competing.status !== 'updated') throw new Error('The independent native human association must commit first.')
      return native(id, input)
    })
    let failed
    try { failed = await ctx.trueNorthBusiness.confirm(agent, draft.proposal, draft.proposal.input) }
    finally { interleave.mock.restore() }
    if (failed.status !== 'unconfirmed' || !originalRequest) throw new Error('The real association CAS must leave the confirmed domain command incomplete.')
    const pending = ctx.trueNorthBusiness.view(agent.session).proposals[proposals[0].id]
    if (pending.phase !== 'committing') throw new Error('The same native suggestion must retain its frozen command identity.')
    const receipt = await ctx.trueNorthGrowth.receipt(brandString(pending.commandId))
    if (!receipt || receipt.output.name !== 'Recovery todo' || receipt.resource.revision !== 1) throw new Error('The first domain stage must already have its actual SQLite receipt.')
    const refusal = await workflow.associationReceipt(originalRequest.id, originalRequest.input)
    if (refusal?.status !== 'conflict' || refusal.actualRevision !== 1) throw new Error('The original association request must retain its own confirmed CAS refusal.')
    if (!await ctx.sessions.flush(agent.session)) throw new Error('The committing native suggestion must be durable.')
    const persisted = await ctx.sessionPersistence.open(agent.id, 'read')
    try {
      const stored = await persisted.read()
      const restored = Session.create(agent.id, stored.events, stored.meta, stored.inheritedEventCount)
      const recovered = ctx.trueNorthBusiness.view(restored).proposals[pending.id]
      if (recovered.phase !== 'committing' || recovered.commandId !== pending.commandId) throw new Error('Cold Session recovery must preserve the first-stage identity and second-stage selection.')
    } finally { await persisted.close() }
    const input = { ...pending.input, workflow: { definitionId: definition.value.id, expectedRevision: 1, requestId: 'reviewed-growth-association-second-stage' } }
    const reviewed = await ctx.trueNorthBusiness.reviewPending(agent, pending, input)
    if (reviewed.status !== 'updated' || reviewed.proposal.phase !== 'committing' || reviewed.proposal.commandId !== pending.commandId || reviewed.proposal.pendingReview?.fromRevision !== pending.revision)
      throw new Error('Only an explicit native second-stage review may replace the association identity and CAS.')
    const reviewRetry = await ctx.trueNorthBusiness.reviewPending(agent, pending, input)
    if (reviewRetry.status !== 'updated' || reviewRetry.proposal.revision !== reviewed.proposal.revision) throw new Error('An exact pending review retry must retain its checkpoint.')
    const applied = await ctx.trueNorthBusiness.confirm(agent, reviewed.proposal, reviewed.proposal.input)
    if (applied.status !== 'updated' || applied.proposal.phase !== 'applied' || applied.proposal.commandId !== pending.commandId) throw new Error('The original confirmation must finish without replacing its domain identity.')
    await ctx.trueNorthBusiness.confirm(agent, reviewed.proposal, reviewed.proposal.input)
    const saved = (await ctx.trueNorthGrowth.snapshot()).todos
    if (saved.length !== 1 || saved[0].id !== receipt.output.id || saved[0].revision !== 1) throw new Error('Association recovery must not recreate or edit the original todo.')
    agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'The todo committed before its workflow association conflicted with an independent human choice. I reviewed only the association at revision 1 with a new second-stage request identity, then retried the same original Business confirmation. Read the actual saved todo and report the result.' }] }))
  })
}
