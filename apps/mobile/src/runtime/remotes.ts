/** Companion-safe Remote contribution assembly with zero PC desktop UI dependencies. */
import type { Context } from '@deepseek-ai/cordis'
import agentPresetsRemote from '@deepseek-ai/dsh-agent-preset-registry/remote'
import type {} from '@deepseek-ai/dsh-agent-preset-registry/types'
import remoteAccessRemote from '@deepseek-ai/dsh-api-remote-access/remote'
import sessionRemote from '@deepseek-ai/dsh-api-session-controller/remote'
import type {} from '@deepseek-ai/dsh-api-session-controller/remote-events'
import type {} from '@deepseek-ai/dsh-api-session-controller/types'
import settingsControllerRemote from '@deepseek-ai/dsh-api-settings-controller/remote'
import workspaceRemote from '@deepseek-ai/dsh-api-workspace-controller/remote'
import type {} from '@deepseek-ai/dsh-api-workspace-controller/types'
import fileUploadsRemote from '@deepseek-ai/dsh-client-file-upload/remote'
import sessionFeedbackRemote from '@deepseek-ai/dsh-command-feedback/remote'
import commandsRemote from '@deepseek-ai/dsh-commands/remote'
import type {} from '@deepseek-ai/dsh-commands/types'
import goalsRemote from '@deepseek-ai/dsh-goal/remote'
import llmRemote from '@deepseek-ai/dsh-llm/remote'
import type {} from '@deepseek-ai/dsh-llm/types'
import messageFeedbackRemote from '@deepseek-ai/dsh-message-feedback/remote'
import permissionPresetsRemote from '@deepseek-ai/dsh-permission-presets/remote'
import type {} from '@deepseek-ai/dsh-permission-presets/types'
import scheduleRemote from '@deepseek-ai/dsh-schedule/remote'
import type {} from '@deepseek-ai/dsh-schedule/client'
import subagentsRemote from '@deepseek-ai/dsh-subagent/remote'
import type {} from '@deepseek-ai/dsh-subagent/client'
import trueNorthAccountsRemote from '@deepseek-ai/dsh-true-north-accounts/remote'
import trueNorthAutomationRemote from '@deepseek-ai/dsh-true-north-automation/remote'
import trueNorthBusinessRemote from '@deepseek-ai/dsh-true-north-business/remote'
import trueNorthExpenseRemote from '@deepseek-ai/dsh-true-north-expense/remote'
import trueNorthGrowthRemote from '@deepseek-ai/dsh-true-north-growth/remote'
import trueNorthInventoryRemote from '@deepseek-ai/dsh-true-north-inventory/remote'
import trueNorthLibraryRemote from '@deepseek-ai/dsh-true-north-library/remote'
import trueNorthNotificationDeliveryRemote from '@deepseek-ai/dsh-true-north-notification-delivery/remote'
import trueNorthNotificationsRemote from '@deepseek-ai/dsh-true-north-notifications/remote'
import trueNorthTravelRemote from '@deepseek-ai/dsh-true-north-travel/remote'
import trueNorthWorkflowAssistRemote from '@deepseek-ai/dsh-true-north-workflow-assist/remote'
import trueNorthWorkflowRemote from '@deepseek-ai/dsh-true-north-workflow/remote'
import type {} from '@deepseek-ai/dsh-user-approval/types'
import userQuestionsRemote from '@deepseek-ai/dsh-user-questions/remote'
import type {} from '@deepseek-ai/dsh-user-questions/types'
import webRemote from '@deepseek-ai/dsh-web/remote'
import type {} from '@deepseek-ai/dsh-web/types'

