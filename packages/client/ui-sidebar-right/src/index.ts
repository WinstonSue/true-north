/** Host-owned presentation setting for the right sidebar. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { WORKBENCH_GLOBAL, type Config } from './config.ts'

export { Config } from './config.ts'

/**
 * Publish the layout owner before the Client loads its Sidebar plugin.
 * @param ctx - Host providing application bootstrap injections.
 * @param config - validated profile settings.
 */
export function apply(ctx: Context, config: Config): void {
  if (!config.workbench) return
  ctx.on('webserver/index-inject', table => { table.push({ kind: 'global', name: WORKBENCH_GLOBAL, value: true }) })
}
