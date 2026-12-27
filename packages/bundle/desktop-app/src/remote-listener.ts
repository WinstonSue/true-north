/** Dedicated device listener. Only the authenticated RPC and plugin resources share Desktop services. */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer as httpServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as httpsServer } from 'node:https'
import { isIP, type Socket } from 'node:net'
import { extname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { DeviceHttp, serveAuthenticatedApi, type DeviceAuth, type DeviceSessions } from '@deepseek-ai/dsh-client-connection/devices'
import { isLoopbackHost, isWildcardHost } from '@deepseek-ai/dsh-host-webserver'

/** One concrete interface, with TLS terminated locally or by a loopback Tailscale Serve proxy. */
export interface DeviceListenerConfig {
  host: string
  port: number
  origin: string
  dist: string
  mobileDist?: string
  transport: { kind: 'tls'; cert: string; key: string } | { kind: 'tailscale-serve' }
  maxRequestBodyBytes: number
}

const mime = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript'], ['.css', 'text/css'], ['.woff2', 'font/woff2'], ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'], ['.webmanifest', 'application/manifest+json'], ['.wasm', 'application/wasm'],
])
const publicFiles = new Set(['/offline.html', '/device-worker.js', '/manifest.webmanifest', '/favicon.svg', '/favicon-dark.svg', '/app-192.png', '/app-512.png'])

function end(res: ServerResponse, status: number): void {
  res.writeHead(status)
  res.end()
}

async function send(res: ServerResponse, response: Response): Promise<void> {
  res.writeHead(response.status, Object.fromEntries(response.headers))
  res.end(Buffer.from(await response.arrayBuffer()))
}

/** Start one listener after validating its renderer assets and network binding.
 * @param ctx - running Desktop Host.
 * @param config - explicit bind address, external HTTPS origin and renderer directory.
 * @param auth - Host invitation and grant authority.
 * @param sessions - shared Peer scope manager.
 * @returns an asynchronous disposer closing both HTTP and upgraded connections.
 */
