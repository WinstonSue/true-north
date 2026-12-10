/** Actual signatures reject spoofed Content-Type values before image bytes reach a renderer. */
import { expect, it } from 'vitest'
import { isLibraryCaptureImage } from '../src/extraction.ts'

it('uses the same portable signature rules for all five supported image types', () => {
  const cases = [
    ['image/jpeg', new Uint8Array([0xff, 0xd8, 0xff, 0xe0])],
    [
      'image/png',
      new Uint8Array(
        Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6pAAAAABJRU5ErkJggg==',
          'base64',
        ),
      ),
    ],
    ['image/gif', new TextEncoder().encode('GIF89a')],
    ['image/webp', new TextEncoder().encode('RIFF0000WEBP')],
    ['image/avif', new Uint8Array([0, 0, 0, 24, ...new TextEncoder().encode('ftypavif')])],
  ] as const
  for (const [mime, bytes] of cases) {
    expect(isLibraryCaptureImage(bytes, mime)).toBe(true)
    for (const [other] of cases) if (other !== mime) expect(isLibraryCaptureImage(bytes, other)).toBe(false)
    expect(isLibraryCaptureImage(bytes.subarray(0, 2), mime)).toBe(false)
  }
})
it('rejects HTML and SVG disguised as supported raster MIME types', () => {
  for (const body of ['<html>Sign in</html>', '<svg xmlns="http://www.w3.org/2000/svg"/>'])
    for (const mime of ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/svg+xml'])
      expect(isLibraryCaptureImage(new TextEncoder().encode(body), mime)).toBe(false)
  expect(isLibraryCaptureImage(new Uint8Array([0xff, 0xd8, 0xff]), 'application/octet-stream')).toBe(false)
  expect(isLibraryCaptureImage(new Uint8Array(), 'image/png')).toBe(false)
})
