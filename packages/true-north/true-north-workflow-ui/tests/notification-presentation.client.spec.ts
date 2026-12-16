/** Workflow localizes inbox attention while preserving authored titles and original destinations. */
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { workflowNotificationPresentation } from '../src/client/notification-presentation.ts'
import { en, zh } from '../src/client/locales.ts'
import type { NotificationId, NotificationRecord } from '@deepseek-ai/dsh-true-north-notifications/types'

it('distinguishes exact pending and conflict destinations in the active locale without changing stored state', () => {
  const row: NotificationRecord = {
    id: brandString<NotificationId>('notification'), source: 'workflow', dedupeKey: 'workspace:one', muteKey: 'workspace:one',
    title: 'My authored plan', body: 'review', target: { kind: 'entity', uri: 'tn://workflow/workspaces/one' },
    createdAt: '2026-11-14T00:00:00Z', updatedAt: '2026-11-14T00:00:00Z', readAt: null,
  }
  const original = structuredClone(row)
  expect(workflowNotificationPresentation(row, makeTranslate(en))).toEqual({
    attention: true, title: `${en.notificationPending} · ${row.title}`, body: 'Step: review', source: en.notificationSource,
  })
  expect(workflowNotificationPresentation({ ...row, target: { kind: 'entity', uri: 'tn://workflow/tickets/two' } }, makeTranslate(zh)))
    .toEqual({ attention: true, title: `${zh.notificationConflict} · ${row.title}`, body: '步骤：review', source: zh.notificationSource })
  expect(row).toEqual(original)
})
