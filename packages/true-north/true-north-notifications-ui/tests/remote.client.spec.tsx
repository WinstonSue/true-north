// @vitest-environment jsdom
/** Remote access settings render host configuration, invitations, devices, and remote-browser sign-out. */
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { RemoteSettings } from '../src/client/RemoteSettings.tsx'
import { en } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('renders configured endpoints, Tailscale interface labels, and device revocation confirmation on the host', async () => {
  const deviceId = '11111111-1111-4111-8111-111111111111'
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof init?.body === 'string' ? init.body : '{}'
    const body = JSON.parse(raw) as { action?: string }
    const devices = body.action === 'revoke'
      ? []
      : [{
        id: deviceId,
        online: true,
        origin: 'https://100.64.0.2:8743',
        name: 'Work Chrome',
        expiresAt: Date.now() + 86_400_000,
        lastSeen: Date.now() - 60_000,
      }]
    return new Response(JSON.stringify({
      port: 8743,
      interfaces: [{ name: 'utun4', address: '100.64.0.2', tailscale: true }],
      fingerprint: 'AA:BB:CC',
      endpoints: [{
        origin: 'https://100.64.0.2:8743',
        port: 8743,
        active: true,
        kind: 'local',
      }],
      devices,
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  })
  vi.stubGlobal('fetch', fetchMock)

  render(<RemoteSettings device={false} t={makeTranslate(en)} />)

  expect((await screen.findAllByText('https://100.64.0.2:8743')).length).toBe(2)
  expect(screen.getByText('100.64.0.2 · utun4 (Tailscale)')).toBeTruthy()
  expect(screen.getByText('AA:BB:CC')).toBeTruthy()
  expect(screen.getByDisplayValue('Work Chrome')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: en.forgetAll }))
  fireEvent.click(screen.getByRole('button', { name: en.confirmAll }))

  await waitFor(() => { expect(screen.getByText(en.none)).toBeTruthy() })
})

it('renders only connection summary and sign-out action on an enrolled remote browser', () => {
  render(<RemoteSettings device={true} t={makeTranslate(en)} />)
  expect(screen.getByText(en.connected)).toBeTruthy()
  expect(screen.getByRole('button', { name: en.logout })).toBeTruthy()
  expect(screen.queryByRole('button', { name: en.add })).toBeNull()
})
