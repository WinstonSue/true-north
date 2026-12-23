/** Durable desktop destinations. Invitations and session cookies never enter this document. */
import { z } from 'zod'

const origin = z.string().refine((value) => {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  return url.protocol === 'https:' && url.origin === value
})
const entry = z.strictObject({ origin, name: z.string().trim().min(1).max(128).regex(/^[^\p{Cc}\p{Cf}]+$/u), id: z.uuid() })

/** Reject ambiguous partitions and dangling selections on startup. */
export const deviceDirectory = z.strictObject({
  selected: z.uuid().nullable(),
  devices: z.array(entry),
}).refine(({ selected, devices }) =>
  (selected === null || devices.some(row => row.id === selected)) &&
  new Set(devices.map(row => row.id)).size === devices.length &&
  new Set(devices.map(row => row.origin)).size === devices.length)

/**
 * Accept only canonical one-use HTTPS pairing links.
 * @param text - User supplied invitation.
 * @returns Validated URL, or null for an invalid invitation.
 */
export function desktopInvitation(text: string): URL | null {
  if (!URL.canParse(text)) return null
  const url = new URL(text)
  return origin.safeParse(url.origin).success && text === url.origin + '/pair' + url.hash &&
    /^#[\w-]{43}$/u.test(url.hash) ? url : null
}
