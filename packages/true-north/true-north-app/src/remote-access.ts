/** Local-only configuration for device listeners owned by the Desktop profile. */
import type {} from '@deepseek-ai/dsh-client-connection'
import { X509Certificate } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { networkInterfaces, homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { DeviceAuth, DeviceSessions, type RemoteDeviceId } from '@deepseek-ai/dsh-client-connection/devices'
import { credentialKey } from '@deepseek-ai/dsh-credentials'
import { listenForDevices, type DeviceListenerConfig } from '@deepseek-ai/dsh-desktop-app/remote-listener'
import { issueLocalCertificate } from '@deepseek-ai/dsh-true-north-notifications/ios-tls'
import QR from 'qrcode'
import { z } from 'zod'
import { registerDeviceCapture } from './device-capture.ts'
import { registerDeviceVideo } from './device-video.ts'

/** Pairing payload presented as a scannable QR code for the mobile companion app. */
export interface MobilePairingPayload {
  /** Custom-scheme URI carrying origin, one-use token, and optional local CA SHA-256 fingerprint. */
  readonly uri: string
  /** PNG data URL encoding {@link uri}. */
  readonly qrDataUrl: string
  /** Lowercase 64-char hex SHA-256 digest of the local root CA, present only for self-signed LAN listeners. */
  readonly caFingerprint256?: string
}

/**
 * Format a certificate chain so LAN TLS handshakes include the local root CA beside the leaf.
 * @param leafPem - Leaf server certificate in PEM format.
 * @param rootPem - Optional installation root CA certificate in PEM format.
 * @returns Combined PEM chain with leaf first.
 */
export function buildTlsCertificateChain(leafPem: string, rootPem?: string): string {
  const leaf = leafPem.trim()
  if (!rootPem) return `${leaf}\n`
  return `${leaf}\n${rootPem.trim()}\n`
}

/**
 * Build the mobile app pairing URI and QR code image for an issued invitation.
 * @param invitationUrl - Canonical HTTPS `/pair#<token>` link issued by {@link DeviceAuth}.
 * @param includeFingerprint - True for self-signed local LAN listeners.
 * @param issuerRootPem - Optional local root CA PEM used to derive the pinned SHA-256 fingerprint.
 * @returns Mobile pairing URI, QR data URL, and optional lowercase hex CA fingerprint.
 */
export async function buildMobilePairing(
  invitationUrl: string,
  includeFingerprint: boolean,
  issuerRootPem?: string,
): Promise<MobilePairingPayload> {
  const parsed = new URL(invitationUrl)
  const token = parsed.hash.slice(1)
  if (!token) throw new Error('Invitation URL is missing a pairing token')
  const params = new URLSearchParams({ origin: parsed.origin, token })
  let caFingerprint256: string | undefined
  if (includeFingerprint && issuerRootPem) {
    caFingerprint256 = new X509Certificate(issuerRootPem).fingerprint256.replaceAll(':', '').toLowerCase()
    params.set('fp', caFingerprint256)
  }
  const uri = `truenorth-pair://v1?${params.toString()}`
  const qrDataUrl = await QR.toDataURL(uri, { width: 240, margin: 4 })
  return { uri, qrDataUrl, ...(caFingerprint256 === undefined ? {} : { caFingerprint256 }) }
}

/** Stable Loader name for the local management service. */
export const name = 'true-north-remote-access'
/** Authenticated owner routes and durable local credential storage. */
export const inject = ['connection', 'credentials', 'webServer']

const port = z.int().min(1).max(65535)
const configSchema = z.strictObject({
  port, invitationMs: z.int().positive(), sessionMs: z.int().positive(),
  maxRequestBodyBytes: z.int().positive(), refreshMs: z.int().positive(),
})
const address = z.ipv4()
const domain = z.hostname().toLowerCase()
const endpoint = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('local'), address, port }),
  z.strictObject({ kind: z.literal('custom'), address, port, domain, certFile: z.string().min(1), keyFile: z.string().min(1) }),
  z.strictObject({ kind: z.literal('tailscale-serve'), domain: domain.refine(host => host.endsWith('.ts.net')), port }),
])
const record = z.strictObject({
  version: z.literal(1), endpoints: z.array(endpoint),
  issuer: z.strictObject({ root: z.string(), signer: z.string() }).optional(),
  certificates: z.record(address, z.strictObject({ cert: z.string(), key: z.string() })),
})
const id = z.uuid().transform(value => value as RemoteDeviceId)
const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('status') }),
  z.strictObject({ action: z.literal('enable'), endpoint }),
  z.strictObject({ action: z.literal('disable'), origin: z.string() }),
  z.strictObject({ action: z.literal('stop') }),
  z.strictObject({ action: z.literal('export') }),
  z.strictObject({ action: z.literal('invite'), origin: z.string() }),
  z.strictObject({ action: z.literal('cancel'), id: z.string() }),
  z.strictObject({ action: z.literal('rename'), id, name: z.string().trim().min(1).max(128) }),
  z.strictObject({ action: z.literal('revoke'), id: z.union([id, z.literal('all')]) }),
])
const storage = credentialKey('true-north', 'remote-access')
type Endpoint = z.infer<typeof endpoint>
type State = z.infer<typeof record>
type Config = z.infer<typeof configSchema>

