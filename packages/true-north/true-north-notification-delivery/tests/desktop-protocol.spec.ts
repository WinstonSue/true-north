/** Native notification envelopes expose bounded summaries and exact entity navigation only. */
import { expect, it } from 'vitest'
import { parseDesktopNotificationRequest, parseDesktopNotificationResult } from '../src/desktop-protocol.ts'

it('rejects executable or external targets and malformed receipt identities', () => {
  const request = { type: 'business-notification', id: '42fe655a-62f9-4209-9bc4-a3a2107989d6', title: 'Review', body: 'Business summary', target: 'tn://automation/operations/one' }
  expect(parseDesktopNotificationRequest(request)).toEqual(request)
  for (const target of ['javascript:alert(1)', 'https://example.com/', 'tn://user:secret@automation/operations/one'])
    expect(parseDesktopNotificationRequest({ ...request, target })).toBeUndefined()
  expect(parseDesktopNotificationRequest({ ...request, body: 'x'.repeat(65537) })).toBeUndefined()
  expect(parseDesktopNotificationResult({ type: 'business-notification-result', id: 'other', status: 'sent', messageId: 'one' })).toBeUndefined()
})
