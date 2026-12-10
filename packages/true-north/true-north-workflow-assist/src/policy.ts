/** Agent-preset execution policy remains active while assistance providers are unavailable. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from './index.ts'
import { isConflictExecution } from './tool-policy.ts'

export const name = 'true-north-workflow-conflict-policy'
export const inject = ['tools']

/**
 * Confine native and scope-local executions for the entire preset lifetime.
 * @param ctx - Native preset owner, independent of the assistance service lifetime.
 */
export function apply(ctx: Context): void {
  ctx.tools.guard((execution) => {
    if (!isConflictExecution(execution) || !ctx.get('trueNorthWorkflowAssist')?.hasAuthority(execution.agent))
      return 'This conversation requires its own conflict binding to read evidence and business records or recommend a decision for human review.'
  })
}