function interfaces() {
  return Object.entries(networkInterfaces()).flatMap(([name, rows]) => (rows ?? []).flatMap((row) => {
    if (row.internal || row.family !== 'IPv4') return []
    const [first, second = -1] = row.address.split('.').map(Number)
    const tailscale = first === 100 && second >= 64 && second <= 127
    if (!tailscale && first !== 10 && !(first === 192 && second === 168) &&
        !(first === 172 && second >= 16 && second <= 31)) return []
    return [{ name, address: row.address, tailscale }]
  }))
}

function originFor(item: Endpoint): string {
  if (item.kind === 'tailscale-serve') return 'https://' + item.domain
  return new URL('https://' + (item.kind === 'local' ? item.address : item.domain) + ':' + String(item.port)).origin
}

function rendererDir(): string {
  const parent = createRequire(import.meta.url).resolve('@deepseek-ai/dsh-desktop-app/package.json')
  return dirname(createRequire(parent).resolve('@deepseek-ai/dsh-desktop-renderer/dist/browser.html'))
}

class Listeners {
  private readonly auth: DeviceAuth
  private sessions: DeviceSessions
  private readonly active = new Map<string, { close: () => Promise<void>; expiresAt: number; mobile: boolean }>()
  private readonly issues = new Map<string, string>()
  private queue = Promise.resolve()
  private disposed = false
  private state: State = { version: 1, endpoints: [], certificates: {} }
  private loaded = false

  constructor(private readonly ctx: Context, private readonly config: Config) {
    this.auth = new DeviceAuth(ctx.credentials, config.invitationMs, config.sessionMs)
    this.sessions = new DeviceSessions(ctx, this.auth)
  }

  private async save(state: State): Promise<void> {
    const written = await this.ctx.credentials.modifyRecord(storage, () => Promise.resolve({ kind: 'grant', payload: state }))
    if (written?.kind !== 'grant') throw new Error('Remote configuration write unconfirmed')
    this.state = record.parse(written.payload)
  }

