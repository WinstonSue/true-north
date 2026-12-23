/** Same-origin browser admission for the external HTTPS listener only. */
import { createHash } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import type { DeviceAuth } from './device-auth.ts'
import type { DeviceSessions } from './device-sessions.ts'

const attributes = '; Path=/; Secure; HttpOnly; SameSite=Strict'
const secret = /^[A-Za-z0-9_-]{43}$/

function reply(status: number, cookie?: string): Response {
  const headers = new Headers({ 'Cache-Control': 'no-store' })
  if (cookie) headers.set('Set-Cookie', cookie)
  return new Response(null, { status, headers })
}

/** Maps one configured external authority to its own device cookie and trust checks. */
export class DeviceHttp {
  private readonly host: string
  private readonly cookie: string

  constructor(
    private readonly origin: string,
    private readonly auth: DeviceAuth,
    private readonly sessions: DeviceSessions,
  ) {
    const url = new URL(origin)
    if (url.protocol !== 'https:' || url.origin !== origin) throw new Error('Expected an HTTPS origin')
    this.host = url.host
    this.cookie = '__Host-tn-' + createHash('sha256').update(origin).digest('base64url')
  }

  /** Check the configured Host on all traffic and require an exact Origin on writes and upgrades.
   * @param headers - HTTP request headers from the dedicated listener.
   * @param requireOrigin - true for state changes and WebSocket upgrades.
   * @returns whether the request may proceed to credential validation.
   */
  trusted(headers: IncomingHttpHeaders, requireOrigin: boolean): boolean {
    return headers.host?.toLowerCase() === this.host
      && headers['sec-fetch-site'] !== 'cross-site'
      && (headers.origin === this.origin || (!requireOrigin && headers.origin === undefined))
  }

  /** Resolve a request under its browser grant, without accepting Desktop tokens.
   * @param headers - HTTP or upgrade headers.
   * @param requireOrigin - true for state changes and upgrades.
   * @returns the active device Peer or an HTTP denial status.
   */
  async admit(headers: IncomingHttpHeaders, requireOrigin: boolean): Promise<PeerScope | 401 | 403> {
    if (!this.trusted(headers, requireOrigin)) return 403
    const prefix = this.cookie + '='
    const matches = headers.cookie?.split(';').map(part => part.trim()).filter(part => part.startsWith(prefix))
    if (matches?.length !== 1) return 401
    const bearer = matches[0]?.slice(prefix.length)
    if (!bearer || !secret.test(bearer)) return 401
    return await this.sessions.admit(this.origin, bearer) ?? 401
  }

  /** Exchange a bounded text/plain POST body for an origin-bound cookie.
   * @param headers - request headers for POST /auth/exchange.
   * @param token - raw invitation secret from the browser fragment.
   * @returns an empty response that never echoes the bearer or invitation.
   */
  async exchange(headers: IncomingHttpHeaders, token: string): Promise<Response> {
    if (!this.trusted(headers, true)) return reply(403)
    if (headers['content-type']?.split(';')[0]?.trim() !== 'text/plain' || !secret.test(token)) return reply(400)
    const name = headers['user-agent']?.trim().slice(0, 128) || this.host
    const result = await this.auth.exchange(this.origin, token, name)
    if (!result) return reply(401)
    const ttl = Math.floor((result.device.expiresAt - Date.now()) / 1000)
    return reply(204, this.cookie + '=' + result.bearer + attributes + '; Max-Age=' + String(ttl))
  }

  /** Remove the calling browser grant and expire its cookie.
   * @param headers - request headers for POST /auth/logout.
   * @returns denial or a cookie deletion response.
   */
  async logout(headers: IncomingHttpHeaders): Promise<Response> {
    const peer = await this.admit(headers, true)
    if (typeof peer === 'number') return reply(peer)
    if (peer.principal.kind !== 'remote-device') return reply(403)
    await this.sessions.revoke(peer.principal.deviceId)
    return reply(204, this.cookie + '=' + attributes + '; Max-Age=0')
  }
}
