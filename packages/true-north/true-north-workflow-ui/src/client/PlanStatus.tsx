/** Localized run status shared by automation history, schedules and workflow details. */
import { Tag, type TagTone } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { WorkflowPlanStatus } from '@deepseek-ai/dsh-true-north-workflow/types'

const planTones = {
  running: 'info',
  awaiting_interaction: 'warning',
  waiting_external: 'info',
  conflict: 'warning',
  completed: 'success',
  partial: 'warning',
  cancelled: 'neutral',
  rolling_back: 'info',
  rolled_back: 'neutral',
  blocked_plugin: 'danger',
  result_unknown: 'warning',
} satisfies Record<WorkflowPlanStatus, TagTone>

/**
 * @param props - Recorded plan status and workflow dictionary.
 * @returns A labeled run status with unresolved outcomes distinct from failures.
 */
export function PlanStatus({ status, t }: PropsLocale<'trueNorthWorkflow'> & { status: WorkflowPlanStatus }) {
  return <Tag tone={planTones[status]}>{t(`status.${status}`)}</Tag>
}
