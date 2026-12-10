/** Native show, user clicks and Host teardown have separate owned settlements. */
import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { DesktopNotificationId, DesktopNotificationRequest } from '@deepseek-ai/dsh-true-north-notification-delivery/desktop-protocol'
import { DesktopBusinessNotifications } from '../src/business-notifications.ts'

class NativeNotification extends EventEmitter {
  show = vi.fn()
  close = vi.fn()
}
const request: DesktopNotificationRequest = { type: 'business-notification', id: brandString<DesktopNotificationId>('42fe655a-62f9-4209-9bc4-a3a2107989d6'), title: 'Review', body: 'Check the result', target: 'tn://automation/operations/one' }

it('confirms only the native show and preserves the target until a user click', async () => {
  const native = new NativeNotification(), open = vi.fn()
  const notifications = new DesktopBusinessNotifications({ supported: () => true, create: () => native, open })
  const signal = new AbortController()
  const outcome = notifications.show(request, signal.signal)
  expect(native.show).toHaveBeenCalledOnce()
  expect(open).not.toHaveBeenCalled()
  native.emit('show')
  expect(await outcome).toEqual({ type: 'business-notification-result', id: request.id, status: 'sent', messageId: request.id })
  native.emit('click')
  expect(open).toHaveBeenCalledExactlyOnceWith(request.target)
  expect(native.close).toHaveBeenCalledOnce()
  expect(native.eventNames()).toHaveLength(0)
  notifications.close()
})

it('settles process loss as unknown and detaches a late native show and click', async () => {
  const native = new NativeNotification(), open = vi.fn(), lifetime = new AbortController()
  const notifications = new DesktopBusinessNotifications({ supported: () => true, create: () => native, open })
  const result = notifications.show(request, lifetime.signal)
  lifetime.abort()
  expect((await result).status).toBe('unknown')
  native.emit('show'); native.emit('click')
  expect(open).not.toHaveBeenCalled()
  expect(native.close).toHaveBeenCalledOnce()
  expect(native.eventNames()).toHaveLength(0)
  notifications.close()
})

it('reports explicit native failure without treating it as sent', async () => {
  const native = new NativeNotification()
  const notifications = new DesktopBusinessNotifications({ supported: () => true, create: () => native, open: () => {} })
  const result = notifications.show(request, new AbortController().signal)
  native.emit('failed')
  expect((await result).status).toBe('failed')
  notifications.close()
})

it('keeps an interrupted native show unknown and releases the partially created object', async () => {
  const native = new NativeNotification()
  native.show.mockImplementation(() => { throw new Error('Native transport interrupted') })
  const notifications = new DesktopBusinessNotifications({ supported: () => true, create: () => native, open: () => {} })
  expect((await notifications.show(request, new AbortController().signal)).status).toBe('unknown')
  expect(native.close).toHaveBeenCalledOnce()
  expect(native.eventNames()).toHaveLength(0)
  notifications.close()
})
