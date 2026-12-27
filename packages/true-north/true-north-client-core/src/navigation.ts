/** Pure product entity URI parsing, formatting, and domain accent mapping shared by desktop and mobile clients. */
import { brandString, type Branded } from '@deepseek-ai/dsh-brand'

/** Parsed opaque entity identity; the receiving domain assigns its own identifier type. */
export type TrueNorthEntityId = Branded<'TrueNorthEntityId'>

/** A canonical personal-affairs entity address (`tn://<namespace>/<collection>/<id>`). */
export interface TrueNorthEntityTarget {
  namespace: string
  collection: string
  id: TrueNorthEntityId
}

/** An exact current record rendered independently of the main domain page. */
export interface TrueNorthWorkbenchRecord {
  readonly title: string
  readonly facts: readonly { readonly label: string; readonly value: string | number }[]
}

/** Semantic domain accent palette shared between desktop and mobile surfaces. */
export type WorkbenchAccent = 'pine' | 'gold' | 'violet' | 'blue' | 'teal' | 'slate'

/**
 * Decode one entity link without accepting credentials, suffixes, or extra path segments.
 * @param value - A user-selected product resource URI.
 * @returns Its domain target, or undefined for an unsupported address form.
 */
export function parseTrueNorthEntity(value: string): TrueNorthEntityTarget | undefined {
  let url: URL
  try {
    url = new URL(value)
  } catch (_error) {
    return undefined
  }
  if (url.protocol !== 'tn:' || url.username || url.password || url.port || url.search || url.hash) return undefined
  const parts = url.pathname.split('/')
  const collection = parts[1]
  const encodedId = parts[2]
  if (
    parts.length !== 3
    || parts[0] !== ''
    || collection === undefined
    || encodedId === undefined
    || !/^[a-z][a-z0-9-]*$/u.test(url.hostname)
    || !/^[a-z][a-z0-9-]*$/u.test(collection)
  ) return undefined
  let id: string
  try {
    id = decodeURIComponent(encodedId)
  } catch (_error) {
    return undefined
  }
  if (!id || /[\u0000-\u001f\u007f/\\]/u.test(id)) return undefined
  return { namespace: url.hostname, collection, id: brandString<TrueNorthEntityId>(id) }
}

/**
 * Format a canonical `tn://` entity URI from validated segments.
 * @param namespace - Lowercase business domain identifier.
 * @param collection - Lowercase collection identifier.
 * @param id - Opaque record identifier.
 * @returns Canonical `tn://<namespace>/<collection>/<encodedId>` URI.
 */
export function formatTrueNorthEntity(namespace: string, collection: string, id: string): string {
  return `tn://${namespace}/${collection}/${encodeURIComponent(id)}`
}

/**
 * Resolve the semantic palette token for a business domain namespace.
 * @param namespace - Business domain shared by resource URLs and suggestion kinds.
 * @returns The owning domain's accent palette, or `'slate'` for extension domains.
 */
export function workbenchAccent(namespace: string): WorkbenchAccent {
  switch (namespace) {
    case 'growth': return 'pine'
    case 'expense': return 'gold'
    case 'inventory': return 'violet'
    case 'library': return 'blue'
    case 'travel': return 'teal'
    default: return 'slate'
  }
}
