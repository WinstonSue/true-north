/** A desktop send requires the native receipt and loses certainty on cancellation or process loss. */
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { DeliveryInput, DeliveryRequestId } from '@deepseek-ai/dsh-true-north-notification-delivery/types'
import type { DesktopNotificationCancel, DesktopNotificationRequest } from '@deepseek-ai/dsh-true-north-notification-delivery/desktop-protocol'
import { DesktopNotificationBridge } from '../src/business-notifications.ts'

const input: DeliveryInput = { requestId: brandString<DeliveryRequestId>('request'), channelId: 'desktop', subjectKey: 'operation', title: 'Review required', body: 'Choose the next step', target: 'tn://automation/operations/operation' }

it('does not settle when IPC accepts a write and requires the matching show receipt', async () => {
  const sent: (DesktopNotificationRequest | DesktopNotificationCancel)[] = []
  const bridge = new DesktopNotificationBridge({ send: async (request) => { sent.push(request) }, subscribe: () => () => {} })
  const lifetime = new AbortController()
  let settled = false
  const outcome = bridge.send(input, lifetime.signal).then((value) => { settled = true; return value })
  await Promise.resolve()
  const request = sent[0]
  if (!request) throw new Error('Expected an IPC request')
  expect(settled).toBe(false)
  bridge.accept({ type: 'business-notification-result', id: 'not-a-valid-id', status: 'sent', messageId: 'other' })
  expect(settled).toBe(false)
  bridge.accept({ type: 'business-notification-result', id: request.id, status: 'sent', messageId: request.id })
  expect(await outcome).toEqual({ status: 'sent', messageId: request.id })
  await bridge.close()
})

it('retains an unknown outcome after an admitted write loses its reply', async () => {
  const sent: (DesktopNotificationRequest | DesktopNotificationCancel)[] = []
  const bridge = new DesktopNotificationBridge({ send: async (request) => { sent.push(request) }, subscribe: () => () => {} })
  const lifetime = new AbortController(), result = bridge.send(input, lifetime.signal)
  await Promise.resolve()
  lifetime.abort()
  expect((await result).status).toBe('unknown')
  expect(sent.filter(value => value.type === 'business-notification')).toHaveLength(1)
  await bridge.close()
  expect((await bridge.send(input, new AbortController().signal)).status).toBe('unknown')
  expect(sent.filter(value => value.type === 'business-notification')).toHaveLength(1)
})

it('withdraws an unsent request before the provider finishes unloading', async () => {
  const sent: (DesktopNotificationRequest | DesktopNotificationCancel)[] = []
  const bridge = new DesktopNotificationBridge({ send: async (request) => { sent.push(request) }, subscribe: () => () => {} })
  const result = bridge.send(input, new AbortController().signal)
  await bridge.close()
  expect((await result).status).toBe('unknown')
  expect(sent.filter(value => value.type === 'business-notification')).toHaveLength(0)
})

it('refuses an oversized native request before crossing the process protocol', async () => {
  const sent: (DesktopNotificationRequest | DesktopNotificationCancel)[] = []
  const bridge = new DesktopNotificationBridge({ send: async (request) => { sent.push(request) }, subscribe: () => () => {} })
  const result = await bridge.send({ ...input, body: 'x'.repeat(65537) }, new AbortController().signal)
  expect(result.status).toBe('failed')
  expect(sent).toHaveLength(0)
  await bridge.close()
})
