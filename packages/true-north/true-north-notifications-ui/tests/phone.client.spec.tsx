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
  await waitFor(() => expect(task.getAttribute('aria-checked')).toBe('false'))
  expect(request).toHaveBeenCalledWith('off:task')
  fireEvent.click(todo)
  expect(await screen.findByText(en.duplicate)).toBeTruthy()
})
