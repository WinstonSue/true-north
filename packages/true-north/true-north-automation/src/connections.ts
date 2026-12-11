/** Connection validation and capability-probe persistence for Automation. */
import type { AutomationTransaction } from './database.ts'
import { AutomationError } from './error.ts'
import type * as T from './types.ts'

/**
 * Validate provider-specific connection constraints before persistence.
 * @param connection - Parsed connection input.
 */
export function validateAutomationConnection(connection: T.AutomationConnection): void {
  if ((connection.kind === 'codenote') !== (connection.provider === 'codenote'))
    throw new AutomationError('AUTOMATION_INVALID_INPUT', 'Connection kind and provider differ.')
  if (['dingtalk', 'wecom', 'slack', 'discord'].includes(connection.provider) && connection.endpoint)
    throw new AutomationError(
      'AUTOMATION_INVALID_INPUT',
      'Store the complete notification Webhook URL in the referenced credential.',
    )
  if (connection.provider === 'feishu' && connection.endpoint) {
    let url: URL
    try {
      url = new URL(connection.endpoint)
    } catch (cause) {
      throw new AutomationError('AUTOMATION_INVALID_INPUT', 'Choose an HTTPS Feishu API origin.', { cause })
    }
    if (url.protocol !== 'https:' || url.origin !== connection.endpoint || url.username || url.password)
      throw new AutomationError(
        'AUTOMATION_INVALID_INPUT',
        'Choose an HTTPS Feishu API origin without credentials, paths or query parameters.',
      )
  }
}

/**
 * Persist a connection probe result and release configuration-blocked project operations when available.
 * @param tx - Active SQLite transaction.
 * @param id - Connection alias probed.
 * @param snapshot - Connection state observed before the probe started.
 * @param result - Probe availability outcome.
 * @returns persisted connection record.
 */
export async function applyConnectionProbeResult(
  tx: AutomationTransaction,
  id: T.AutomationConnectionId,
  snapshot: T.AutomationConnection,
  result: { available: boolean; problem: string | null },
): Promise<T.AutomationConnection> {
  const current = await tx.get('connection', id)
  if (!current || JSON.stringify(current) !== JSON.stringify(snapshot))
    throw new AutomationError('AUTOMATION_REQUEST_CONFLICT', 'The connection changed during its capability check.')
  const value: T.AutomationConnection = {
    ...current,
    status: current.enabled ? (result.available ? 'available' : 'unavailable') : 'disabled',
    problem: result.problem,
  }
  await tx.put('connection', id, value)
  if (result.available)
    for (const operation of await tx.all('operation'))
      if (
        operation.status === 'blocked' &&
        operation.executionStatus === 'configuration_blocked' &&
        operation.rule.action.kind === 'project' &&
        operation.rule.action.connectionId === id
      )
        await tx.put('operation', operation.id, {
          ...operation,
          status: operation.execution ? 'waiting_external' : 'pending',
          problem: null,
          waitingReason: null,
        })
  return value
}
