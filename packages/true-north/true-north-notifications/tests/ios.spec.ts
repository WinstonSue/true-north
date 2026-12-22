/** Installation-local certificate continuity and offline viewer assets. */
import { X509Certificate } from 'node:crypto'
import { Script } from 'node:vm'
import { expect, it } from 'vitest'
import { issueLocalCertificate } from '../src/ios-tls.ts'
import { viewerScript, worker } from '../src/ios-web.ts'

it('renews a matching HTTPS certificate without distributing the signing key', async () => {
  const first = await issueLocalCertificate('desktop.local')
  const root = new X509Certificate(first.root),
    leaf = new X509Certificate(first.cert)
  expect(root.ca).toBe(true)
  expect(leaf.ca).toBe(false)
  expect(leaf.checkHost('desktop.local')).toBeTruthy()
  expect(leaf.checkHost('unrelated.local')).toBeUndefined()
  const renewed = await issueLocalCertificate('192.168.1.8', first)
  expect(renewed.root).toBe(first.root)
  expect(renewed.key).not.toBe(first.key)
  const replacement = new X509Certificate(renewed.cert)
  expect(replacement.verify(root.publicKey)).toBe(true)
  expect(replacement.checkIP('192.168.1.8')).toBeTruthy()
  expect(renewed.root).not.toContain('PRIVATE')
})
it('parses the installed scripts without interpolating a message into the shell', () => {
  expect(() => new Script(viewerScript)).not.toThrow()
  expect(() => new Script(worker)).not.toThrow()
  expect(viewerScript).not.toContain('innerHTML')
})

it('serves only the private feed and requires a fresh pairing code plus desktop confirmation', async (test) => {
  const { Context } = await import('@deepseek-ai/cordis')
  const { mkdtemp, readFile, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { request } = await import('node:https')
  const { Phone } = await import('../src/ios.ts')
  const ctx = new Context()
  let saved = ''
  ctx.reflect.provide('credentials', {
    resolve: async () => (saved ? { value: saved } : undefined),
    set: async (_ref: string, value: string) => {
      saved = value
    },
  })
  const dir = await mkdtemp(join(tmpdir(), 'phone-test-'))
  const phone = new Phone(() => ctx.credentials, dir, 0, dir, '127.0.0.1')
  test.onTestFinished(async () => {
    await phone.close()
    await ctx.fiber.dispose()
    await rm(dir, { recursive: true, force: true })
  })
  phone.calendar = async () => 'BEGIN:VCALENDAR'
  const setup = await phone.command('enable')
  const ca = new X509Certificate(await readFile(setup.certificate))
  expect(ca.fingerprint256).toBe(setup.fingerprint)
  const call = (url: string, body?: object) =>
    new Promise<number | undefined>((resolve, reject) => {
      const req = request(
        url,
        {
          ca: ca.toString(),
          method: body ? 'POST' : 'GET',
          headers: { origin: setup.address, 'Content-Type': 'application/json' },
        },
        (res) => {
          res.resume()
          resolve(res.statusCode)
        },
      )
      req.on('error', reject)
      req.end(body ? JSON.stringify(body) : undefined)
    })
  const { calendar } = await phone.command('calendar')
  expect(await call(calendar)).toBe(200)
  await phone.command('revoke')
  expect(await call(calendar)).toBe(404)
  const { code } = await phone.command('pair')
  const sub = { endpoint: 'https://web.push.apple.com/fake', keys: { auth: 'a'.repeat(22), p256dh: 'b'.repeat(87) } }
  const url = setup.address + '/pair'
  expect(await call(url, { code, sub: { ...sub, endpoint: 'https://example.org/' } })).toBe(400)
  expect(await call(url, { code, sub })).toBe(200)
  expect(await call(url, { code, sub })).toBe(404)
  expect(phone.destination('task')).toBe('')
  await phone.command('confirm')
  expect(phone.destination('task')).toBeTruthy()
  expect(phone.destination('todo')).toBe('')
  await phone.command('off:task')
  expect(phone.destination('task')).toBe('')
  await phone.command('unlink')
  expect(phone.deviceId).toBe('')
  await phone.close()
  const host = 'My-Mac.local'
  const tls = await issueLocalCertificate(host)
  saved = JSON.stringify({ ...JSON.parse(saved), host, tls })
  const restored = new Phone(() => ctx.credentials, dir, 0, dir, '127.0.0.1')
  test.onTestFinished(() => restored.close())
  const status = await restored.command('status')
  expect(new URL(status.address).hostname).toBe('my-mac.local')
  expect(status.address).toBe(status.address.toLowerCase())
  const port = new URL(status.address).port
  for (const name of ['my-mac.local', host, 'other.local']) {
    const response = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(
        {
          hostname: '127.0.0.1',
          port,
          servername: 'my-mac.local',
          ca: tls.root,
          headers: { host: name + ':' + port },
        },
        (res) => {
          res.resume()
          resolve(res.statusCode)
        },
      )
      req.on('error', reject)
      req.end()
    })
    expect(response).toBe(name === 'other.local' ? 403 : 200)
  }
  await restored.command('stop')
})
