// @vitest-environment jsdom
/** Feature switches have independent delivery defaults. */
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PhoneSettings } from '../src/client/PhoneSettings.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
it('disables tasks independently and warns about duplicate calendar alerts', async () => {
  const request = vi.fn(async (action: string) => ({
    enabled: true,
    address: 'desktop.local',
    certificate: 'desktop.cer',
    fingerprint: 'abc',
    expires: '2030',
    calendar: 'link',
    calendarQr: 'qr',
    pairQr: '',
    code: '',
    pending: false,
    paired: true,
    disabled: action === 'off:task' ? ['task', 'todo'] : action === 'on:todo' ? [] : ['todo'],
    failed: false,
  }))
  render(<PhoneSettings request={request} t={makeTranslate(en)} />)
  const task = await screen.findByRole('switch', { name: en.task })
  const todo = screen.getByRole('switch', { name: en.todo })
  expect(task.getAttribute('aria-checked')).toBe('true')
  expect(todo.getAttribute('aria-checked')).toBe('false')
  fireEvent.click(task)
  await waitFor(() => { expect(task.getAttribute('aria-checked')).toBe('false') })
  expect(request).toHaveBeenCalledWith('off:task')
  fireEvent.click(todo)
  expect(await screen.findByText(en.duplicate)).toBeTruthy()
})

it('formats an eight-digit pairing code into two four-digit groups', async () => {
  const request = vi.fn(async () => ({
    enabled: true,
    address: 'https://desktop.local:8443',
    certificate: '/Users/test/Downloads/TrueNorth.cer',
    fingerprint: 'DE:AD:BE:EF',
    expires: '2030-05-01T00:00:00.000Z',
    calendar: '',
    calendarQr: '',
    pairQr: 'data:image/png;base64,AA==',
    code: '12345678',
    pending: true,
    paired: false,
    disabled: ['todo'],
    failed: false,
  }))
  render(<PhoneSettings request={request} t={makeTranslate(en)} />)
  expect(await screen.findByText('1234 5678')).toBeTruthy()
  expect(screen.getByText(en.pending)).toBeTruthy()
  expect(screen.getByRole('button', { name: en.confirm })).toBeTruthy()
})
