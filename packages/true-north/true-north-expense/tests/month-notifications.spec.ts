/** Shanghai month-end selection and ordered statement delivery retain the original inbox semantics. */
import { expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { statementMonthOf } from '../src/calendar.ts'
import { monthNotification, MonthNotificationDelivery } from '../src/month-notifications.ts'
import type { NotificationId, NotificationInput } from '@deepseek-ai/dsh-true-north-notifications/types'

it.each([
  ['2026-09-29T15:59:59.999Z', '2026-08'], ['2026-09-29T16:00:00.000Z', '2026-09'],
  ['2026-09-30T16:00:00.000Z', '2026-09'], ['2028-02-28T16:00:00.000Z', '2028-02'],
  ['2026-12-30T16:00:00.000Z', '2026-12'], ['2027-01-01T00:00:00.000Z', '2026-12'],
])('selects the statement month at the exact Shanghai calendar boundary %s', (instant, month) => {
  expect(statementMonthOf(new Date(instant))).toBe(month)
})

it('includes separate currency and unknown groups and still produces a zero-transaction notification', () => {
  const grouped = monthNotification('2026-09', [{ currency: 'CNY', income: 0, expense: 12.3, net: -12.3 }, { currency: 'JPY', income: 500, expense: 0, net: 500 }, { currency: null, income: 7, expense: 0, net: 7 }])
  expect(grouped.body).toBe('CNY · 收入 0.00 · 支出 12.30\nJPY · 收入 500 · 支出 0\n币种待确认 · 收入 7.00 · 支出 0.00')
  expect(monthNotification('2026-09', [])).toMatchObject({ source: 'expense', dedupeKey: 'month:2026-09', title: '2026年9月账单', body: '收入 0.00 · 支出 0.00', target: { kind: 'panel', panelId: 'true-north-expense' } })
})

it('retries the same unknown payload before refreshing a changed month and drains the active send', async (test) => {
  let now = new Date('2026-09-29T15:59:59Z')
  const sent: NotificationInput[] = [], totals = vi.fn(async () => []), report = vi.fn(), gate = Promise.withResolvers<undefined>()
  const worker = new MonthNotificationDelivery({ now: () => now, totals, report, upsert: async (input) => {
    sent.push(structuredClone(input))
    if (sent.length === 1) { now = new Date('2026-09-29T16:00:00Z'); worker.notify(); throw new Error('Accepted but response lost') }
    if (sent.length === 3) await gate.promise
    return { status: 'stored', id: brandString<NotificationId>('month') }
  } }, 10000, 0, 1)
  test.onTestFinished(async () => { gate.resolve(undefined); await worker.close() })
  await vi.waitFor(() => { expect(sent).toHaveLength(3) })
  expect(sent[1]).toEqual(sent[0])
  expect(sent.map(input => input.dedupeKey)).toEqual(['month:2026-08', 'month:2026-08', 'month:2026-09'])
  expect(totals.mock.calls).toEqual([['2026-08'], ['2026-09']])
  let closed = false
  const closing = worker.close().then(() => { closed = true })
  await Promise.resolve(); expect(closed).toBe(false)
  gate.resolve(undefined); await closing
  expect(report).toHaveBeenCalledOnce()
})
