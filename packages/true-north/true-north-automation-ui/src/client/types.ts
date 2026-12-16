/** Exact user requests accepted by the automation page's lifecycle owner. */
import type { AutomationConnection, AutomationEventId, AutomationOperationId, AutomationQuestionId, AutomationRuleId, AutomationRuleInput } from '@deepseek-ai/dsh-true-north-automation/types'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { DeliveryId, DeliveryReconciliation } from '@deepseek-ai/dsh-true-north-notification-delivery/types'

/** Commands contain user intent; the owner freezes a retry identity before sending. */
export type AutomationCommand =
  | { kind: 'saveRule'; rule: AutomationRuleInput }
  | { kind: 'removeRule'; id: AutomationRuleId }
  | { kind: 'enable'; id: AutomationRuleId; enabled: boolean }
  | { kind: 'start'; ruleId: AutomationRuleId; payload: Record<string, import('@deepseek-ai/dsh-util-values').JsonValue>; matterKey: string }
  | { kind: 'answer'; questionId: AutomationQuestionId; revision: number; answer: string }
  | { kind: 'cancel'; operationId: AutomationOperationId }
  | { kind: 'recheck'; operationId: AutomationOperationId; at: string; reason: string }
  | { kind: 'replay'; ruleId: AutomationRuleId; eventIds: AutomationEventId[] }
  | { kind: 'saveConnection'; connection: AutomationConnection }
  | { kind: 'probe'; id: AutomationConnection['id'] }
  | { kind: 'retryDelivery'; id: DeliveryId }
  | { kind: 'reconcileDelivery'; request: DeliveryReconciliation }
/** Actions injected into native automation views. */
export interface AutomationActions {
  hooks: { catalog: import('@deepseek-ai/dsh-client-ui-schedule/client').ScheduleUi['catalog'] }
  openPlan: (id: string) => void
  openConversation: (id: string) => void
  send: (command: AutomationCommand) => Promise<boolean>
  retry: () => Promise<boolean>
  openExecution: (execution: import('@deepseek-ai/dsh-true-north-automation/types').AutomationExecution) => void
}
/** Localized text supplied by the Client locale service. */
export type AutomationText = PropsLocale<'trueNorthAutomation'>['t']
