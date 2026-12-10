/** Public HTTP notification APIs; network loss after sending is an unknown outcome, never an automatic retry. */
import type { CredentialProvider } from '@deepseek-ai/dsh-credentials'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { createHash } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import type { DeliveryChannel, DeliveryInput, DeliveryOutcome, DeliveryProvider } from './types.ts'

/** Maximum Retry-After backoff honored from a remote HTTP 429 response (24 hours). */
export const MAX_RETRY_AFTER_MS = 24 * 60 * 60 * 1000

function stripIpv6Brackets(host: string): string {
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
}

function isLoopbackHost(host: string): boolean {
  const clean = stripIpv6Brackets(host).toLowerCase()
  return clean === 'localhost' || clean.endsWith('.localhost') || clean === '::1' || clean.startsWith('127.')
}

function isPrivateOrLinkLocalIp(raw: string): boolean {
  const ip = stripIpv6Brackets(raw).toLowerCase().split('%')[0] ?? ''
  const v4Mapped = ip.startsWith('::ffff:') ? ip.slice(7) : null
  const candidate = v4Mapped && isIP(v4Mapped) === 4 ? v4Mapped : ip
  const family = isIP(candidate)
  if (family === 4) {
    const parts = candidate.split('.').map(Number)
    const [a = 0, b = 0] = parts
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    )
  }
  if (family === 6) {
    if (candidate === '::' || candidate === '::1') return true
    const first = Number.parseInt(candidate.split(':')[0] || '0', 16)
    // fc00::/7 (unique local), fe80::/10 (link-local)
    if ((first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80) return true
  }
  return false
}

/**
 * Validate a notification endpoint URL against protocol, credential, and SSRF rules.
 * @param value - Candidate endpoint URL string.
 * @param allowLoopbackHttp - Whether explicit loopback HTTP is allowed for local testing/integration.
 * @returns parsed URL guaranteed to pass static protocol and host checks.
 */
export function validateNotificationEndpoint(value: string, allowLoopbackHttp: boolean): URL {
  const url = new URL(value)
  const cleanHost = stripIpv6Brackets(url.hostname).toLowerCase()
  const loopback = isLoopbackHost(url.hostname)
  if (
    url.username ||
    url.password ||
    (url.protocol !== 'https:' && !(allowLoopbackHttp && url.protocol === 'http:' && loopback))
  )
    throw new Error('Notification endpoint must use HTTPS or explicitly enabled loopback HTTP.')
  if (cleanHost === 'metadata.google.internal' || cleanHost.endsWith('.internal'))
    throw new Error('Notification endpoint cannot target internal metadata hosts.')
  if (loopback && !allowLoopbackHttp)
    throw new Error('Notification endpoint cannot target loopback hosts unless explicitly allowed.')
  if (!loopback && isPrivateOrLinkLocalIp(cleanHost))
    throw new Error('Notification endpoint cannot target private or link-local IP addresses.')
  return url
}

async function assertResolvedEndpointSafe(url: URL, allowLoopbackHttp: boolean): Promise<boolean> {
  const cleanHost = stripIpv6Brackets(url.hostname).toLowerCase()
  if (isLoopbackHost(url.hostname)) return allowLoopbackHttp
  if (isIP(cleanHost)) return !isPrivateOrLinkLocalIp(cleanHost)
  try {
    const records = await lookup(cleanHost, { all: true })
    return records.every(record => !isPrivateOrLinkLocalIp(record.address))
  } catch (_error) {
    // Let fetch report DNS lookup failure through the standard unknown-outcome path.
    return true
  }
}

/** HTTP request limits shared by built-in channel providers. */
export interface HttpDeliveryOptions {
  /** Secret resolver owned by the Host. */ credentials: CredentialProvider
  /** Maximum retained response bytes, including invalid provider responses. */ maxResponseBytes: number
  /** Explicitly allow loopback HTTP for a configured local integration. */ allowLoopbackHttp: boolean
}

/**
 * Bind a private credential reference to the exact authorized Webhook destination.
 * @param channelId - User-configured notification channel.
 * @param url - Complete private Webhook URL.
 * @returns the service-owned reference whose suffix verifies the destination at send time.
 */
export function webhookCredentialRef(channelId: string, url: string): string {
  return `TRUE_NORTH_DELIVERY_${createHash('sha256')
    .update(JSON.stringify([channelId, url]))
    .digest('hex')
    .toUpperCase()}`
}

function summary(input: DeliveryInput): string {
  return [input.title, input.body, input.url, input.replyUrl].filter(Boolean).join('\n')
}
function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}
function endpoint(value: string, options: HttpDeliveryOptions): URL {
  return validateNotificationEndpoint(value, options.allowLoopbackHttp)
}
async function readBody(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return ''
  const reader = response.body.getReader(),
    chunks: Uint8Array[] = []
  let bytes = 0
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      bytes += part.value.byteLength
      if (bytes > maxBytes) throw new Error('Notification response exceeds the configured byte limit.')
      chunks.push(part.value)
    }
    return Buffer.concat(chunks).toString('utf8')
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

