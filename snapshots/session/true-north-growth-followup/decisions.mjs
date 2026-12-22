/** Confirm the proposed parent and repeat, then adopt the child on the automatic turn. */
export const name = 'growth-snapshot-decisions'
export const inject = ['trueNorthBusiness', 'trueNorthGrowth', 'growthSnapshotClock']

export function apply(ctx) {
  let turn = 0
  ctx.on('agent/turn-stopping', async ({ agent }) => {
    const service = ctx.trueNorthBusiness
    const drafts = Object.values(service.view(agent.session).proposals).filter(row => row.phase === 'draft')
    const before = await ctx.trueNorthGrowth.snapshot()
    if (++turn === 1) {
      if (before.goals.length || before.repeats.length || before.todos.length || drafts.length !== 2)
        throw new Error('Expected two unconfirmed drafts.')
      const [goal, rent] = drafts
      await service.confirm(agent, rent, { ...rent.input, rule: { ...rent.input.rule, repeatConfig: { monthlyType: 'day', day: 12 } } })
      await service.confirm(agent, goal, goal.input)
      await service.confirm(agent, goal, goal.input)
      return
    }
    if (turn !== 2 || drafts.length !== 1 || drafts[0].kind !== 'growth.decompose-item' || before.tasks.length)
      throw new Error('Expected one automatic decomposition.')
    await service.confirm(agent, drafts[0], drafts[0].input)
    const saved = await ctx.trueNorthGrowth.snapshot()
    if (saved.goals.length !== 1 || saved.tasks.length !== 1 || saved.tasks[0].goalId !== saved.goals[0].id ||
      saved.repeats.length !== 1 || saved.todos.length !== 1 || saved.todos[0].planDate !== '2027-01-12' ||
      saved.todos[0].source.id !== saved.repeats[0].id)
      throw new Error('The confirmed domain records do not match the reviewed drafts.')
  })
}
