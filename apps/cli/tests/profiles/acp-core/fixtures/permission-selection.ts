/** Select explicit test permissions through the production permission services. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-permission-presets'
import { setApprovalPolicy, type ApprovalPolicy } from '@deepseek-ai/dsh-user-approval'

/** Optional changes applied after the saved permission state is restored. */
export interface Config {
  readonly preset?: string
  readonly policy?: ApprovalPolicy
}
/** The real permission registry owns validation and durable preset selection. */
export const inject = ['permissionPresets']

/**
 * Set the test's explicit selection before its first ACP prompt.
 * @param ctx - Fixture lifetime and production permission services.
 * @param config - Optional preset and approval policy overrides.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.on('agent/created', ({ agent }) => {
    if (config.preset !== undefined) ctx.permissionPresets.set(agent.session, config.preset)
    if (config.policy !== undefined) setApprovalPolicy(agent.session, config.policy)
  })
}
