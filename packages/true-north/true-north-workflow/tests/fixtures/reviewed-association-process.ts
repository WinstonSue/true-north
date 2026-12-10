/** The owner exits after the real reviewed API commits and before returning its confirmation to the caller. */
import { isDeepStrictEqual } from 'node:util'
import { boot } from '@deepseek-ai/dsh-app-boot'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type { WorkflowAssociationCommandId } from '../../src/types.ts'
import { mountOwnedAssociations } from './owned-association.ts'

const [config, stage] = process.argv.slice(2)
if (!config || !stage || !['commit-crash', 'retry'].includes(stage))
  throw new Error('Expected reviewed association profile and process stage')
const ctx = await boot('workflow-reviewed-association-fixture', config)
try {
  const native = await mountOwnedAssociations(ctx),
    commandId = brandString<WorkflowAssociationCommandId>('reviewed-association-hard-exit'),
    input = native.input()
  async function saveReviewedSelection() {
    const result = await ctx.trueNorthWorkflow.associateReviewed(commandId, input)
    if (result.status !== 'updated' || !result.value || result.value.revision !== 1 || !result.value.enabled)
      throw new Error('Expected the original committed user selection')
    if (stage === 'commit-crash') process.exit(44)
    return result
  }
  const original = await saveReviewedSelection()
  if (stage !== 'retry') throw new Error('The reviewed confirmation owner did not exit')
  const edited = await ctx.trueNorthWorkflow.associate({ ...input, expectedRevision: 1, enabled: false })
  if (edited.status !== 'updated' || !edited.value || edited.value.revision !== 2 || edited.value.enabled)
    throw new Error('Expected an independent user edit after the replay')
  const afterEditReplay = await ctx.trueNorthWorkflow.associateReviewed(commandId, input)
  if (!isDeepStrictEqual(afterEditReplay, original)) throw new Error('Exact retry did not retain its original result')
  const snapshot = await ctx.trueNorthWorkflow.snapshot(),
    current = snapshot.associations.find(row => row.owner.id === 'target')
  if (!current || current.revision !== 2 || current.enabled || snapshot.plans.length)
    throw new Error('Reviewed retry changed the independent edit or created a native execution')
  console.log('REVIEWED_ASSOCIATION:' + JSON.stringify({ original, afterEditReplay, current }))
} finally {
  await ctx.fiber.dispose()
}
