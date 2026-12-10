/** A private receipt commits before process.exit; the surrounding native attempt remains unsettled. */
import { boot } from '@deepseek-ai/dsh-app-boot'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import { mountOwnedAssociations } from './owned-association.ts'

const [config, stage] = process.argv.slice(2)
if (!config || !stage || !['forward-crash', 'recover', 'inverse-crash', 'replay'].includes(stage))
  throw new Error('Expected association profile and process stage')
const ctx = await boot('workflow-owned-association-fixture', config)
try {
  const native = await mountOwnedAssociations(
    ctx,
    stage === 'forward-crash' ? () => process.exit(42) : undefined,
    stage === 'inverse-crash' ? () => process.exit(43) : undefined,
  )
  if (stage === 'forward-crash') {
    await native.trigger()
    throw new Error('The forward commit hook did not exit')
  }
  await ctx.trueNorthWorkflow.recover()
  let view = await ctx.trueNorthWorkflow.snapshot()
  const plan = view.plans[0]
  if (!plan) throw new Error('Expected the original native plan')
  if (stage === 'inverse-crash') {
    await ctx.trueNorthWorkflow.rollback(plan.id, plan.revision, true)
    throw new Error('The inverse commit hook did not exit')
  }
  if (stage === 'replay') {
    const target = view.associations.find(row => row.owner.id === 'target')
    if (!target || target.revision !== 2 || target.enabled || plan.status !== 'rolled_back')
      throw new Error('Inverse recovery did not retain its exact disabled revision')
    const edited = await ctx.trueNorthWorkflow.associate(native.input(2))
    if (edited.status !== 'updated') throw new Error('Expected an independent edit after the settled inverse')
    await ctx.trueNorthWorkflow.recover()
    view = await ctx.trueNorthWorkflow.snapshot()
  }
  const target = view.associations.find(row => row.owner.id === 'target')
  console.log(
    'OWNED_ASSOCIATION:' +
      JSON.stringify({ stage, revision: target?.revision, enabled: target?.enabled, status: view.plans[0]?.status }),
  )
} finally {
  await ctx.fiber.dispose()
}
