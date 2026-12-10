/** Real configured services retain source facts, review fields and the original paired ledger receipt. */
import { boot } from '@deepseek-ai/dsh-app-boot'
import type {} from '@deepseek-ai/dsh-true-north-growth'
import type {} from '@deepseek-ai/dsh-true-north-expense'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import { openTemplateReview, saveTemplateReview } from './template-flow.ts'

const [config, stage] = process.argv.slice(2)
if (!config || !stage || !['seed', 'confirm', 'replay'].includes(stage))
  throw new Error('Expected expense template configuration and stage')
const ctx = await boot('true-north-expense-template-fixture', config)
try {
  if (stage === 'seed') {
    const { workspace } = await openTemplateReview(ctx)
    await saveTemplateReview(ctx, workspace)
  }
  await ctx.trueNorthWorkflow.recover()
  const before = await ctx.trueNorthWorkflow.snapshot(),
    workspace = before.workspaces[0],
    event = before.events.find(row => row.type === 'growth.todoCompleted')
  if (!workspace || !event) throw new Error('Expected the original source event and persisted human review')
  let original = (await ctx.trueNorthExpense.snapshot({})).transactions[0]
  if (stage !== 'seed') {
    const result = await ctx.trueNorthWorkflow.confirmWorkspace(workspace.id, workspace.revision, workspace.state)
    if (stage === 'confirm' ? result.status !== 'applied' : result.status !== 'noop')
      throw new Error(`Unexpected durable confirmation result: ${JSON.stringify(result)}`)
    await ctx.trueNorthWorkflow.recover()
    const transactions = (await ctx.trueNorthExpense.snapshot({})).transactions
    if (transactions.length !== 1) throw new Error('The paired native command must write exactly once')
    original = transactions[0]
  }
  const plan = (await ctx.trueNorthWorkflow.snapshot()).plans[0]
  if (!plan) throw new Error('Expected exactly one native event-triggered plan')
  const inverse = stage === 'replay' ? await ctx.trueNorthWorkflow.rollback(plan.id, plan.revision, true) : null
  if (stage === 'replay' && (await ctx.trueNorthWorkflow.rollback(plan.id, plan.revision, true)).status !== 'noop')
    throw new Error('A repeated inverse must retain its original identity')
  const snapshot = await ctx.trueNorthWorkflow.snapshot(),
    ledger = await ctx.trueNorthExpense.snapshot({}),
    source = await ctx.trueNorthGrowth.snapshot()
  console.log(
    'EXPENSE_TEMPLATE:' +
      JSON.stringify({
        stage,
        status: snapshot.plans[0]?.status,
        transactions: ledger.transactions.length,
        sourceEvents: snapshot.events.filter(row => row.type === 'growth.todoCompleted').length,
        plans: snapshot.plans.length,
        titleBound:
          workspace.state.title === event.payload.title &&
          (stage === 'seed' || original?.description === event.payload.title),
        dateBound:
          workspace.state.occurredAt === event.payload.occurredAt &&
          (stage === 'seed' || original?.transactionDateTime === event.payload.occurredAt),
        sourceDone: source.todos[0]?.status === 'done',
        inverse: inverse?.status ?? null,
      }),
  )
} finally {
  await ctx.fiber.dispose()
}
