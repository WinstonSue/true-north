/** Companion-device pairing URI parsing, fingerprint formatting, and host directory schemas. */
import { z } from 'zod'

const PAIRING_TOKEN = /^[A-Za-z0-9_-]{43}$/u
const SHA256_HEX = /^[a-f0-9]{64}$/u

/** Canonical HTTPS origin string validated without credentials, path, or query. */
const httpsOrigin = z.string().refine((value) => {
  if (!URL.canParse(value)) return false
  const parsed = new URL(value)
  return parsed.protocol === 'https:' && parsed.origin === value && !parsed.username && !parsed.password
}, 'Expected a canonical HTTPS origin')

/** Normalized 64-character lowercase SHA-256 hex digest of a pinned LAN root CA. */
export const caFingerprintSchema = z.string().regex(SHA256_HEX, 'Expected a 64-character lowercase SHA-256 hex digest')

/** Persisted metadata for one paired True North desktop host; bearer cookies never enter this record. */
export const pairedHostSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().trim().min(1).max(128).regex(/^[^\p{Cc}\p{Cf}]+$/u),
  origin: httpsOrigin,
  caFingerprint256: caFingerprintSchema.optional(),
  pairedAt: z.int().nonnegative(),
  lastConnectedAt: z.int().nonnegative().optional(),
})

/** Metadata for one paired host managed by a companion mobile client. */
export type PairedHost = z.infer<typeof pairedHostSchema>

/** Durable multi-host selection list stored on the companion device. */
export const pairedHostDirectorySchema = z.strictObject({
  version: z.literal(1),
  selectedId: z.uuid().nullable(),
  hosts: z.array(pairedHostSchema),
}).refine(({ selectedId, hosts }) =>
  (selectedId === null || hosts.some(host => host.id === selectedId))
  && new Set(hosts.map(host => host.id)).size === hosts.length
  && new Set(hosts.map(host => host.origin)).size === hosts.length,
'Host directory contains duplicate ids, duplicate origins, or a dangling selection')

/** Validated multi-host directory state. */
export type PairedHostDirectory = z.infer<typeof pairedHostDirectorySchema>

/** Parsed result of a scanned QR code or pasted pairing link. */
export interface ParsedPairingInput {
  /** Canonical HTTPS origin of the host listener. */
  readonly origin: string
  /** One-use 43-character base64url invitation token. */
  readonly token: string
  /** Optional lowercase SHA-256 hex CA fingerprint carried by local LAN QR payloads. */
  readonly caFingerprint256?: string
  /** Suggested initial display name derived from the host authority. */
  readonly suggestedName: string
  /** Source wire format accepted by the parser. */
  readonly format: 'mobile-uri' | 'https-link'
}

/**
 * Normalize a user-provided or colon-separated SHA-256 certificate fingerprint to lowercase 64 hex chars.
 * @param raw - Raw hex or colon-delimited SHA-256 fingerprint text.
 * @returns Normalized 64-character lowercase hex string, or null when invalid.
 */
export function normalizeFingerprint(raw: string): string | null {
  const cleaned = raw.trim().replaceAll(':', '').replaceAll(/\s+/g, '').toLowerCase()
  return SHA256_HEX.test(cleaned) ? cleaned : null
}

/**
 * Format a normalized 64-character hex SHA-256 fingerprint as uppercase colon-separated pairs.
 * @param hex64 - Normalized or raw SHA-256 hex string.
 * @returns Colon-separated uppercase digest (e.g. `AA:BB:...`), or the trimmed input when invalid.
 */
export function formatFingerprint(hex64: string): string {
  const normalized = normalizeFingerprint(hex64)
  if (!normalized) return hex64.trim()
  return normalized.toUpperCase().match(/.{2}/g)?.join(':') ?? normalized.toUpperCase()
}

/**
 * Parse either a mobile QR URI (`truenorth-pair://v1?...`) or a browser pairing link (`https://.../pair#<token>`).
 * @param raw - Scanned QR content or pasted text from Settings -> Remote access.
 * @returns Validated pairing parameters, or null for any unsupported or malformed string.
 */
export function parsePairingInput(raw: string): ParsedPairingInput | null {
  const text = raw.trim()
  if (!text || !URL.canParse(text)) return null
  const url = new URL(text)
  if (url.protocol === 'truenorth-pair:') {
    if (url.hostname !== 'v1' || (url.pathname !== '' && url.pathname !== '/')) return null
    const rawOrigin = url.searchParams.get('origin')
    const token = url.searchParams.get('token')
    const rawFp = url.searchParams.get('fp')
    if (!rawOrigin || !token || !PAIRING_TOKEN.test(token)) return null
    if (!httpsOrigin.safeParse(rawOrigin).success) return null
    let caFingerprint256: string | undefined
    if (rawFp !== null && rawFp !== '') {
      const normalized = normalizeFingerprint(rawFp)
      if (!normalized) return null
      caFingerprint256 = normalized
    }
    return {
      origin: rawOrigin,
      token,
      ...(caFingerprint256 === undefined ? {} : { caFingerprint256 }),
      suggestedName: new URL(rawOrigin).host,
      format: 'mobile-uri',
    }
  }
  if (url.protocol === 'https:') {
    if (!httpsOrigin.safeParse(url.origin).success) return null
    const token = url.hash.slice(1)
    if (text !== `${url.origin}/pair#${token}` || !PAIRING_TOKEN.test(token)) return null
    return {
      origin: url.origin,
      token,
      suggestedName: url.host,
      format: 'https-link',
    }
  }
  return null
}

/**
 * Determine whether an HTTPS origin targets a private LAN or Tailscale IPv4 literal.
 * @param origin - Canonical HTTPS origin string.
 * @returns True when the hostname is a private RFC1918 or CGNAT/Tailscale IPv4 address.
 */
export function isPrivateIpv4Origin(origin: string): boolean {
  if (!URL.canParse(origin)) return false
  const host = new URL(origin).hostname
  return /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)\d+(?:\.\d+){1,2}$/u.test(host)
}
