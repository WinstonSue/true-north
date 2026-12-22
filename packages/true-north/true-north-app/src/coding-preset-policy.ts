/** Restrict True North personal-affairs tools from leaking into coding presets (standard, ptc, minimal). */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-tools'

/** Host-registered personal-affairs tool names excluded from coding presets. */
export const TRUE_NORTH_BUSINESS_TOOLS = [
  'read_expenses',
  'suggest_transaction',
  'read_inventory',
  'suggest_item',
  'suggest_movement',
  'search_goals',
  'get_growth_goal',
  'decompose_goal',
  'search_tasks',
  'get_growth_task',
  'decompose_task',
  'suggest_todo',
  'suggest_growth_goal',
  'suggest_growth_task',
  'suggest_repeat_todo',
  'suggest_habit',
  'read_library',
  'suggest_bookmark',
  'read_travel',
  'suggest_trip',
  'read_workflow_capabilities',
  'suggest_workflow',
  'read_automation_rules',
  'read_automation_operation',
  'run_automation',
  'submit_project_task',
  'submit_automation_result',
] as const

const BUSINESS_TOOL_SET: ReadonlySet<string> = new Set(TRUE_NORTH_BUSINESS_TOOLS)

export const name = 'true-north-coding-preset-policy'
export const inject = ['tools']

/**
 * Hide every currently mounted True North business tool from a coding preset scope and guard against
 * late-mounted business tool calls inside coding presets.
 * @param ctx - Preset-scoped Cordis context.
 */
export function apply(ctx: Context): void {
  const deny = TRUE_NORTH_BUSINESS_TOOLS.filter(tool => ctx.tools.get(tool) !== undefined)
  if (deny.length > 0) ctx.tools.restrict({ deny })
  ctx.tools.guard((execution) => {
    if (BUSINESS_TOOL_SET.has(execution.name)) {
      return 'Personal-affairs business tools are only available in the True North personal preset.'
    }
  })
}
