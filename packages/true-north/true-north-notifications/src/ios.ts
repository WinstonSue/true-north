/** Local-only HTTPS origin for the read-only calendar and the installed push viewer. */
import { randomBytes, randomInt, randomUUID, X509Certificate, createHash } from 'node:crypto'
import { createServer, type Server } from 'node:https'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { hostname, networkInterfaces, homedir } from 'node:os'
import { join } from 'node:path'
import { writeFile, mkdir } from 'node:fs/promises'
import { z } from 'zod'
import QR from 'qrcode'
import push from 'web-push'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type { Context } from '@deepseek-ai/cordis'
import type { PhoneStatus } from './types.ts'
import { issueLocalCertificate } from './ios-tls.ts'
import { viewer, viewerScript, worker } from './ios-web.ts'

const subscription = z.object({
  endpoint: z
    .string()
    .max(2048)
    .url()
    .refine((raw) => {
      if (!URL.canParse(raw)) return false
      const u = new URL(raw)
      return u.protocol === 'https:' && u.hostname === 'web.push.apple.com' && !u.port && !u.username && !u.password
    }),
  keys: z.object({ auth: z.string().regex(/^[\w-]{22}$/), p256dh: z.string().regex(/^[\w-]{87}$/) }),
})
const stateSchema = z.object({
  enabled: z.boolean(),
  address: z.string().ipv4(),
  host: z.string().regex(/^[a-zA-Z0-9.-]+$/),
  calendar: z.string(),
  disabled: z.array(z.string()),
  device: subscription.nullable(),
  tls: z.object({ cert: z.string(), key: z.string(), root: z.string(), signer: z.string() }),
  vapid: z.object({ publicKey: z.string(), privateKey: z.string() }),
})
type State = z.infer<typeof stateSchema>
const token = () => randomBytes(32).toString('base64url')
const local = /^(127\.0\.0\.1$|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/
const qr = (text: string) => QR.toDataURL(text, { width: 240, margin: 4 })

/** One paired iPhone per desktop profile. */
export class Phone {
  private server: Server | undefined
  private state: State | undefined
  private pending: State['device'] = null
  private code = ''
  private expire = 0
  private failures = 0
  private readonly ref
  private tail = Promise.resolve()
  /** An unconfirmed operation needs attention in desktop settings. */
  failed = false
  /** Disposed when the organizer unloads. */
  calendar?: () => Promise<string>
  constructor(
    private credentials: () => Context['credentials'],
    path: string,
    private port: number,
    private downloads = join(homedir(), 'Downloads'),
    private bindAddress?: string,
  ) {
    this.ref = credentialRef('TN_PHONE_' + createHash('sha256').update(path).digest('hex'))
  }
  private get origin() {
    return 'https://' + this.state?.host.toLowerCase() + ':' + this.port
  }
  private async save(state: State) {
    await this.credentials().set(this.ref, JSON.stringify(state))
    this.state = state
  }
  private async load() {
    if (this.state) return
    const entry = await this.credentials().resolve(this.ref)
    if (entry) this.state = stateSchema.parse(JSON.parse(entry.value))
  }
  /** Serialize certificate, pairing and preference changes.
   * @param action - Desktop settings operation.
   * @returns Current public configuration.
   */
  command(action: string): Promise<PhoneStatus> {
    const work = this.tail.then(() => this.change(action))
    this.tail = work.then(
      () => {},
      () => {
        this.failed = true
      },
    )
    return work
  }
  private async change(action: string): Promise<PhoneStatus> {
    await this.load()
    if (action === 'enable' && !this.server) {
      const address =
        this.bindAddress ??
        Object.values(networkInterfaces())
          .flat()
          .find(i => i?.family === 'IPv4' && !i.internal && local.test(i.address))?.address
      if (!address || !local.test(address)) throw new Error('No LAN interface')
      const host = !this.bindAddress && hostname().endsWith('.local') ? hostname() : address
      const old = this.state
      const tls = old?.host === host ? old.tls : await issueLocalCertificate(host, old?.tls)
      await this.save({
        enabled: true,
        host,
        address,
        tls,
        vapid: old?.vapid ?? push.generateVAPIDKeys(),
        disabled: old?.disabled ?? ['todo'],
        calendar: old?.calendar ?? '',
        device: old?.host === host ? old.device : null,
      })
    }
    let state = this.state
    if (action === 'stop' && state) {
      await this.save({ ...state, enabled: false, device: null, calendar: '' })
      await this.stop()
    }
    state = this.state
    if (state?.enabled) {
      if (this.server && action === 'status' && !this.bindAddress) {
        const connected = Object.values(networkInterfaces())
          .flat()
          .some(i => i?.address === state?.address)
        if (!connected) await this.stop()
      }
      if (!this.server) {
        if (!this.bindAddress && state.host.endsWith('.local')) {
          const next = Object.values(networkInterfaces())
            .flat()
            .find(i => i?.family === 'IPv4' && !i.internal && local.test(i.address))?.address
          if (next && next !== state.address) {
            state = { ...state, address: next }
            await this.save(state)
          }
        }
        if (Date.parse(new X509Certificate(state.tls.cert).validTo) < Date.now() + 86400000 * 14) {
          state = { ...state, tls: await issueLocalCertificate(state.host, state.tls) }
          await this.save(state)
        }
        await this.listen(state)
      }
      if (action === 'pair') {
        this.pending = null
        this.code = String(randomInt(10000000, 100000000))
        this.failures = 0
        this.expire = Date.now() + 300000
      }
      if (Date.now() >= this.expire) {
        this.pending = null
        this.code = ''
      }
      if (action === 'confirm') {
        if (!this.pending) throw new Error('Pairing expired')
        await this.save({ ...state, device: this.pending })
        this.pending = null
      }
      if (action === 'unlink') {
        await this.save({ ...state, device: null })
        this.code = ''
        this.pending = null
      }
      if (action === 'calendar' || action === 'revoke')
        await this.save({ ...state, calendar: action === 'calendar' ? token() : '' })
      if (/^(on|off):(todo|task|habit|expense|automation|workflow|other)$/.test(action)) {
        const mode = action.slice(0, action.indexOf(':'))
        const key = action.slice(mode.length + 1)
        const disabled = new Set(state.disabled)
        if (mode === 'off') disabled.add(key)
        else disabled.delete(key)
        await this.save({ ...state, disabled: [...disabled] })
      }
      if (action === 'test') {
        if (!state.device) throw new Error('Pair a device first')
        await this.send('test', randomUUID(), 'True North', '✓', this.deviceId)
      }
    }
    state = this.state
    const ca = state?.enabled ? new X509Certificate(state.tls.root) : null
    const certificate = ca ? join(this.downloads, 'TrueNorth-' + ca.serialNumber + '.cer') : ''
    if (ca && (action === 'enable' || action === 'export')) {
      await mkdir(this.downloads, { recursive: true })
      await writeFile(certificate, ca.raw, { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error
      })
    }
    const calendar = state?.calendar ? this.origin + '/calendar/' + state.calendar + '.ics' : ''
    return {
      enabled: !!state?.enabled,
      address: ca ? this.origin : '',
      certificate,
      fingerprint: ca?.fingerprint256 ?? '',
      expires: ca?.validTo ?? '',
      calendar,
      calendarQr: calendar ? await qr(calendar) : '',
      pairQr: this.code ? await qr(this.origin) : '',
      code: this.code,
      pending: !!this.pending,
      paired: !!state?.device,
      disabled: state?.disabled ?? ['todo'],
      failed: this.failed,
    }
  }
  private async listen(state: State) {
    if (!local.test(state.address)) throw new Error('Private interface required')
    const server = createServer(
      { cert: state.tls.cert, key: state.tls.key, minVersion: 'TLSv1.2', requestTimeout: 15000 },
      (req, res) => {
        void this.route(req, res).catch(() => {
          res.writeHead(400)
          res.end()
        })
      },
    )
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(this.port, state.address, () => {
        server.off('error', reject)
        resolve()
      })
    })
    server.on('error', () => {
      this.failed = true
    })
    const bound = server.address()
    if (bound && typeof bound !== 'string') this.port = bound.port
    this.server = server
    this.failed = false
  }
  private async route(req: IncomingMessage, res: ServerResponse) {
    const state = this.state
    const reply = (type: string, content: string) => {
      res.setHeader('Content-Type', type + '; charset=utf-8')
      res.end(content)
    }
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    )
    if (
      !state?.enabled ||
      !local.test(req.socket.remoteAddress ?? '') ||
      'https://' + req.headers.host?.toLowerCase() !== this.origin
    ) {
      res.writeHead(403)
      res.end()
      return
    }
    if (req.method === 'GET') {
      if (state.calendar && req.url === '/calendar/' + state.calendar + '.ics') {
        if (!this.calendar) {
          res.writeHead(503)
          res.end()
          return
        }
        const calendar = await this.calendar()
        if (state.calendar !== this.state?.calendar) {
          res.writeHead(404)
          res.end()
          return
        }
        return reply('text/calendar', calendar)
      }
      switch (req.url) {
        case '/':
          return reply('text/html', viewer)
        case '/app.js':
          return reply('text/javascript', viewerScript)
        case '/sw.js':
          return reply('text/javascript', worker)
        case '/key':
          return reply('text/plain', state.vapid.publicKey)
        case '/manifest.webmanifest':
          return reply(
            'application/manifest+json',
            JSON.stringify({ name: 'True North', start_url: '/', display: 'standalone' }),
          )
      }
    }
    if (
      req.method === 'POST' &&
      req.url === '/pair' &&
      req.headers.origin?.toLowerCase() === this.origin &&
      req.headers['content-type'] === 'application/json'
    ) {
      let body = ''
      req.setEncoding('utf8')
      for await (const chunk of req) {
        body += chunk
        if (body.length > 4096) throw new Error('Too large')
      }
      const data = z.object({ code: z.string(), sub: subscription }).parse(JSON.parse(body))
      if (
        this.state === state &&
        this.code &&
        this.expire > Date.now() &&
        this.failures++ < 5 &&
        data.code === this.code
      ) {
        this.pending = data.sub
        this.code = ''
        return reply('text/plain', 'OK')
      }
    }
    res.writeHead(404)
    res.end()
  }
  /** Current destination identity, never the endpoint itself. */
  get deviceId() {
    const endpoint = this.state?.device?.endpoint
    return endpoint ? createHash('sha256').update(endpoint).digest('hex') : ''
  }
  /** Determine eligibility before enqueue and again before dispatch.
   * @param category - Source-owned function.
   * @returns Paired destination when enabled.
   */
  destination(category: string): string {
    return this.state?.enabled && !this.state.disabled.includes(category) ? this.deviceId : ''
  }
  /** Deliver a single committed inbox entry.
   * @param source - Global function key.
   * @param id - Inbox identity.
   * @param title - Notification title.
   * @param body - Notification summary.
   * @param device - Destination at admission.
   */
  async send(source: string, id: string, title: string, body: string, device: string): Promise<void> {
    const state = this.state
    if (!device || !state?.device || device !== this.destination(source)) return
    const message = { id, source, title, body, time: new Date().toISOString() }
    let payload = JSON.stringify(message)
    while (Buffer.byteLength(payload) > 3900) {
      if (message.body.length > 1)
        message.body =
          Array.from(message.body)
            .slice(0, Math.max(0, Math.floor(Array.from(message.body).length * 0.8) - 1))
            .join('') + '…'
      else if (message.title.length > 1)
        message.title =
          Array.from(message.title)
            .slice(0, Math.max(0, Math.floor(Array.from(message.title).length * 0.8) - 1))
            .join('') + '…'
      else throw new Error('Notification metadata exceeds Web Push capacity')
      payload = JSON.stringify(message)
    }
    try {
      await push.sendNotification(state.device, payload, {
        TTL: 3600,
        timeout: 10000,
        vapidDetails: { subject: 'https://github.com/WinstonSue/true-north', ...state.vapid },
      })
      this.failed = false
    } catch (error) {
      this.failed = true
      if (error instanceof push.WebPushError && [404, 410].includes(error.statusCode)) {
        const expire = this.tail.then(async () => {
          if (this.state && this.deviceId === device) await this.save({ ...this.state, device: null })
        })
        this.tail = expire.catch(() => {
          this.failed = true
        })
      }
      throw error
    }
  }
  private async stop() {
    this.code = ''
    this.pending = null
    const server = this.server
    this.server = undefined
    if (server)
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      })
  }
  /** Release the listener without revoking the saved installation. */
  async close(): Promise<void> {
    await this.tail
    await this.stop()
    this.state = undefined
  }
}
