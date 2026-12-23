/** Desktop environment selection persists only validated device identities. */
import { expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { desktopInvitation, deviceDirectory } from '../src/device-directory.ts'

const origin = 'https://example.ts.net'
const invitation = origin + '/pair#' + 'a'.repeat(43)
it('keeps the invitation out of persisted desktop destinations', () => {
  expect(desktopInvitation(invitation)?.origin).toBe(origin)
  const device = { id: randomUUID(), name: 'Home', origin }
  const state = { devices: [device], selected: device.id }
  expect(deviceDirectory.parse(state)).toEqual(state)
  for (const change of [{ selected: randomUUID() }, { devices: [device, device] },
    { devices: [{ ...device, origin: invitation }] }, { devices: [{ ...device, token: invitation }] }])
    expect(deviceDirectory.safeParse({ ...state, ...change }).success).toBe(false)
})
it.each(['http://example.ts.net', 'https://name@example.ts.net', 'https://example.ts.net/extra',
  'https://example.ts.net?test=1', 'file:///tmp'])('rejects a malformed invitation from %s', (address) => {
  expect(desktopInvitation(invitation.replace(origin, address))).toBeNull()
})