  private async transport(item: Endpoint): Promise<DeviceListenerConfig['transport']> {
    if (item.kind === 'tailscale-serve') return { kind: item.kind }
    if (item.kind === 'custom') {
      const cert = await readFile(item.certFile, 'utf8')
      const leaf = new X509Certificate(cert)
      if (!leaf.checkHost(item.domain) || Date.parse(leaf.validTo) <= Date.now() || Date.parse(leaf.validFrom) > Date.now())
        throw new Error('Certificate does not cover the configured domain or time')
      return { kind: 'tls', cert, key: await readFile(item.keyFile, 'utf8') }
    }
    let pair = this.state.certificates[item.address]
    if (!pair || !this.state.issuer || Date.parse(new X509Certificate(pair.cert).validTo) <= Date.now()) {
      const { root, signer, cert, key } = await issueLocalCertificate(item.address, this.state.issuer)
      pair = { cert, key }
      await this.save({ ...this.state, issuer: { root, signer }, certificates: { ...this.state.certificates, [item.address]: pair } })
    }
    return { kind: 'tls', cert: buildTlsCertificateChain(pair.cert, this.state.issuer?.root), key: pair.key }
  }

  private async refresh(): Promise<void> {
    if (!this.loaded) {
      const value = await this.ctx.credentials.readRecord(storage)
      if (value) this.state = record.parse(value.kind === 'grant' ? value.payload : null)
      this.loaded = true
    }
    const available = interfaces()
    for (const item of this.state.endpoints) {
      const origin = originFor(item)
      if (item.kind !== 'tailscale-serve' && !available.some(row => row.address === item.address)) {
        await this.close(origin)
        this.issues.set(origin, 'interface')
        continue
      }
      const running = this.active.get(origin)
      if (running && running.expiresAt > Date.now()) continue
      if (running) await this.close(origin)
      try {
        const transport = await this.transport(item)
        if (this.disposed) return
        const dist = rendererDir()
        const mobileDist = process.env.TN_MOBILE_DIST || join(dist, 'm')
        const mobile = !!process.env.TN_MOBILE_DIST || existsSync(join(mobileDist, 'index.html'))
        const close = await listenForDevices(this.ctx, {
          transport, origin, dist, ...(mobile ? { mobileDist } : {}), port: item.port,
          host: item.kind === 'tailscale-serve' ? '127.0.0.1' : item.address,
          maxRequestBodyBytes: this.config.maxRequestBodyBytes,
        }, this.auth, this.sessions)
        const expiresAt = transport.kind === 'tls' ? Date.parse(new X509Certificate(transport.cert).validTo) : Infinity
        this.active.set(origin, { close, expiresAt, mobile })
        this.issues.delete(origin)
      } catch (error) {
        const code = error instanceof Error && 'code' in error ? error.code : undefined
        this.issues.set(origin, code === 'EADDRINUSE' ? 'port' : 'listener')
      }
    }
  }

  private async close(origin: string): Promise<void> {
    const close = this.active.get(origin)?.close
    this.issues.delete(origin)
    this.active.delete(origin)
    if (close) {
      this.auth.reset()
      await close()
    }
  }

  private async closeAll(): Promise<void> {
    await Promise.all([...this.active.keys()].map(origin => this.close(origin)))
    this.issues.clear()
    await this.sessions.stop()
  }

  async dispose(): Promise<void> {
    this.disposed = true
    await this.queue
    await this.closeAll()
  }

