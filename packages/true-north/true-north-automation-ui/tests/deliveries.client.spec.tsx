// @vitest-environment jsdom
/** Unknown delivery recovery keeps evidence tied to the reviewed attempt and exposes older unresolved outcomes. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ResourceProtocolMap, ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { DeliveryId, DeliveryPage, DeliveryRecord, DeliveryRequestId } from '@deepseek-ai/dsh-true-north-notification-delivery/types'
import type { AutomationOperationId } from '@deepseek-ai/dsh-true-north-automation/types'
import type { AutomationCommand } from '../src/client/types.ts'
import type {} from '../src/client/resource.ts'
import type {} from '../src/client/index.ts'
import { DeliveryList } from '../src/client/Deliveries.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
const t = makeTranslate(en)
function record(): DeliveryRecord {
  return { id: brandString<DeliveryId>('delivery'), input: { requestId: brandString<DeliveryRequestId>('request'), channelId: 'desktop',
    subjectKey: 'operation', title: 'Review trip', body: 'Review the result' }, status: 'unknown', attempt: 1, nextAttemptAt: null,
  messageId: null, reason: 'receipt-lost', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:01.000Z' }
}
function fixture(page: DeliveryPage) {
  const addresses: string[] = [], send = vi.fn(async (_command: AutomationCommand) => false), retry = vi.fn(async () => true)
  function useResource<P extends keyof ResourceProtocolMap>(address: string): ResourceSnapshot<ResourceProtocolMap[P]> {
    addresses.push(address)
    const values: Partial<ResourceProtocolMap> = { 'true-north-automation-deliveries': page }
    const protocol = new URL(address).hostname as P
    return { status: 'live', value: values[protocol], failure: undefined }
  }
  const props: Parameters<typeof DeliveryList>[0] = { operationId: brandString<AutomationOperationId>('operation'), disabled: false,
    busy: false, uncertain: false, notice: null, useResource, send, retry, t }
  return { props, addresses, send, retry }
}

it('exposes unresolved counts beyond the current page and resets pagination when selecting unknown outcomes', () => {
  const f = fixture({ items: [{ ...record(), status: 'failed' }], unknownCount: 4, nextCursor: 'older' })
  render(<DeliveryList {...f.props} />)
  fireEvent.click(screen.getByRole('button', { name: en.moreDeliveries }))
  expect(new URL(f.addresses.at(-1)!).searchParams.get('before')).toBe('older')
  fireEvent.click(screen.getByRole('button', { name: 'Needs verification (4)' }))
  const query = new URL(f.addresses.at(-1)!).searchParams
  expect(query.get('filter')).toBe('unknown')
  expect(query.has('before')).toBe(false)
})

function pickOption(combobox: HTMLElement, label: string) {
  fireEvent.mouseDown(combobox)
  const target = Array.from(document.querySelectorAll<HTMLElement>('[class*="-select-item-option"]'))
    .filter(item => item.getAttribute('title') === label || item.textContent === label)
    .at(-1)
  if (!target) throw new Error(`Select option "${label}" not found`)
  fireEvent.click(target)
}

it('requires evidence for an exact unknown attempt and offers no direct resend', () => {
  const row = record(), f = fixture({ items: [row], unknownCount: 1, nextCursor: null })
  render(<DeliveryList {...f.props} />)
  expect(screen.queryByRole('button', { name: en.retryDelivery })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.reviewDelivery }))
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.saveDeliveryEvidence }).disabled).toBe(true)
  fireEvent.change(screen.getByLabelText(en.deliveryEvidence), { target: { value: 'Checked the destination history; no matching message exists.' } })
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.saveDeliveryEvidence }).disabled).toBe(true)
  pickOption(screen.getByRole('combobox', { name: en.deliveryOutcome }), en.deliveryNotSent)
  fireEvent.click(screen.getByRole('button', { name: en.saveDeliveryEvidence }))
  expect(f.send).toHaveBeenCalledWith({ kind: 'reconcileDelivery', request: { id: row.id, expectedAttempt: 1,
    expectedUpdatedAt: row.updatedAt, outcome: 'not-sent', evidence: 'Checked the destination history; no matching message exists.', messageId: null } })
})

it('requires a reload before evidence can apply to a newer unknown attempt', () => {
  const page: DeliveryPage = { items: [record()], unknownCount: 1, nextCursor: null }, f = fixture(page)
  const view = render(<DeliveryList {...f.props} />)
  fireEvent.click(screen.getByRole('button', { name: en.reviewDelivery }))
  fireEvent.change(screen.getByLabelText(en.deliveryEvidence), { target: { value: 'Evidence for attempt one' } })
  page.items = [{ ...record(), attempt: 2, updatedAt: '2026-12-01T00:00:02.000Z' }]
  view.rerender(<DeliveryList {...f.props} />)
  expect(screen.getByText(en.deliveryChanged)).toBeTruthy()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.saveDeliveryEvidence }).disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: en.reloadDelivery }))
  expect(screen.getByLabelText<HTMLTextAreaElement>(en.deliveryEvidence).value).toBe('')
  fireEvent.change(screen.getByLabelText(en.deliveryEvidence), { target: { value: 'Evidence for attempt two' } })
  pickOption(screen.getByRole('combobox', { name: en.deliveryOutcome }), en.deliveryNotSent)
  fireEvent.click(screen.getByRole('button', { name: en.saveDeliveryEvidence }))
  const command = f.send.mock.calls.at(-1)?.[0]
  if (command?.kind !== 'reconcileDelivery') throw new Error('Expected a reviewed reconciliation')
  expect(command.request.expectedAttempt).toBe(2)
})

it('keeps the unchanged-request retry accessible inside the recovery modal', () => {
  const f = fixture({ items: [record()], unknownCount: 1, nextCursor: null })
  const view = render(<DeliveryList {...f.props} />)
  fireEvent.click(screen.getByRole('button', { name: en.reviewDelivery }))
  view.rerender(<DeliveryList {...f.props} disabled uncertain notice="unknown" />)
  fireEvent.click(screen.getByRole('button', { name: en.retry }))
  expect(f.retry).toHaveBeenCalledOnce()
})
