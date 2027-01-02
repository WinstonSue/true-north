/** Growth owns localized inbox labels for merged default-slot reminders without modifying stored rows. */
import type { NotificationRecord } from '@deepseek-ai/dsh-true-north-notifications/types'
import type { NotificationPresentation } from '../notifications/presentation.ts'
import type { GrowthLocaleKey } from './locales.ts'

const DIGEST_TITLE_KEY: Record<string, GrowthLocaleKey> = {
  'tn://growth/todos/digest-todo': 'todoDigestTitle',
  'tn://growth/tasks/digest-task': 'taskDigestTitle',
  'tn://growth/habits/digest-habit': 'habitDigestTitle',
}

/**
 * Present Growth reminders in the active UI locale while leaving durable inbox fields unchanged.
 * @param row - Stored Growth notification record from the shared inbox.
 * @param t - Active Growth dictionary formatter.
 * @returns Localized title, body and source label for Desktop and Mobile inbox views.
 */
export function growthNotificationPresentation(
  row: NotificationRecord,
  t: (key: GrowthLocaleKey, params?: Record<string, unknown>) => string,
): NotificationPresentation {
  const digestKey = row.target?.kind === 'entity' ? DIGEST_TITLE_KEY[row.target.uri] : undefined
  if (digestKey) {
    return {
      title: t(digestKey),
      body: row.body ? `${row.title} · ${row.body}` : row.title,
      source: t('title'),
    }
  }
  return {
    title: row.title,
    body: row.body,
    source: t('title'),
  }
}