export type {} from '@deepseek-ai/dsh-agent-preset-registry/remote'
export type {} from '@deepseek-ai/dsh-api-remote-access/remote'
export type {} from '@deepseek-ai/dsh-api-session-controller/remote'
export type {} from '@deepseek-ai/dsh-api-settings-controller/remote'
export type {} from '@deepseek-ai/dsh-api-workspace-controller/remote'
export type {} from '@deepseek-ai/dsh-client-file-upload/remote'
export type {} from '@deepseek-ai/dsh-command-feedback/remote'
export type {} from '@deepseek-ai/dsh-commands/remote'
export type {} from '@deepseek-ai/dsh-goal/remote'
export type {} from '@deepseek-ai/dsh-llm/remote'
export type {} from '@deepseek-ai/dsh-message-feedback/remote'
export type {} from '@deepseek-ai/dsh-permission-presets/remote'
export type {} from '@deepseek-ai/dsh-schedule/remote'
export type {} from '@deepseek-ai/dsh-subagent/remote'
export type {} from '@deepseek-ai/dsh-true-north-accounts/remote'
export type {} from '@deepseek-ai/dsh-true-north-automation/remote'
export type {} from '@deepseek-ai/dsh-true-north-business/remote'
export type {} from '@deepseek-ai/dsh-true-north-expense/remote'
export type {} from '@deepseek-ai/dsh-true-north-growth/remote'
export type {} from '@deepseek-ai/dsh-true-north-inventory/remote'
export type {} from '@deepseek-ai/dsh-true-north-library/remote'
export type {} from '@deepseek-ai/dsh-true-north-notification-delivery/remote'
export type {} from '@deepseek-ai/dsh-true-north-notifications/remote'
export type {} from '@deepseek-ai/dsh-true-north-travel/remote'
export type {} from '@deepseek-ai/dsh-true-north-workflow-assist/remote'
export type {} from '@deepseek-ai/dsh-true-north-workflow/remote'
export type {} from '@deepseek-ai/dsh-user-questions/remote'
export type {} from '@deepseek-ai/dsh-web/remote'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface TypertRemoteEventSelection {
    'agent-preset/selected': true
    'approval/request': true
    'api-session/activity': true
    'api-session/added': true
    'api-session/error': true
    'api-session/removed': true
    'api-session/status': true
    'commands/change': true
    'goal/activation-changed': true
    'llm/adapters-updated': true
    'llm/models-updated': true
    'permission-presets/catalog-changed': true
    'schedule/changed': true
    'user-questions/request': true
    'web/providers-changed': true
  }
}

const COMPANION_CONTRIBUTIONS = [
  remoteAccessRemote,
  trueNorthAccountsRemote,
  trueNorthInventoryRemote,
  trueNorthExpenseRemote,
  trueNorthNotificationsRemote,
  trueNorthAutomationRemote,
  trueNorthNotificationDeliveryRemote,
  trueNorthGrowthRemote,
  trueNorthLibraryRemote,
  trueNorthTravelRemote,
  trueNorthWorkflowRemote,
  trueNorthWorkflowAssistRemote,
  trueNorthBusinessRemote,
  agentPresetsRemote,
  commandsRemote,
  settingsControllerRemote,
  goalsRemote,
  llmRemote,
  scheduleRemote,
  messageFeedbackRemote,
  sessionFeedbackRemote,
  fileUploadsRemote,
  permissionPresetsRemote,
  subagentsRemote,
  sessionRemote,
  workspaceRemote,
  userQuestionsRemote,
  webRemote,
] as const

/**
 * Mount all companion-device Remote namespaces on the mobile Client context.
 * @param ctx - Client Cordis root carrying `ctx.remote`.
 * @returns Disposer unwinding every mounted namespace in reverse order.
 */
export async function mountCompanionRemotes(ctx: Context): Promise<() => Promise<void>> {
  const disposers: Array<() => Promise<void>> = []
  try {
    for (const contribution of COMPANION_CONTRIBUTIONS) {
      disposers.push(await ctx.remote.$mount(contribution))
    }
  } catch (error) {
    for (const dispose of disposers.reverse()) await dispose()
    throw error
  }
  return async () => {
    for (const dispose of disposers.reverse()) await dispose()
  }
}
