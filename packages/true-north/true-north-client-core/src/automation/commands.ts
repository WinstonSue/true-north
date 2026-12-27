/** UI-free automation command vocabulary and remote dispatcher shared by desktop and mobile clients. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import { RemoteError, type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { assertNever, type JsonValue } from '@deepseek-ai/dsh-util-values'
import type {
  AutomationConnection,
  AutomationEventId,
  AutomationOperationId,
  AutomationQuestionId,
  AutomationRequestId,
  AutomationRuleId,
  AutomationRuleInput,
} from '@deepseek-ai/dsh-true-north-automation/types'
import type { DeliveryId, DeliveryReconciliation } from '@deepseek-ai/dsh-true-north-notification-delivery/types'

/** Commands contain user intent; the caller freezes a retry identity before sending. */
export type AutomationCommand =
  | { kind: 'saveRule'; rule: AutomationRuleInput }
  | { kind: 'removeRule'; id: AutomationRuleId }
  | { kind: 'enable'; id: AutomationRuleId; enabled: boolean }
  | { kind: 'start'; ruleId: AutomationRuleId; payload: Record<string, JsonValue>; matterKey: string }
  | { kind: 'answer'; questionId: AutomationQuestionId; revision: number; answer: string }
  | { kind: 'cancel'; operationId: AutomationOperationId }
  | { kind: 'recheck'; operationId: AutomationOperationId; at: string; reason: string }
  | { kind: 'replay'; ruleId: AutomationRuleId; eventIds: AutomationEventId[] }
  | { kind: 'saveConnection'; connection: AutomationConnection }
  | { kind: 'probe'; id: AutomationConnection['id'] }
  | { kind: 'retryDelivery'; id: DeliveryId }
  | { kind: 'reconcileDelivery'; request: DeliveryReconciliation }

/** Remote error codes representing terminal rejections that should not remain pending for retry. */
export const TERMINAL_AUTOMATION_ERROR_CODES: ReadonlySet<string> = new Set([
  'AUTOMATION_INVALID_INPUT',
  'AUTOMATION_REQUEST_CONFLICT',
  'AUTOMATION_NOT_FOUND',
  'AUTOMATION_PERMISSION_DENIED',
  'AUTOMATION_CONFIGURATION',
  'automation/selection-unavailable',
  'gateway/bad-request',
  'notification-delivery/conflict',
  'notification-delivery/invalid-request',
  'notification-delivery/not-found',
  'notification-delivery/reconciliation-required',
])

/**
 * Execute one frozen automation command through the generated remote namespaces.
 * @param ctx - Client context carrying `remote.trueNorthAutomation` and `remote.trueNorthNotificationDelivery`.
 * @param requestId - Stable idempotency key for this user intent.
 * @param command - Exact automation or delivery command to invoke.
 * @returns The remote result from the owning host service.
 */
export async function dispatchAutomationCommand(
  ctx: Context,
  requestId: AutomationRequestId,
  command: AutomationCommand,
): Promise<RemoteResult<unknown>> {
  const remote = ctx.remote.trueNorthAutomation
  switch (command.kind) {
    case 'saveRule': return remote.saveRule({ requestId, rule: command.rule })
    case 'removeRule': return remote.removeRule({ requestId, id: command.id })
    case 'enable': return remote.setRuleEnabled({ requestId, id: command.id, enabled: command.enabled })
    case 'start': return remote.start({ requestId, ruleId: command.ruleId, payload: command.payload, matterKey: command.matterKey })
    case 'answer': return remote.answer({ requestId, questionId: command.questionId, revision: command.revision, answer: command.answer })
    case 'cancel': return remote.cancel({ requestId, operationId: command.operationId })
    case 'recheck': return remote.recheck({ requestId, operationId: command.operationId, at: command.at, reason: command.reason })
    case 'replay': return remote.replay({ requestId, ruleId: command.ruleId, eventIds: command.eventIds })
    case 'saveConnection': return remote.saveConnection({ requestId, connection: command.connection })
    case 'probe': return remote.probeConnection(command.id)
    case 'retryDelivery': {
      const current = await ctx.remote.trueNorthNotificationDelivery.get(command.id)
      if (!current.ok) return current
      if (!current.value) return { ok: false as const, error: new RemoteError('automation/selection-unavailable', 'The notification record is unavailable.', {}) }
      if (['pending', 'sending', 'sent', 'unknown'].includes(current.value.status)) return current
      return ctx.remote.trueNorthNotificationDelivery.retry(command.id)
    }
    case 'reconcileDelivery': {
      const request = command.request
      const current = await ctx.remote.trueNorthNotificationDelivery.get(request.id)
      if (!current.ok) return current
      if (!current.value) return { ok: false as const, error: new RemoteError('automation/selection-unavailable', 'The notification record is unavailable.', {}) }
      const record = current.value
      const status = request.outcome === 'sent' ? 'sent' : 'failed'
      if (record.status === status && record.attempt === request.expectedAttempt && record.reason === request.evidence
        && record.messageId === request.messageId) return current
      return ctx.remote.trueNorthNotificationDelivery.reconcileUnknown(request)
    }
    default: return assertNever(command)
  }
}