export async function listenForDevices(
  ctx: Context, config: DeviceListenerConfig, auth: DeviceAuth, sessions: DeviceSessions,
): Promise<() => Promise<void>> {
  const { host, port, origin, dist, transport } = config
  if (!isIP(host) || isWildcardHost(host)) throw new Error('Expected a concrete device listener address')
  if (transport.kind === 'tailscale-serve' && !isLoopbackHost(host))
    throw new Error('The Tailscale Serve upstream must be loopback')
  const device = new DeviceHttp(origin, auth, sessions)
  const [browser, pairing] = await Promise.all(['browser.html', 'pair.html'].map(file => readFile(join(dist, file), 'utf8')))
  if (!browser || !pairing) throw new Error('Missing remote browser documents')
  const revision = createHash('sha256').update(browser).update(pairing)
    .update(await readFile(join(dist, 'offline.html'))).update(await readFile(join(dist, 'device-worker.js')))
    .digest('hex')
  const mobile = config.mobileDist
  const index = mobile ? await readFile(join(mobile, 'index.html'), 'utf8') : undefined
  const mobileRevision = mobile && index ? createHash('sha256').update(index)
    .update(await readFile(join(mobile, 'offline.html'))).update(await readFile(join(mobile, 'mobile-sw.js')))
    .digest('hex') : undefined
  const api = ctx.connection.createSharedFetchHandler('/api')
  let closing = false
  const request = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'none'; object-src 'none'")
    const read = req.method === 'GET' || req.method === 'HEAD'
    const pairingNavigation = read && (req.url === '/pair' || req.url === '/pair?next=/m/') && req.headers['sec-fetch-mode'] === 'navigate'
      && req.headers['sec-fetch-dest'] === 'document' && req.headers.host === new URL(origin).host
    if (!pairingNavigation && !device.trusted(req.headers, !read)) { end(res, 403); return }
    if (!read && req.method !== 'POST') { end(res, 405); return }
    const url = new URL(req.url ?? '/', origin)
    if (url.origin !== origin) { end(res, 403); return }
    const path = url.pathname
    if (path === '/auth/exchange' && !read) {
      if (req.headers['content-length'] !== '43') { end(res, 400); return }
      let token = ''
      req.setEncoding('utf8')
      for await (const chunk of req) token += String(chunk)
      if (closing) { end(res, 503); return }
      return send(res, await device.exchange(req.headers, token))
    }
    if (path === '/auth/logout' && !read) return send(res, await device.logout(req.headers))
    if (read && mobile && path === '/m') {
      res.writeHead(302, { Location: '/m/' })
      res.end()
      return
    }
    const mobilePath = mobile && path.startsWith('/m/') ? path.slice(2) : undefined
    const file = mobilePath ?? path
    const isPublic = mobilePath
      ? (publicFiles.has(file) && file !== '/device-worker.js') || file === '/mobile-sw.js' || file === '/apple-touch-icon.png'
      : publicFiles.has(file)
    if (read && (isPublic || /^\/assets\/(?:[\w.-]+\/)*[\w.-]+$/.test(file))) {
      const type = mime.get(extname(file))
      if ((extname(file) === '.html' && file !== '/offline.html') || !type || file.split('/').some(part => part.startsWith('.'))) { end(res, 404); return }
      const bytes = await readFile(join(mobilePath && mobile ? mobile : dist, file)).catch((error: unknown) => {
        if (!(error instanceof Error && 'code' in error) || error.code !== 'ENOENT') throw error
        return undefined
      })
      if (!bytes) { end(res, 404); return }
      if (file.startsWith('/assets/')) res.setHeader('X-TN-Public', 'asset')
      res.writeHead(200, { 'Content-Type': type })
      if (mobilePath === '/mobile-sw.js' && mobileRevision) res.end(bytes.toString('utf8').replace('__BUILD_ID__', mobileRevision))
      else res.end(path === '/device-worker.js' ? bytes.toString('utf8').replace('__BUILD_ID__', revision) : bytes)
      return
    }
    if (read && path === '/pair') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(pairing)
      return
    }
    const peer = await device.admit(req.headers, !read)
    if (typeof peer === 'number') {
      if (read && (path === '/' || mobilePath === '/') && peer === 401) {
        res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(mobilePath ? pairing.replaceAll('="./', '="/') : pairing)
        return
      }
      end(res, peer)
      return
    }
    if (closing || peer.signal.aborted) { end(res, 401); return }
    const abort = (): void => { res.destroy() }
    peer.signal.addEventListener('abort', abort, { once: true })
    res.once('close', () => { peer.signal.removeEventListener('abort', abort) })
    if (read && mobilePath === '/' && index && mobileRevision) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(index.replace('<head>', '<head><meta name="tn-mobile-web" content="' + mobileRevision + '">'))
      return
    }
    if (read && path === '/') {
      const html = ctx.webServer.renderIndex(browser.replace('<head>', '<head><meta name="tn-device" content="' + revision + '">'), peer)
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(html)
      return
    }
    if (read && path === '/auth/session') {
      res.setHeader('X-TN-Revision', revision)
      if (mobileRevision) res.setHeader('X-TN-Mobile-Revision', mobileRevision)
      end(res, 204)
      return
    }
    if (read && path.startsWith('/plugins/')) {
      return send(res, await ctx.webServer.readResource(new Request(url, { method: req.method ?? 'GET' }), peer))
    }
    if (path.startsWith('/api/')) {
      return ctx.waterfall('connection/request', req, res, () =>
        serveAuthenticatedApi(req, res, api, peer, config.maxRequestBodyBytes))
    }
    end(res, 404)
  }
  const server = transport.kind === 'tls'
    ? httpsServer({ cert: transport.cert, key: transport.key, minVersion: 'TLSv1.2' })
    : httpServer()
  const sockets = new Set<Socket>()
  server.on('connection', (socket: Socket) => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  })
  server.on('request', (req: IncomingMessage, res: ServerResponse) => {
    void request(req, res).catch((error: unknown) => {
      if (res.destroyed) return
      console.error('Device request failed', error)
      if (res.headersSent) res.destroy()
      else end(res, 500)
    })
  })
  server.on('upgrade', (req, socket, head) => {
    void device.admit(req.headers, true).then((peer) => {
      if (closing || typeof peer === 'number' || !ctx.webServer.upgradePeer(req, socket, head, peer)) socket.destroy()
      else socket.once('close', sessions.track(peer))
    }).catch((error: unknown) => {
      socket.destroy()
      console.error('Device upgrade failed', error)
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => {
      server.off('error', reject)
      resolve()
    })
  })
  return async () => {
    closing = true
    const done = new Promise<void>((resolve, reject) => {
      server.close((error) => { if (error) reject(error); else resolve() })
    })
    for (const socket of sockets) socket.destroy()
    await done
  }
}
