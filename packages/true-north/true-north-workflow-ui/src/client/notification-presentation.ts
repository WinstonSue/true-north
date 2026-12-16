/** Workflow owns the localized meaning of its source-scoped inbox records. */
import type { NotificationRecord } from '@deepseek-ai/dsh-true-north-notifications/types'
import type { NotificationPresentation } from '@deepseek-ai/dsh-true-north-notifications-ui/client'
import type { WorkflowText } from './types.ts'

/**
 * Present pending confirmation or conflict attention without changing the stored notification.
 * @param row - Workflow's durable inbox record, retaining its authored plan title and node key.
 * @param t - Current Workflow dictionary.
 * @returns localized attention text and its visual cue; navigation and read actions still use the original row.
 */
export function workflowNotificationPresentation(row: NotificationRecord, t: WorkflowText): NotificationPresentation {
  const conflict = row.target?.kind === 'entity' && row.target.uri.startsWith('tn://workflow/tickets/')
  return {
    attention: true,
    title: `${t(conflict ? 'notificationConflict' : 'notificationPending')} · ${row.title}`,
    body: t('notificationStep', { step: row.body }),
    source: t('notificationSource'),
  }
}
