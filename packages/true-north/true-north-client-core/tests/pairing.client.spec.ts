/** Pairing URI parsing, fingerprint normalization, and host directory validation tests. */
import { describe, expect, it } from 'vitest'
import {
  formatFingerprint,
  isPrivateIpv4Origin,
  normalizeFingerprint,
  pairedHostDirectorySchema,
  parsePairingInput,
} from '../src/pairing.ts'

describe('true-north-client-core pairing', () => {
  const token = 'A'.repeat(43)
  const fp = 'a1'.repeat(32)

  it('parses truenorth-pair://v1 QR URIs with and without CA fingerprint', () => {
    const lan = parsePairingInput(`truenorth-pair://v1?origin=${encodeURIComponent('https://192.168.1.12:8743')}&token=${token}&fp=${fp.toUpperCase()}`)
    expect(lan).toEqual({
      origin: 'https://192.168.1.12:8743',
      token,
      caFingerprint256: fp,
      suggestedName: '192.168.1.12:8743',
      format: 'mobile-uri',
    })
    const tailscale = parsePairingInput(`truenorth-pair://v1?origin=${encodeURIComponent('https://mac.tailnet.ts.net')}&token=${token}`)
    expect(tailscale).toEqual({
      origin: 'https://mac.tailnet.ts.net',
      token,
      suggestedName: 'mac.tailnet.ts.net',
      format: 'mobile-uri',
    })
  })

  it('parses browser HTTPS /pair#<token> invitation links and rejects malformed inputs', () => {
    const link = parsePairingInput(`https://10.0.0.5:8743/pair#${token}`)
    expect(link).toEqual({
      origin: 'https://10.0.0.5:8743',
      token,
      suggestedName: '10.0.0.5:8743',
      format: 'https-link',
    })
    expect(parsePairingInput(`http://10.0.0.5:8743/pair#${token}`)).toBeNull()
    expect(parsePairingInput('https://10.0.0.5:8743/pair#short')).toBeNull()
    expect(parsePairingInput(`truenorth-pair://v1?origin=https%3A%2F%2F10.0.0.5%3A8743&token=${token}&fp=not-hex`)).toBeNull()
    expect(parsePairingInput('not a url')).toBeNull()
  })

  it('normalizes and formats SHA-256 fingerprints and classifies private IPv4 origins', () => {
    const colon = formatFingerprint(fp)
    expect(colon.startsWith('A1:A1:A1')).toBe(true)
    expect(normalizeFingerprint(colon)).toBe(fp)
    expect(normalizeFingerprint('bad')).toBeNull()
    expect(isPrivateIpv4Origin('https://192.168.1.10:8743')).toBe(true)
    expect(isPrivateIpv4Origin('https://100.64.1.2:8743')).toBe(true)
    expect(isPrivateIpv4Origin('https://mac.tailnet.ts.net')).toBe(false)
  })

  it('validates multi-host directory uniqueness and selected host invariants', () => {
    const id = '11111111-1111-4111-8111-111111111111'
    expect(pairedHostDirectorySchema.safeParse({
      version: 1,
      selectedId: id,
      hosts: [{ id, name: 'Studio Mac', origin: 'https://192.168.1.12:8743', caFingerprint256: fp, pairedAt: 1000 }],
    }).success).toBe(true)
    expect(pairedHostDirectorySchema.safeParse({
      version: 1,
      selectedId: '22222222-2222-4222-8222-222222222222',
      hosts: [{ id, name: 'Studio Mac', origin: 'https://192.168.1.12:8743', pairedAt: 1000 }],
    }).success).toBe(false)
  })
})
