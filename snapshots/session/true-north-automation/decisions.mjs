/** Seed authorized rule categories without creating additional root Sessions. */

export const name = 'automation-snapshot-decisions'
export const inject = ['trueNorthAutomation']

/**
 * Pin the visible rule categories and refusal of unrelated result submission.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Scenario-owned automation service.
 */
export async function apply(ctx) {
  const base = { enabled: true, source: 'snapshot', eventTypes: ['snapshot.requested'], outputSchema: { type: 'object' }, derivedEventTypes: [], childRuleIds: [], notificationConnectionIds: [] }
  await ctx.trueNorthAutomation.saveRule({ requestId: 'seed-personal', rule: { ...base, id: 'personal-review', title: 'Review personal affairs', action: { kind: 'assistant', instructions: 'Review authorized personal-affairs material and submit a structured result.', preset: 'personal' } } })
  await ctx.trueNorthAutomation.saveRule({ requestId: 'seed-project', rule: { ...base, id: 'project-maintenance', title: 'Maintain the project', action: { kind: 'project', connectionId: 'codenote', projectId: 'configured-project', instructions: 'Submit the authorized project request through CodeNote.' } } })
  ctx.on('agent/turn-stopping', async ({ agent }) => {
    const events = agent.session.snapshotEvents()
    const results = events.filter(event => event.type === 'tool/result')
    const rules = results.find(event => event.data.message.toolCallId === 'call_read_automation_rules')
    const submission = results.find(event => event.data.message.toolCallId === 'call_unrelated_automation_result')
    if (!rules || rules.data.message.isError || !JSON.stringify(rules.data.message.content).includes('personal-review') || !JSON.stringify(rules.data.message.content).includes('project-maintenance')) throw new Error('The ordinary Session must read both authorized rule categories.')
    if (!submission?.data.message.isError) throw new Error('An ordinary Session must not submit an automation result.')
    if ((await ctx.trueNorthAutomation.snapshot()).operations.length !== 0) throw new Error('Reading rules and a refused result must not start any automation operation.')
  })
}
