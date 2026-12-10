/** Fixed conflict-assistance capabilities shared by declaration and execution policies. */
import type { ToolExecution } from '@deepseek-ai/dsh-tools'

/** Both conditional tools must exist before a native conflict conversation is bound. */
export const requiredConflictTools = ['read_workflow_conflict', 'suggest_workflow_conflict_resolution'] as const

const resourceTools: readonly string[] = ['list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource']

/** Current business reads accompany recommendations; mutations remain human-owned. */
export const conflictTools: readonly string[] = [
  ...requiredConflictTools,
  'search_goals',
  'search_tasks',
  'get_growth_goal',
  'get_growth_task',
  ...resourceTools,
]

/**
 * Reject nested calls and capabilities outside the conflict investigation.
 * @param execution - Native call identity after pre-execute policy.
 * @returns whether this direct call belongs to the fixed assistance capability set.
 */
export function isConflictExecution(execution: Pick<ToolExecution, 'name' | 'parent' | 'arguments'>): boolean {
  if (execution.parent !== undefined || !conflictTools.includes(execution.name)) return false
  if (!resourceTools.includes(execution.name)) return true
  const args = execution.arguments
  return (
    args !== null &&
    typeof args === 'object' &&
    !Array.isArray(args) &&
    'server' in args &&
    args.server === 'true-north'
  )
}
