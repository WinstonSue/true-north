/** Host configuration and public page bootstrap for the browser UI. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { type Config, CONFIG_GLOBAL } from './config.ts'

export { Config } from './config.ts'

/**
 * Publish UI choices before browser plugins activate.
 * @param ctx - Host context collecting page initialization data.
 * @param config - Plugin options with Loader defaults applied.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.on('webserver/index-inject', (table) => {
    table.push({ kind: 'global', name: CONFIG_GLOBAL, value: config })
  })
}
