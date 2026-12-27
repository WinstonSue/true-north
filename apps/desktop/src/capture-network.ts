/** Resolve once and connect only to a reviewed public address, including every redirect hop. */
import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import { request as http } from 'node:http'
import { request as https } from 'node:https'
import { Readable } from 'node:stream'
import { networkInterfaces } from 'node:os'
import type { Session } from 'electron'

const reserved = new BlockList()
for (const cidr of [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/3',
]) {
  const [address, bits] = cidr.split('/')
  if (!address) throw new Error('Invalid reserved subnet')
  reserved.addSubnet(address, Number(bits), 'ipv4')
}
const globalV6 = new BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')
reserved.addSubnet('2001::', 23, 'ipv6')
reserved.addSubnet('2001:db8::', 32, 'ipv6')
reserved.addSubnet('2002::', 16, 'ipv6')
reserved.addSubnet('3fff::', 20, 'ipv6')

/** @param address - Numeric DNS answer. @returns Whether this is a global unicast destination. */
export function publicCaptureAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 4) return !reserved.check(address, 'ipv4')
  return family === 6 && globalV6.check(address, 'ipv6') && !reserved.check(address, 'ipv6')
}

/** @param value - Page or subresource URL. @returns Whether to proceed to public DNS validation. */
export function captureUrl(value: string): boolean {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  const host = url.hostname.replace(/^\[|\]$/gu, '').replace(/\.$/u, '')
  return (
    ['http:', 'https:'].includes(url.protocol) &&
    !url.port &&
    !url.username &&
    !url.password &&
    (isIP(host)
      ? publicCaptureAddress(host)
      : host.includes('.') && !/\.(?:local|internal|localhost|lan|home|ts\.net)$/iu.test(host))
  )
}

/**
 * Read only GET resources. The website session stays in main and supplies login state only to the selected HTTPS origin.
 * @param browser - Product browser profile.
 * @param origin - Reviewed top-level origin.
 * @param url - Absolute page, image or media URL.
 * @param signal - Capture lifetime.
 * @param range - Single browser media range.
 * @param authenticated - Whether the fixed reader allows credentials.
 * @returns Streamed content without any authentication or cookie headers.
 */
export async function captureResource(
  browser: Session,
  origin: string,
  url: string,
  signal: AbortSignal,
  range: string | null,
  authenticated: boolean,
): Promise<Response> {
  if (!captureUrl(url)) throw new Error('Refused destination')
  const target = new URL(url)
  const host = target.hostname.replace(/^\[|\]$/gu, '')
  const addresses = await lookup(host, { all: true })
  const local = new Set(Object.values(networkInterfaces()).flatMap(rows => rows?.map(row => row.address) ?? []))
  const endpoint = addresses.find(row => row.family === 4) ?? addresses[0]
  if (!endpoint || addresses.some(row => !publicCaptureAddress(row.address) || local.has(row.address)))
    throw new Error('Refused destination')
  const headers: Record<string, string> = { 'User-Agent': browser.getUserAgent(), 'Accept-Encoding': 'identity' }
  if (range && /^bytes=\d+-\d*$/u.test(range)) headers.Range = range
  if (authenticated && target.protocol === 'https:' && target.origin === origin) {
    const cookies = await browser.cookies.get({ url: target.href })
    if (cookies.length) headers.Cookie = cookies.map(cookie => cookie.name + '=' + cookie.value).join('; ')
  }
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const send = target.protocol === 'https:' ? https : http
    const call = send(
      target,
      {
        signal,
        method: 'GET',
        agent: false,
        headers,
        family: endpoint.family,
        lookup: (_hostname, _options, done) => done(null, endpoint.address, endpoint.family),
      },
      (response) => {
        const status = response.statusCode ?? 500
        const result = new Headers()
        for (const key of [
          'content-type',
          'content-length',
          'content-range',
          'accept-ranges',
          'content-security-policy',
          'access-control-allow-origin',
          'x-content-type-options',
          'location',
        ]) {
          const value = response.headers[key]
          if (typeof value === 'string') result.set(key, value)
        }
        if (response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity') {
          response.destroy()
          reject(new Error('Unsupported encoding'))
          return
        }
        if ((status >= 300 && status < 400) || status === 204 || status === 205) {
          response.destroy()
          const next = result.get('location')
          if (next && (!URL.canParse(next, url) || !captureUrl(new URL(next, url).href))) {
            reject(new Error('Refused redirect'))
            return
          }
          resolve(new Response(null, { status, headers: result }))
          return
        }
        resolve(new Response(Readable.toWeb(response) as ReadableStream<Uint8Array>, { status, headers: result }))
      },
    )
    call.on('error', reject)
    call.end()
  })
}
