/** Stable identities and canonical hashes for durable workflow retries. */
import { createHash } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { WorkflowCommandKey, WorkflowContributionId, WorkflowPlanId, WorkflowWorkspaceId } from './types.ts'

/**
 * Hash JSON with stable UTF-16 object-key ordering, independent of process locale.
 * @param value - Complete input or identity fields.
 * @returns canonical SHA-256 digest.
 */
export function hashWorkflowValue(value: JsonValue | object): string {
  const json = JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : entry,
  )
  return createHash('sha256').update(json).digest('hex')
}

/**
 * Identify the exact action authorized by one confirmation.
 * @param workspaceId - Durable confirmation identity.
 * @param commandId - Exact paired action.
 * @returns its stable business retry identity.
 */
export function workspaceCommandKey(
  workspaceId: WorkflowWorkspaceId,
  commandId: WorkflowContributionId,
): WorkflowCommandKey {
  return brandString<WorkflowCommandKey>(`workspace:${workspaceId}:${commandId}`)
}

/**
 * Identify a forward or inverse action within a frozen plan.
 * @param planId - Frozen plan identity.
 * @param nodeKey - Authored node key.
 * @param compensate - Select the separate inverse action identity.
 * @returns a stable command identity retained across restarts.
 */
export function nodeCommandKey(planId: WorkflowPlanId, nodeKey: string, compensate = false): WorkflowCommandKey {
  return brandString<WorkflowCommandKey>(JSON.stringify([planId, compensate ? 'compensate' : 'command', nodeKey]))
}
