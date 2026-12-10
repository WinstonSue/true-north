/** Host settings for the browser schedule catalog. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { Config } from './config.ts'
export { Config } from './config.ts'

/**
 * Include validated schedule presentation settings in served browser pages.
 * @param ctx - Host serving the browser application.
 * @param config - Presentation choices owned by the application composition.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.on('webserver/index-inject', (table) => {
    table.push({ kind: 'global', name: '__DSH_SCHEDULE_UI_CONFIG__', value: config })
  })
}
