/** Isolated remote device listener bound to the same Host as the browser fixture. */
import { chromium, type Browser, type Page } from 'playwright'
import type { WebScaffold } from './scaffold.ts'
import { createHash, X509Certificate } from 'node:crypto'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { onTestFinished } from 'vitest'
import { issueLocalCertificate } from '@deepseek-ai/dsh-true-north-notifications/ios-tls'
import { REPO_ROOT, requireBuilt } from './support.ts'

/**
 * Start the built carrier on a private loopback port with a disposable issuer.
 * @param ctx - running isolated Host.
 * @param mobileDist - Optional built phone web client.
 * @returns grants, admission manager and HTTPS origin.
 */
export async function startDeviceListener(ctx: Context, mobileDist?: string) {
  const { listenForDevices } = requireBuilt('@deepseek-ai/dsh-desktop-app/remote-listener') as typeof import('@deepseek-ai/dsh-desktop-app/remote-listener')
  const load = createRequire(join(REPO_ROOT, 'packages/bundle/desktop-app/package.json'))
  const { DeviceAuth, DeviceSessions } = load('@deepseek-ai/dsh-client-connection/devices') as typeof import('@deepseek-ai/dsh-client-connection/devices')
  const auth = new DeviceAuth(ctx.credentials, 300000, 86400000)
  const sessions = new DeviceSessions(ctx, auth)
  onTestFinished(() => sessions.stop())
  const host = '127.0.0.1'
  const { cert, key, root } = await issueLocalCertificate(host)
  // Mobile clients pin the installation issuer sent with the desktop leaf.
  const chain = mobileDist ? `${cert.trim()}\n${root.trim()}\n` : cert
  const spki = createHash('sha256').update(new X509Certificate(cert).publicKey.export({ format: 'der', type: 'spki' })).digest('base64')
  const address = await loopbackPort()
  const origin = 'https://' + host + ':' + String(address.port)
  const start = () => listenForDevices(ctx, {
    ...(mobileDist ? { mobileDist } : {}),
    host, port: address.port, origin, dist: join(REPO_ROOT, 'apps/desktop-renderer/dist'),
    transport: { kind: 'tls', cert: chain, key }, maxRequestBodyBytes: 1048576,
  }, auth, sessions)
  let stop: (() => Promise<void>) | undefined = await start()
  async function disconnect() {
    await stop?.()
    stop = undefined
  }
  onTestFinished(disconnect)
  return { auth, sessions, origin, spki, disconnect, resume: async () => { stop = await start() } }
}

const remote = process.env.DSH_TEST_REMOTE === '1'
const listeners = new WeakMap<WebScaffold, Awaited<ReturnType<typeof startDeviceListener>>>()

/**
 * Launch a disposable test browser for the selected carrier.
 * @returns Browser accepting the temporary test issuer only in remote runs.
 */
export function businessBrowser(): Promise<Browser> {
  return chromium.launch(remote ? { args: ['--ignore-certificate-errors'] } : {})
}

/**
 * Open each profile with its own enrollment on the same listener.
 * @param scaffold - Isolated Host with temporary credentials.
 * @returns The owner fixture URL or a single-use browser invitation.
 */
export async function businessUrl(scaffold: WebScaffold): Promise<string> {
  if (!remote) return scaffold.authenticatedUrl
  const listener = listeners.get(scaffold) ?? await startDeviceListener(scaffold.ctx)
  listeners.set(scaffold, listener)
  return listener.auth.invite(listener.origin).url
}

/**
 * Choose an unused IPv4 port for one private test listener.
 * @returns Address assigned by the kernel.
 */
export async function loopbackPort() {
  const host = '127.0.0.1'
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, host, resolve))
  const address = probe.address()
  await new Promise<void>(resolve => probe.close(() => { resolve() }))
  if (!address || typeof address === 'string') throw new Error('No TCP port')
  return address
}

interface ManagementResult {
  endpoints: { active: boolean }[]
  devices: { id: string; name: string }[]
  interfaces: { address: string; tailscale: boolean }[]
  fingerprint?: string
  exported?: string
  invitation?: { id: string; url: string }
}

/**
 * Send a management command from the local owner document.
 * @param page - Authenticated owner window.
 * @param command - Settings action and arguments.
 * @returns Management response for fixture assertions.
 */
export function manageDevices(page: Page, command: object): Promise<ManagementResult> {
  return page.evaluate(async (body) => {
    const response = await fetch('/api/remote-access', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    if (!response.ok) throw new Error('Remote settings failed ' + String(response.status))
    return await response.json() as ManagementResult
  }, command)
}
