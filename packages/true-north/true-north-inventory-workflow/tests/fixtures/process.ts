/** Real app boot retains the domain and native Workflow's independently persisted receipts. */
import { boot } from '@deepseek-ai/dsh-app-boot'
import type {} from '@deepseek-ai/dsh-true-north-inventory'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import { startInventoryPlan } from './plan.ts'

const [config, stage] = process.argv.slice(2)
if (!config || !stage || !['seed', 'rollback', 'replay'].includes(stage))
  throw new Error('Expected native inventory configuration and stage')
const ctx = await boot('true-north-inventory-workflow-fixture', config)
try {
  const plan = stage === 'seed' ? await startInventoryPlan(ctx) : (await ctx.trueNorthWorkflow.snapshot()).plans[0]
  if (!plan) throw new Error('The source stock plan must remain durable after restart')
  const inverse = stage === 'seed' ? null : await ctx.trueNorthWorkflow.rollback(plan.id, plan.revision, true)
  const snapshot = await ctx.trueNorthInventory.snapshot(),
    current = (await ctx.trueNorthWorkflow.snapshot()).plans.find(row => row.id === plan.id),
    item = snapshot.items.find(row => row.name === 'Plan stock')
  if (!item || !current) throw new Error('The original item and its plan must remain readable')
  console.log(
    'INVENTORY_WORKFLOW:' +
      JSON.stringify({
        stage,
        status: current.status,
        quantity: item.totalQuantity,
        archived: item.archived,
        movements: snapshot.movements.length,
        inverse: inverse?.status ?? null,
      }),
  )
} finally {
  await ctx.fiber.dispose()
}
