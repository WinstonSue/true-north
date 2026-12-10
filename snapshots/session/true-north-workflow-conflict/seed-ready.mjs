/** Seed external business records before the normal Desktop opens a conversation. */
import { writeFile } from 'node:fs/promises'

export const name = 'workflow-conflict-ready-seed'
export const inject = ['dshHomePath', 'workflowConflictSeed']

/** Activation creates fixture data only; the Desktop client owns every Agent operation. */
export async function apply(ctx) {
  const seed = await ctx.workflowConflictSeed.create()
  await writeFile(ctx.dshHomePath('conflict-seed.json'), JSON.stringify(seed))
}
