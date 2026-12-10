/** Decode bounded browser-owned image values into deterministic managed files. */
import { createHash } from 'node:crypto'
import { isLibraryCaptureImage, libraryCaptureImageExtension } from './capture-image.ts'
import type { LibraryCaptureAsset, LibraryExtractedDocument } from './types.ts'

/** Validated image value; relative paths are generated from bytes rather than caller filenames. */
export interface PreparedCaptureAsset {
  relativePath: string
  bytes: Buffer
}
/**
 * Validate complete browser assets and replace only their exact Markdown references.
 * @param document - Supported readable capture whose image URLs authorize the supplied assets.
 * @param assets - Successfully read images; absent images retain their remote references.
 * @param limits - Validated maximum image count and total decoded capture bytes.
 * @returns detached local-image capture, or a no-write rejection.
 */
export function prepareCaptureAssets(
  document: LibraryExtractedDocument,
  assets: LibraryCaptureAsset[],
  limits: { maxCaptureAssets: number; maxCaptureBytes: number },
):
  | { status: 'ready'; document: LibraryExtractedDocument; assets: PreparedCaptureAsset[] }
  | { status: 'rejected'; code: 'invalidDocument' | 'documentTooLarge' } {
  if (assets.length > limits.maxCaptureAssets) return { status: 'rejected', code: 'documentTooLarge' }
  const replacements = new Map<string, string>(),
    prepared = new Map<string, PreparedCaptureAsset>()
  let total = 0
  for (const asset of assets) {
    const ext = libraryCaptureImageExtension(asset.mimeType)
    if (!ext || !document.images.includes(asset.url) || replacements.has(asset.url) || !/^https?:\/\//u.test(asset.url))
      return { status: 'rejected', code: 'invalidDocument' }
    if (asset.base64.length > Math.ceil(limits.maxCaptureBytes / 3) * 4)
      return { status: 'rejected', code: 'documentTooLarge' }
    const bytes = Buffer.from(asset.base64, 'base64')
    if (!bytes.length || bytes.toString('base64') !== asset.base64 || !isLibraryCaptureImage(bytes, asset.mimeType))
      return { status: 'rejected', code: 'invalidDocument' }
    total += bytes.length
    if (total > limits.maxCaptureBytes) return { status: 'rejected', code: 'documentTooLarge' }
    const relativePath = `images/${createHash('sha256').update(bytes).digest('hex')}.${ext}`
    replacements.set(asset.url, `./${relativePath}`)
    prepared.set(relativePath, { relativePath, bytes })
  }
  let content = document.contentMarkdown
  for (const [url, local] of [...replacements].sort(([a], [b]) => b.length - a.length))
    content = content?.split(url).join(local) ?? null
  return {
    status: 'ready',
    document: {
      ...document,
      contentMarkdown: content,
      images: document.images.map(url => replacements.get(url) ?? url),
    },
    assets: [...prepared.values()],
  }
}