/**
 * Create the public HTTP provider for a configured channel. Credentials are resolved immediately before each request.
 * @param options - Credential owner and complete-response limit.
 * @returns provider supporting message updates only where the configured public API supports them.
 */
export function httpDeliveryProvider(options: HttpDeliveryOptions): DeliveryProvider {
  const deliver = async (
    input: DeliveryInput,
    channel: DeliveryChannel,
    signal: AbortSignal,
    messageId?: string,
  ): Promise<DeliveryOutcome> => {
    let url: URL, authorization: string | undefined, payload: object
    const content = summary(input)
    try {
      const secret = await options.credentials.resolve(credentialRef(channel.credentialRef))
      if (!secret) return { status: 'failed', reason: 'credential-unavailable' }
      if (channel.provider === 'feishu') {
        url = endpoint(channel.endpoint || 'https://open.feishu.cn', options)
        url.pathname = messageId
          ? `/open-apis/im/v1/messages/${encodeURIComponent(messageId)}`
          : '/open-apis/im/v1/messages'
        if (!messageId) url.searchParams.set('receive_id_type', 'chat_id')
        authorization = `Bearer ${secret.value}`
        payload = messageId
          ? { msg_type: 'text', content: JSON.stringify({ text: content }) }
          : { receive_id: channel.destination, msg_type: 'text', content: JSON.stringify({ text: content }) }
      } else {
        if (channel.credentialRef !== webhookCredentialRef(channel.id, secret.value))
          return { status: 'failed', reason: 'notification-destination-changed' }
        url = endpoint(secret.value, options)
        switch (channel.provider) {
          case 'discord':
            if (messageId) url.pathname = `${url.pathname.replace(/\/$/, '')}/messages/${encodeURIComponent(messageId)}`
            else url.searchParams.set('wait', 'true')
            payload = { content, allowed_mentions: { parse: [] } }
            break
          case 'slack':
            payload = { text: content }
            break
          case 'dingtalk':
          case 'wecom':
            payload = { msgtype: 'text', text: { content } }
            break
          case 'desktop':
            return { status: 'failed', reason: 'desktop-provider-unavailable' }
        }
      }
    } catch (_error) {
      return { status: 'failed', reason: 'invalid-channel-credentials' }
    }
    let response: Response
    try {
      signal.throwIfAborted()
      if (!(await assertResolvedEndpointSafe(url, options.allowLoopbackHttp)))
        return { status: 'failed', reason: 'blocked-private-endpoint' }
      response = await fetch(url, {
        method: messageId ? (channel.provider === 'feishu' ? 'PUT' : 'PATCH') : 'POST',
        headers: { 'Content-Type': 'application/json', ...(authorization ? { Authorization: authorization } : {}) },
        body: JSON.stringify(payload),
        redirect: 'error',
        signal,
      })
    } catch (_error) {
      return { status: 'unknown', reason: 'notification-request-unconfirmed' }
    }
    try {
      const body = await readBody(response, options.maxResponseBytes)
      if (response.status === 429) {
        const delay = Number(response.headers.get('retry-after'))
        const retryAfterMs = Number.isFinite(delay) && delay > 0 ? Math.min(delay * 1000, MAX_RETRY_AFTER_MS) : undefined
        return {
          status: 'retry',
          reason: 'provider-rate-limited',
          ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
        }
      }
      if (!response.ok)
        return response.status >= 500
          ? { status: 'unknown', reason: 'provider-server-outcome-unconfirmed' }
          : { status: 'failed', reason: `provider-http-${String(response.status)}` }
      if (channel.provider === 'slack')
        return body.trim() === 'ok' ? { status: 'sent' } : { status: 'unknown', reason: 'invalid-slack-receipt' }
      const data = object(JSON.parse(body))
      if (channel.provider === 'discord')
        return typeof data?.id === 'string' && data.id && (!messageId || data.id === messageId)
          ? { status: 'sent', messageId: data.id }
          : { status: 'unknown', reason: 'invalid-discord-receipt' }
      if (channel.provider === 'feishu') {
        if (data?.code !== 0)
          return typeof data?.code === 'number'
            ? { status: 'failed', reason: `feishu-code-${String(data.code)}` }
            : { status: 'unknown', reason: 'invalid-feishu-receipt' }
        const remoteId = object(data.data)?.message_id
        return typeof remoteId === 'string' && remoteId && (!messageId || remoteId === messageId)
          ? { status: 'sent', messageId: remoteId }
          : { status: 'unknown', reason: 'invalid-feishu-message-id' }
      }
      return data?.errcode === 0
        ? { status: 'sent' }
        : typeof data?.errcode === 'number'
          ? { status: 'failed', reason: `provider-code-${String(data.errcode)}` }
          : { status: 'unknown', reason: 'invalid-provider-receipt' }
    } catch (_error) {
      return { status: 'unknown', reason: 'notification-receipt-unconfirmed' }
    }
  }
  return {
    send: (input, channel, signal) => deliver(input, channel, signal),
    update: (messageId, input, channel, signal) =>
      channel.provider === 'discord' || channel.provider === 'feishu'
        ? deliver(input, channel, signal, messageId)
        : deliver(input, channel, signal),
  }
}
