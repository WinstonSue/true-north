/** Public HTTP notification APIs; network loss after sending is an unknown outcome, never an automatic retry. */
import type { CredentialProvider } from '@deepseek-ai/dsh-credentials'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { createHash } from 'node:crypto'
import type { DeliveryChannel, DeliveryInput, DeliveryOutcome, DeliveryProvider } from './types.ts'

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
  const url = new URL(value)
  if (
    url.username ||
    url.password ||
    (url.protocol !== 'https:' &&
      !(
        options.allowLoopbackHttp &&
        url.protocol === 'http:' &&
        ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
      ))
  )
    throw new Error('Notification endpoint must use HTTPS or explicitly enabled loopback HTTP.')
  return url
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
        return {
          status: 'retry',
          reason: 'provider-rate-limited',
          ...(Number.isFinite(delay) && delay > 0 ? { retryAfterMs: delay * 1000 } : {}),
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
