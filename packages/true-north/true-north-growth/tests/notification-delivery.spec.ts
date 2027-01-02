/** A committed but unconfirmed inbox send keeps its exact due id and is acknowledged only after acceptance. */
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it, vi } from 'vitest'
import { GrowthNotificationDelivery, type GrowthNotificationPorts } from '../src/notification-delivery.ts'
import type { GrowthNotification, GrowthNotificationId } from '../src/types.ts'
import type { NotificationId, NotificationInput } from '@deepseek-ai/dsh-true-north-notifications/types'

it('retries uncertain delivery unchanged and drains accepted delivery acknowledgement on unload', async (test) => {
  const fact: GrowthNotification = {
    id: brandString<GrowthNotificationId>('original-slot'),
    kind: 'todo',
    entityId: 'todo' as GrowthNotification['entityId'],
    title: 'Due task',
    resource: { uri: 'tn://growth/todos/todo', revision: '1' },
    slotDate: '2026-11-13',
    slotTime: '09:00',
    occurredAt: '2026-11-13T01:00:00.000Z',
  }
  const stored: NotificationInput[] = [],
    accepted = Promise.withResolvers<undefined>()
  const acknowledge = vi.fn(async () => {
      await accepted.promise
    }),
    report = vi.fn()
  const worker = new GrowthNotificationDelivery(
    {
      pending: async () => [fact],
      acknowledge,
      report,
      upsert: vi.fn<GrowthNotificationPorts['upsert']>(async (input) => {
        stored.push(structuredClone(input))
        if (stored.length === 1) throw new Error('Committed but response lost')
        return { status: 'stored', id: brandString<NotificationId>('inbox') }
      }),
    },
    1,
  )
  test.onTestFinished(() => worker.close())
  worker.notify()
  await vi.waitFor(() => {
    expect(acknowledge).toHaveBeenCalledOnce()
  })
  let closed = false
  const closing = worker.close().then(() => {
    closed = true
  })
  await Promise.resolve()
  expect(closed).toBe(false)
  expect(stored).toHaveLength(2)
  expect(stored[1]).toEqual(stored[0])
  expect(stored[0]?.dedupeKey).toBe(fact.id)
  accepted.resolve(undefined)
  await closing
  expect(report).toHaveBeenCalledOnce()
})

it('uses a day-scoped muteKey for digest reminders while keeping entity-scoped muteKey for individual items', async (test) => {
  const fact: GrowthNotification = {
    id: brandString<GrowthNotificationId>('digest-slot'),
    kind: 'todo',
    entityId: 'digest-todo' as GrowthNotification['entityId'],
    title: 'Alpha · Beta',
    resource: { uri: 'tn://growth/todos/digest-todo', revision: '1' },
    slotDate: '2026-11-13',
    slotTime: '09:00',
    occurredAt: '2026-11-13T01:00:00.000Z',
  }
  const stored: NotificationInput[] = []
  let done = false
  const worker = new GrowthNotificationDelivery(
    {
      pending: async () => (done ? [] : [fact]),
      acknowledge: async () => {
        done = true
      },
      report: vi.fn(),
      upsert: async (input) => {
        stored.push(structuredClone(input))
        return { status: 'stored', id: brandString<NotificationId>('inbox-digest') }
      },
    },
    1,
  )
  test.onTestFinished(() => worker.close())
  worker.notify()
  await vi.waitFor(() => {
    expect(done).toBe(true)
  })
  expect(stored[0]?.muteKey).toBe('todo:digest-todo:2026-11-13')
})
