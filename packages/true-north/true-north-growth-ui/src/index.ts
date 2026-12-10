/** Host entry publishes the validated public focus settings for native Growth pages. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { type Config, GROWTH_UI_CONFIG_GLOBAL } from './config.ts'
export { Config } from './config.ts'

/**
 * Publish only public UI configuration through the existing page bootstrap.
 * @param ctx - Host page-bootstrap owner.
 * @param config - Validated focus duration adopted by each newly opened Client.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.on('webserver/index-inject', (table) => {
    table.push({ kind: 'global', name: GROWTH_UI_CONFIG_GLOBAL, value: config })
  })
}
