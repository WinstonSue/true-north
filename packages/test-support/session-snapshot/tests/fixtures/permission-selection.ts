/** Select an explicit permission preset for the real Agent created by a public carrier. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-permission-presets'
import schema from '@deepseek-ai/schemastery'

/** The permission preset selected before the first accepted prompt. */
export interface Config { preset: string }
/** Fixture configuration required by Loader. */
export const Config: schema<Config> = schema.object({ preset: schema.string().required() })
/** Real permission selection service required by this fixture. */
export const inject = ['permissionPresets']

/**
 * Apply the scenario's declared preset before the carrier sends its first prompt.
 * @param ctx - fixture lifetime and real policy service.
 * @param config - explicitly selected preset.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.on('agent/created', ({ agent }) => { ctx.permissionPresets.set(agent.session, config.preset) })
}
