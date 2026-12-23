/** Persistent device enrollment across isolated browser sessions. */
import { DeviceHttp } from '../src/device-http.ts'
import { Context } from '@deepseek-ai/cordis'
import { DeviceSessions } from '../src/device-sessions.ts'
import { afterEach, expect, it, vi } from 'vitest'
import { DeviceAuth } from '../src/device-auth.ts'
import { RecordCredentials } from './browser-credentials.ts'

const origin = 'https://desktop.local:8443'
const issue = (auth: DeviceAuth) => new URL(auth.invite(origin).url).hash.slice(1)
afterEach(() => { vi.useRealTimers() })

it('consumes an invitation once and isolates device revocation across restarts', async () => {
  const store = new RecordCredentials()
  const auth = new DeviceAuth(store, 300000, 86400000)
  const token = issue(auth)
  expect(await auth.exchange('https://other.local', token, 'other')).toBeUndefined()
  const [first, replay] = await Promise.all(['first', 'second'].map(name => auth.exchange(origin, token, name)))
  expect(replay).toBeUndefined()
  const second = await auth.exchange(origin, issue(auth), 'second')
  if (!first || !second) throw new Error('Enrollment failed')
  const saved = JSON.stringify(store.record)
  for (const secret of [token, first.bearer, second.bearer]) expect(saved).not.toContain(secret)
  const restart = new DeviceAuth(store, 300000, 86400000)
  expect(await restart.exchange(origin, issue(auth), 'third')).toBeUndefined()
  expect(await restart.devices()).toEqual([first.device, second.device])
  expect(await restart.authenticate('https://other.local', first.bearer)).toBeUndefined()
  expect(await restart.authenticate(origin, first.bearer)).toEqual(first.device)
  await restart.revoke(first.device.id)
  expect(await restart.authenticate(origin, first.bearer)).toBeUndefined()
  expect(await restart.authenticate(origin, second.bearer)).toEqual(second.device)
  const outstanding = issue(restart)
  await restart.revoke('all')
  expect(await restart.devices()).toEqual([])
  expect(await restart.exchange(origin, outstanding, 'third')).toBeUndefined()
})

it('expires and cancels links independently of established grants', async () => {
  vi.useFakeTimers()
  const auth = new DeviceAuth(new RecordCredentials(), 1000, 5000)
  const canceled = auth.invite(origin)
  auth.cancel(canceled.id)
  expect(await auth.exchange(origin, new URL(canceled.url).hash.slice(1), 'test')).toBeUndefined()
  const link = issue(auth)
  const device = await auth.exchange(origin, issue(auth), 'test')
  if (!device) throw new Error('Enrollment failed')
  vi.advanceTimersByTime(1000)
  expect(await auth.exchange(origin, link, 'expired')).toBeUndefined()
  const pending = issue(auth)
  auth.reset()
  expect(await auth.exchange(origin, pending, 'test')).toBeUndefined()
  expect(await auth.authenticate(origin, device.bearer)).toEqual(device.device)
  vi.advanceTimersByTime(4000)
  expect(await auth.authenticate(origin, device.bearer)).toBeUndefined()
})

it('fails closed on invalid storage and unconfirmed writes', async () => {
  const store = new RecordCredentials()
  const auth = new DeviceAuth(store, 1000, 5000)
  expect(() => auth.invite('http://desktop.local')).toThrow()
  expect(() => new DeviceAuth(store, -1, 5000)).toThrow()
  store.discardWrites = true
  const token = issue(auth)
  await expect(auth.exchange(origin, token, 'test')).rejects.toThrow('not confirmed')
  expect(await auth.exchange(origin, token, 'test')).toBeUndefined()
  store.record = { kind: 'grant', payload: { version: 2 } }
  await expect(auth.devices()).rejects.toThrow('Invalid remote device grants')
})

it('closes existing scopes on revocation and expiry without elevating other browsers', async () => {
  vi.useFakeTimers()
  const ctx = new Context()
  const auth = new DeviceAuth(new RecordCredentials(), 1000, 5000)
  const sessions = new DeviceSessions(ctx, auth)
  const a = await auth.exchange(origin, issue(auth), 'a')
  const b = await auth.exchange(origin, issue(auth), 'b')
  if (!a || !b) throw new Error('Enrollment failed')
  const peer = await sessions.admit(origin, a.bearer)
  const other = await sessions.admit(origin, b.bearer)
  if (!peer || !other) throw new Error('Device admission failed')
  expect(peer.principal).toEqual({ kind: 'remote-device', deviceId: a.device.id })
  expect(await sessions.admit(origin, a.bearer)).toBe(peer)
  const pending = sessions.admit(origin, a.bearer)
  const revocation = sessions.revoke(a.device.id)
  expect(await sessions.admit(origin, b.bearer)).toBe(other)
  await revocation
  expect(await pending).toBeUndefined()
  expect(peer.signal.aborted).toBe(true)
  expect(other.signal.aborted).toBe(false)
  await vi.advanceTimersByTimeAsync(5000)
  expect(other.signal.aborted).toBe(true)
  await sessions.stop()
  expect(await sessions.admit(origin, b.bearer)).toBeUndefined()
})

it('binds the browser cookie to a trusted authority and releases its live peer at logout', async () => {
  const auth = new DeviceAuth(new RecordCredentials(), 300000, 86400000)
  const sessions = new DeviceSessions(new Context(), auth)
  const http = new DeviceHttp(origin, auth, sessions)
  const headers = { host: new URL(origin).host, origin, 'content-type': 'text/plain;charset=UTF-8' }
  const token = issue(auth)
  expect((await http.exchange({ ...headers, origin: 'https://other.local' }, token)).status).toBe(403)
  const exchanged = await http.exchange(headers, token)
  expect(exchanged.status).toBe(204)
  expect(exchanged.headers.get('cache-control')).toBe('no-store')
  const set = exchanged.headers.get('set-cookie')
  expect(set).toContain('; Path=/; Secure; HttpOnly; SameSite=Strict')
  const cookie = set?.split(';')[0]
  if (!cookie) throw new Error('Missing device cookie')
  const request = { ...headers, cookie }
  expect(await http.admit({ ...request, host: 'other.local' }, false)).toBe(403)
  expect(await http.admit({ host: headers.host, cookie }, true)).toBe(403)
  expect(await http.admit({ ...request, cookie: cookie + '; ' + cookie }, true)).toBe(401)
  const peer = await http.admit(request, true)
  if (typeof peer === 'number') throw new Error('Missing device Peer')
  expect(await http.admit({ host: headers.host, cookie }, false)).toBe(peer)
  expect((await http.logout(request)).headers.get('set-cookie')).toContain('Max-Age=0')
  expect(peer.signal.aborted).toBe(true)
  expect(await http.admit(request, false)).toBe(401)
  await sessions.stop()
})
