/** Public focus duration is shared by the Host bootstrap and its Client root store. */
import Schema from '@deepseek-ai/schemastery'

/** Deployment-owned focus duration captured when a timer is created. */
export interface Config {
  /** Duration in seconds before one focus session records its completed interval. */
  focusDurationSeconds: number
}
/** Validate the original 25-minute focus default and explicit deployment overrides. */
export const Config = Schema.object({ focusDurationSeconds: Schema.natural().min(1).max(2_147_483).default(1500) })
/** Public page-bootstrap key for the validated focus settings. */
export const GROWTH_UI_CONFIG_GLOBAL = '__DSH_TRUE_NORTH_GROWTH_UI_CONFIG__'
