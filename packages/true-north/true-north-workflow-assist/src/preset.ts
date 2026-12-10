/** Native scoped tool restrictions for the product's conflict-assistance preset. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-tools'
import { conflictTools } from './tool-policy.ts'

export const name = 'true-north-workflow-conflict-preset'
export const inject = ['tools', 'trueNorthWorkflowAssist']

/**
 * Restrict declarations after the assistance service has registered both tools.
 * @param ctx - Native preset scope; Cordis removes the restriction with that scope.
 */
export function apply(ctx: Context): void {
  ctx.tools.restrict({
    allow: ctx.tools
      .definitions()
      .filter(tool => conflictTools.includes(tool.name))
      .map(tool => tool.name),
  })
}
