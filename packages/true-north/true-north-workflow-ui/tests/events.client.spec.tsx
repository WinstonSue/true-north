// @vitest-environment jsdom
/** Event filters retain local calendar meaning, and source navigation uses the recorded URI unchanged. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { EventTimeline } from '../src/client/EventTimeline.tsx'
import { en } from '../src/client/locales.ts'
import type {} from '../src/client/index.ts'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 10, 14, 12))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})
type Props = Parameters<typeof EventTimeline>[0]
function event(id: string, type: string, day: number, hour = 12, source = true): W.WorkflowDomainEvent {
  return {
    id: brandString<W.WorkflowEventId>(id),
    type: brandString<W.WorkflowContributionId>(type),
    payload: { title: `Payload ${id}`, amount: 25 },
    occurredAt: new Date(2026, 10, day, hour).toISOString(),
    source: source ? { uri: `tn://library/documents/${encodeURIComponent(id)}`, revision: '7' } : null,
    owners: [],
    causationId: null,
    correlationId: null,
  }
}
function fixture(
  events = [
    event('today', 'library.saved', 14),
    event('ledger', 'expense.created', 14),
    event('old', 'library.saved', 13),
  ],
) {
  const openResource = vi.fn<Props['openResource']>().mockResolvedValue({ status: 'opened' })
  const props: Props = {
    events,
    catalog: {
      events: {
        'library.saved': { nameKey: 'saved', payloadSchema: {} },
        'expense.created': { nameKey: 'booked', payloadSchema: {} },
      },
      commands: {},
      workspaces: {},
      resources: {},
      templates: {},
    },
    t: makeTranslate(en),
    label: (key, fallback) => (key === 'saved' ? 'Saved document' : key === 'booked' ? 'Booked expense' : fallback),
    language: 'en',
    openResource,
  }
  return { props, openResource }
}
function headings(): string[] {
  return screen.queryAllByRole('heading', { level: 2 }).map(value => value.textContent ?? '')
}

function pickOption(combobox: HTMLElement, label: string) {
  fireEvent.mouseDown(combobox)
  const target = Array.from(document.querySelectorAll<HTMLElement>('[class*="-select-item-option"]'))
    .filter(item => item.getAttribute('title') === label || item.textContent === label)
    .at(-1)
  if (!target) throw new Error(`Select option "${label}" not found`)
  fireEvent.click(target)
}

function pickDate(input: HTMLElement, value: string) {
  fireEvent.mouseDown(input)
  fireEvent.change(input, { target: { value } })
  fireEvent.keyDown(input, { key: 'Enter' })
}

it('defaults to today locally and includes both midnight edges while excluding the following day', () => {
  const { props } = fixture([
    event('first', 'library.saved', 14, 0),
    event('last', 'expense.created', 14, 23),
    event('next', 'library.saved', 15, 0),
    event('before', 'library.saved', 13, 23),
  ])
  props.events[1]!.occurredAt = new Date(2026, 10, 14, 23, 59, 59, 999).toISOString()
  render(<EventTimeline {...props} />)
  expect(screen.getByLabelText<HTMLInputElement>(en.eventDay).value).toBe('2026-11-14')
  expect(headings()).toEqual(['Booked expense', 'Saved document'])
  fireEvent.click(screen.getByRole('button', { name: en.allEventDates }))
  expect(headings()).toHaveLength(4)
  pickDate(screen.getByLabelText(en.eventDay), '2026-11-13')
  expect(headings()).toEqual(['Saved document'])
})

it('combines domain with trimmed case-insensitive event-type, payload and display-name searches', () => {
  const { props } = fixture()
  render(<EventTimeline {...props} />)
  fireEvent.change(screen.getByLabelText(en.searchEvents), { target: { value: '  BOOKED  ' } })
  expect(headings()).toEqual(['Booked expense'])
  fireEvent.change(screen.getByLabelText(en.searchEvents), { target: { value: 'payload TODAY' } })
  expect(headings()).toEqual(['Saved document'])
  fireEvent.change(screen.getByLabelText(en.searchEvents), { target: { value: 'library.saved' } })
  pickOption(screen.getByRole('combobox', { name: en.eventDomain }), en.eventDomainExpense)
  expect(screen.getByText(en.noMatchingEvents)).toBeTruthy()
  fireEvent.change(screen.getByLabelText(en.searchEvents), { target: { value: '' } })
  expect(headings()).toEqual(['Booked expense'])
  pickOption(screen.getByRole('combobox', { name: en.eventDomain }), en.allEventDomains)
  expect(headings()).toHaveLength(2)
})

it('reads updated snapshot records without discarding filter intent or unavailable-domain events', () => {
  const { props } = fixture([event('first', 'custom.ready', 14)])
  const view = render(<EventTimeline {...props} />)
  pickOption(screen.getByRole('combobox', { name: en.eventDomain }), 'custom')
  fireEvent.change(screen.getByLabelText(en.searchEvents), { target: { value: 'later' } })
  expect(screen.getByText(en.noMatchingEvents)).toBeTruthy()
  view.rerender(<EventTimeline {...props} events={[...props.events, event('later', 'custom.ready', 14)]} />)
  expect(headings()).toEqual(['custom.ready'])
  expect(screen.getByLabelText<HTMLInputElement>(en.searchEvents).value).toBe('later')
})

it('opens the recorded source URI unchanged and disables repeated navigation while it is pending', async () => {
  const { props, openResource } = fixture([event('title with space', 'library.saved', 14)])
  let settle: (value: Awaited<ReturnType<Props['openResource']>>) => void = () => {
    throw new Error('Source navigation did not start')
  }
  openResource.mockImplementation(
    () =>
      new Promise((resolve) => {
        settle = resolve
      }),
  )
  render(<EventTimeline {...props} />)
  fireEvent.click(screen.getByRole('button', { name: /^Open source:/ }))
  expect(openResource).toHaveBeenCalledExactlyOnceWith('tn://library/documents/title%20with%20space')
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /^Opening source:/ }).disabled).toBe(true)
  await act(async () => {
    settle({ status: 'opened' })
  })
  expect(screen.queryByRole('alert')).toBeNull()
})

it.each(['notFound', 'unavailable', 'invalid'] as const)(
  'reports %s navigation without losing the event or its filters',
  async (status) => {
    const { props, openResource } = fixture([event('today', 'library.saved', 14)])
    openResource.mockResolvedValue({ status })
    render(<EventTimeline {...props} />)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Open source:/ }))
    })
    expect(screen.getByRole('alert').textContent).toBe(
      status === 'notFound' ? en.eventSourceMissing : en.eventSourceUnavailable,
    )
    expect(headings()).toEqual(['Saved document'])
    openResource.mockResolvedValue({ status: 'opened' })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Open source:/ }))
    })
    expect(screen.queryByRole('alert')).toBeNull()
  },
)

it('reports a failed read, accepts an exact retry and leaves superseded navigation silent', async () => {
  const { props, openResource } = fixture([event('today', 'library.saved', 14)])
  openResource.mockRejectedValueOnce(new Error('provider stopped')).mockResolvedValue({ status: 'superseded' })
  render(<EventTimeline {...props} />)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /^Open source:/ }))
  })
  expect(screen.getByRole('alert').textContent).toBe(en.eventSourceFailed)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /^Open source:/ }))
  })
  expect(screen.queryByRole('alert')).toBeNull()
  expect(openResource).toHaveBeenCalledTimes(2)
})

it('retains source-less events without inventing navigation targets', () => {
  const { props, openResource } = fixture([event('today', 'library.saved', 14, 12, false)])
  render(<EventTimeline {...props} />)
  expect(headings()).toEqual(['Saved document'])
  expect(screen.queryByRole('button', { name: /^Open source:/ })).toBeNull()
  expect(openResource).not.toHaveBeenCalled()
})
