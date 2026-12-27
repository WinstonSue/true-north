/** Exact user requests accepted by the automation page's lifecycle owner. */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { AutomationCommand } from '@deepseek-ai/dsh-true-north-client-core/automation'

export type { AutomationCommand } from '@deepseek-ai/dsh-true-north-client-core/automation'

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