  run<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(() => {
      if (this.disposed) throw new Error('Remote access stopped')
      return operation()
    })
    this.queue = result.then(() => {}, () => {})
    return result
  }

  async reconcile(): Promise<void> {
    await this.run(() => this.refresh())
  }

  async request(input: z.infer<typeof command>) {
    return this.run(async () => {
      if (!this.loaded) await this.refresh()
      let invitation: (ReturnType<DeviceAuth['invite']> & { readonly mobilePairing?: MobilePairingPayload; readonly mobileWeb?: MobilePairingPayload }) | undefined
      let exported: string | undefined
      switch (input.action) {
        case 'enable': {
          const item = input.endpoint
          if (item.kind !== 'tailscale-serve' && !interfaces().some(row => row.address === item.address))
            throw new Error('Select an available private interface')
          const origin = originFor(item)
          const endpoints = this.state.endpoints.filter(row => originFor(row) !== origin)
          await this.close(origin)
          await this.save({ ...this.state, endpoints: [...endpoints, item] })
          break
        }
        case 'disable':
          await this.close(input.origin)
          await this.save({ ...this.state, endpoints: this.state.endpoints.filter(row => originFor(row) !== input.origin) })
          break
        case 'stop':
          await this.closeAll()
          this.sessions = new DeviceSessions(this.ctx, this.auth)
          await this.save({ ...this.state, endpoints: [] })
          break
        case 'export': {
          if (!this.state.issuer) throw new Error('No local authority')
          const ca = new X509Certificate(this.state.issuer.root)
          const downloads = join(homedir(), 'Downloads')
          await mkdir(downloads, { recursive: true })
          const file = join(downloads, 'TrueNorth-Remote-' + ca.serialNumber + '.cer')
          exported = file
          await writeFile(file, ca.raw, { flag: 'wx' }).catch(async (error: unknown) => {
            if (!(error instanceof Error && 'code' in error) || error.code !== 'EEXIST' || !(await readFile(file)).equals(ca.raw)) throw error
          })
          break
        }
        case 'invite': {
          if (!this.active.has(input.origin)) throw new Error('No active listener')
          this.auth.reset()
          const issued = this.auth.invite(input.origin)
          const matched = this.state.endpoints.find(item => originFor(item) === input.origin)
          const mobilePairing = matched
            ? await buildMobilePairing(issued.url, matched.kind === 'local', this.state.issuer?.root)
            : undefined
          const uri = issued.url.replace('/pair#', '/pair?next=/m/#')
          invitation = {
            ...issued,
            ...(mobilePairing ? { mobilePairing } : {}),
            ...(this.active.get(input.origin)?.mobile ? { mobileWeb: { uri, qrDataUrl: await QR.toDataURL(uri) } } : {}),
          }
          break
        }
        case 'cancel': this.auth.cancel(input.id); break
        case 'rename': await this.auth.rename(input.id, input.name); break
        case 'revoke': await this.sessions.revoke(input.id); break
        case 'status': break
      }
      await this.refresh()
      return {
        port: this.config.port, interfaces: interfaces(), invitation, exported,
        fingerprint: this.state.issuer && new X509Certificate(this.state.issuer.root).fingerprint256,
        endpoints: this.state.endpoints.map(item => ({
          ...item, origin: originFor(item), issue: this.issues.get(originFor(item)), active: this.active.has(originFor(item)),
        })),
        devices: (await this.auth.devices()).map(row => ({ ...row, ...this.sessions.status(row.id) })),
      }
    })
  }
}

/**
 * Bind device management exclusively to the local owner transport.
 * @param ctx - Desktop profile owning the local API and device listeners.
 * @param config - validated deployment defaults from the profile.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved = configSchema.parse(config)
  const listeners = new Listeners(ctx, resolved)
  registerDeviceVideo(ctx)
  registerDeviceCapture(ctx)
  ctx.effect(() => () => listeners.dispose(), 'true-north: close remote devices')
  ctx.connection.fetch.register({
    path: '/api/remote-access', methods: ['POST'], requestBody: 'buffered',
    async fetch(request) {
      try {
        const parsed = command.safeParse(await request.json())
        if (!parsed.success) return new Response(null, { status: 400 })
        return Response.json(await listeners.request(parsed.data), { headers: { 'cache-control': 'no-store' } })
      } catch (error) {
        console.error('Remote access configuration failed', error instanceof Error ? error.name : 'unknown')
        return new Response(null, { status: 503 })
      }
    },
  })
  ctx.effect(() => {
    const refresh = (): void => {
      void listeners.reconcile().catch((error: unknown) => { console.error('Remote access unavailable', error instanceof Error ? error.name : 'unknown') })
    }
    refresh()
    const timer = setInterval(refresh, resolved.refreshMs)
    timer.unref()
    return () => { clearInterval(timer) }
  }, 'true-north: monitor configured network interfaces')
}
