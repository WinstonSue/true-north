/** Remote access mobile pairing URI, QR generation, and LAN TLS certificate chain tests. */
import { X509Certificate } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { issueLocalCertificate } from '@deepseek-ai/dsh-true-north-notifications/ios-tls'
import { buildMobilePairing, buildTlsCertificateChain } from '../src/remote-access.ts'

describe('true-north remote-access mobile pairing', () => {
  it('appends the local root CA after the leaf certificate in the TLS chain', async () => {
    const issued = await issueLocalCertificate('192.168.10.42')
    const chain = buildTlsCertificateChain(issued.cert, issued.root)
    const blocks = chain.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? []
    expect(blocks).toHaveLength(2)
    expect(new X509Certificate(chain).subject).toContain('192.168.10.42')
    expect(new X509Certificate(blocks[1]!).ca).toBe(true)
    expect(new X509Certificate(blocks[0]!).verify(new X509Certificate(blocks[1]!).publicKey)).toBe(true)
    expect(buildTlsCertificateChain(issued.cert)).toBe(`${issued.cert.trim()}\n`)
  })

  it('builds a pinned truenorth-pair URI and QR code for local LAN endpoints', async () => {
    const issued = await issueLocalCertificate('10.0.0.8')
    const token = 'A'.repeat(43)
    const expectedFp = new X509Certificate(issued.root).fingerprint256.replaceAll(':', '').toLowerCase()
    const payload = await buildMobilePairing(`https://10.0.0.8:8743/pair#${token}`, true, issued.root)
    expect(payload.caFingerprint256).toBe(expectedFp)
    expect(payload.qrDataUrl.startsWith('data:image/png;base64,')).toBe(true)
    const parsed = new URL(payload.uri)
    expect(parsed.protocol).toBe('truenorth-pair:')
    expect(parsed.hostname).toBe('v1')
    expect(parsed.searchParams.get('origin')).toBe('https://10.0.0.8:8743')
    expect(parsed.searchParams.get('token')).toBe(token)
    expect(parsed.searchParams.get('fp')).toBe(expectedFp)
  })

  it('omits CA fingerprint for public or Tailscale Serve endpoints and rejects missing token', async () => {
    const token = 'B'.repeat(43)
    const payload = await buildMobilePairing(`https://mac.tailnet.ts.net/pair#${token}`, false)
    expect(payload.caFingerprint256).toBeUndefined()
    const parsed = new URL(payload.uri)
    expect(parsed.searchParams.get('fp')).toBeNull()
    expect(parsed.searchParams.get('origin')).toBe('https://mac.tailnet.ts.net')
    await expect(buildMobilePairing('https://mac.tailnet.ts.net/pair', false)).rejects.toThrow(/missing a pairing token/i)
  })
})
