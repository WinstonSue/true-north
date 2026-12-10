/** Portable image signatures shared by capture readers and managed asset persistence. */
function prefix(bytes: Uint8Array, expected: readonly number[], offset = 0): boolean {
  return bytes.length >= offset + expected.length && expected.every((value, index) => bytes[offset + index] === value)
}
function ascii(bytes: Uint8Array, value: string, offset = 0): boolean {
  return prefix(
    bytes,
    Array.from(value, character => character.charCodeAt(0)),
    offset,
  )
}
const rules = [
  { mime: 'image/jpeg', extension: 'jpg', matches: (bytes: Uint8Array) => prefix(bytes, [0xff, 0xd8, 0xff]) },
  {
    mime: 'image/png',
    extension: 'png',
    matches: (bytes: Uint8Array) => prefix(bytes, [137, 80, 78, 71, 13, 10, 26, 10]),
  },
  {
    mime: 'image/gif',
    extension: 'gif',
    matches: (bytes: Uint8Array) => ascii(bytes, 'GIF87a') || ascii(bytes, 'GIF89a'),
  },
  {
    mime: 'image/webp',
    extension: 'webp',
    matches: (bytes: Uint8Array) => ascii(bytes, 'RIFF') && ascii(bytes, 'WEBP', 8),
  },
  {
    mime: 'image/avif',
    extension: 'avif',
    matches: (bytes: Uint8Array) => ascii(bytes, 'ftyp', 4) && (ascii(bytes, 'avif', 8) || ascii(bytes, 'avis', 8)),
  },
] as const
/**
 * Check the supported image MIME value against its actual file signature; SVG is unsupported.
 * @param bytes - Decoded image bytes; no Node API is required.
 * @param mime - Normalized Content-Type without parameters.
 * @returns whether JPEG, PNG, GIF, WebP or AVIF bytes match their declared type.
 */
export function isLibraryCaptureImage(bytes: Uint8Array, mime: string): boolean {
  return rules.find(rule => rule.mime === mime)?.matches(bytes) ?? false
}
/**
 * Select the fixed local extension from the same supported image rules.
 * @param mime - Normalized Content-Type without parameters.
 * @returns the managed extension, or absence for an unsupported type.
 */
export function libraryCaptureImageExtension(mime: string): string | null {
  return rules.find(rule => rule.mime === mime)?.extension ?? null
}
