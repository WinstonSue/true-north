/** Bounded image reads stay within one registered document and never follow descendant symlinks. */
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fromMarkdown } from 'mdast-util-from-markdown'
import type { Nodes } from 'mdast'
import { captureImagePaths } from './documents.ts'
import { isLibraryCaptureImage } from './capture-image.ts'
import type { LibraryDocumentImage, LibraryDocumentImagesResult, LibraryImageMediaType, LibraryItem } from './types.ts'

type Failure = Extract<LibraryDocumentImage, { status: 'unavailable' }>['reason']
type FileRead =
  | { status: 'ready'; bytes: Buffer }
  | { status: 'unavailable'; reason: Exclude<Failure, 'unsupported' | 'notDeclared'> }
const mediaTypes: Record<string, LibraryImageMediaType | undefined> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
}
function missing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}
function inside(root: string, path: string): string[] | null {
  const value = relative(root, path)
  return !value || isAbsolute(value) || value.split(sep).includes('..') ? null : value.split(sep)
}
async function checkedPath(root: string, segments: readonly string[]): Promise<string | null> {
  let path = root
  for (const [index, segment] of segments.entries()) {
    path = join(path, segment)
    const info = await lstat(path)
    if (info.isSymbolicLink() || (index < segments.length - 1 && !info.isDirectory())) return null
  }
  return (await realpath(path)) === path ? path : null
}

/**
 * Read one bounded regular file from the configured root without following descendant directory or file symlinks.
 * @param root - Configured managed document root.
 * @param path - Host-owned path derived from registered metadata and a checked relative image destination.
 * @param maxBytes - Complete file byte limit before allocation.
 * @param signal - Combined caller and Library lifetime; file handles drain before cancellation settles.
 * @returns complete bytes or a visible missing, unsafe, changed or unreadable result.
 */
export async function readLibraryFile(
  root: string,
  path: string,
  maxBytes: number,
  signal: AbortSignal,
): Promise<FileRead> {
  try {
    signal.throwIfAborted()
    const canonicalRoot = await realpath(root)
    const segments = inside(resolve(root), resolve(path)) ?? inside(canonicalRoot, resolve(path))
    if (!segments) return { status: 'unavailable', reason: 'unsafePath' }
    const target = await checkedPath(canonicalRoot, segments)
    if (!target) return { status: 'unavailable', reason: 'unsafePath' }
    signal.throwIfAborted()
    const before = await lstat(target)
    if (!before.isFile()) return { status: 'unavailable', reason: 'unsafePath' }
    if (before.size > maxBytes) return { status: 'unavailable', reason: 'tooLarge' }
    const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW)
    try {
      const opened = await handle.stat()
      if (!opened.isFile() || opened.ino !== before.ino || opened.dev !== before.dev)
        return { status: 'unavailable', reason: 'changed' }
      if (opened.size > maxBytes) return { status: 'unavailable', reason: 'tooLarge' }
      const buffer = Buffer.alloc(opened.size + 1)
      let offset = 0
      while (offset < buffer.length) {
        signal.throwIfAborted()
        const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset)
        signal.throwIfAborted()
        if (!bytesRead) break
        offset += bytesRead
      }
      const after = await handle.stat(),
        currentPath = await checkedPath(canonicalRoot, segments),
        current = currentPath ? await lstat(currentPath) : null
      signal.throwIfAborted()
      if (
        !currentPath ||
        current?.ino !== opened.ino ||
        current.dev !== opened.dev ||
        after.size !== opened.size ||
        after.mtimeMs !== opened.mtimeMs ||
        current.size !== opened.size ||
        offset !== opened.size
      )
        return { status: 'unavailable', reason: 'changed' }
      return { status: 'ready', bytes: buffer.subarray(0, offset) }
    } finally {
      await handle.close()
    }
  } catch (error) {
    if (signal.aborted) throw signal.reason
    return { status: 'unavailable', reason: missing(error) ? 'missing' : 'unreadable' }
  }
}

function imageDestinations(markdown: string): string[] {
  const root = fromMarkdown(markdown),
    definitions = new Map<string, string>(),
    images = new Set<string>()
  const visit = (node: Nodes, action: (value: Nodes) => void): void => {
    action(node)
    if ('children' in node) for (const child of node.children) visit(child, action)
  }
  visit(root, (node) => {
    if (node.type === 'definition' && !definitions.has(node.identifier.toUpperCase()))
      definitions.set(node.identifier.toUpperCase(), node.url)
  })
  visit(root, (node) => {
    const destination =
      node.type === 'image'
        ? node.url
        : node.type === 'imageReference'
          ? definitions.get(node.identifier.toUpperCase())
          : undefined
    if (destination !== undefined && !/^https?:\/\//iu.test(destination)) images.add(destination)
  })
  return [...images]
}
function destinationPath(value: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(value.split(/[?#]/u, 1)[0] ?? '')
  } catch (_error) {
    return null
  }
  if (!decoded || decoded.includes('\0') || decoded.includes('\\') || /^(?:\/|[a-z][a-z\d+.-]*:)/iu.test(decoded))
    return null
  const parts = decoded.split('/').filter(part => part !== '.')
  return parts.some(part => !part || part === '..') ? null : parts.join('/')
}

/**
 * Resolve current Markdown-authored local images, retaining per-image failures and explicit count omissions.
 * @param root - Managed Library document root.
 * @param item - Current registered document or linked bookmark; callers never supply filesystem paths.
 * @param contentHash - Exact UTF-8 Markdown hash returned by the preceding content read.
 * @param limits - Existing complete document/capture bytes and image count limits.
 * @param signal - Combined read lifetime.
 * @returns complete bounded raster bytes for the exact opened Markdown, or visible failures.
 */
export async function readLibraryDocumentImages(
  root: string,
  item: LibraryItem,
  contentHash: string,
  limits: { maxDocumentBytes: number; maxCaptureBytes: number; maxCaptureAssets: number },
  signal: AbortSignal,
): Promise<LibraryDocumentImagesResult> {
  if (!item.markdownPath || !item.articleDir || dirname(item.markdownPath) !== item.articleDir)
    return { status: 'notFound' }
  const document = await readLibraryFile(root, item.markdownPath, limits.maxDocumentBytes, signal)
  if (document.status !== 'ready') return document
  if (createHash('sha256').update(document.bytes).digest('hex') !== contentHash)
    return { status: 'unavailable', reason: 'changed' }
  let remaining = limits.maxCaptureBytes - document.bytes.length
  if (remaining < 0) return { status: 'unavailable', reason: 'tooLarge' }
  let declared: Set<string> | null = null
  if (basename(item.markdownPath) === 'index.md' && /^library-item-[a-f0-9]{32}$/u.test(basename(item.articleDir))) {
    const intent = await readLibraryFile(root, join(item.articleDir, 'capture.json'), limits.maxDocumentBytes, signal)
    if (intent.status !== 'ready') return intent
    try {
      declared = new Set(
        captureImagePaths(JSON.parse(intent.bytes.toString('utf8')), item.articleDir, item.markdownPath),
      )
    } catch (_error) {
      return { status: 'unavailable', reason: 'unreadable' }
    }
  }
  const paths = imageDestinations(document.bytes.toString('utf8')),
    images: LibraryDocumentImage[] = []
  for (const path of paths.slice(0, limits.maxCaptureAssets)) {
    signal.throwIfAborted()
    const relativePath = destinationPath(path),
      mediaType = relativePath === null ? undefined : mediaTypes[extname(relativePath).toLowerCase()]
    if (relativePath === null) {
      images.push({ status: 'unavailable', path, reason: 'unsafePath' })
      continue
    }
    if (!mediaType) {
      images.push({ status: 'unavailable', path, reason: 'unsupported' })
      continue
    }
    if (declared && !declared.has(relativePath)) {
      images.push({ status: 'unavailable', path, reason: 'notDeclared' })
      continue
    }
    const file = await readLibraryFile(root, join(item.articleDir, relativePath), remaining, signal)
    if (file.status !== 'ready') {
      images.push({ ...file, path })
      continue
    }
    remaining -= file.bytes.length
    const expectedHash = declared ? /^images\/([a-f0-9]{64})\./u.exec(relativePath)?.[1] : undefined
    if (
      !isLibraryCaptureImage(file.bytes, mediaType) ||
      (declared && expectedHash !== createHash('sha256').update(file.bytes).digest('hex'))
    ) {
      images.push({ status: 'unavailable', path, reason: 'unsupported' })
      continue
    }
    images.push({ status: 'ready', path, mediaType, data: Uint8Array.from(file.bytes) })
  }
  const current = await readLibraryFile(root, item.markdownPath, limits.maxDocumentBytes, signal)
  if (current.status !== 'ready') return current
  if (createHash('sha256').update(current.bytes).digest('hex') !== contentHash)
    return { status: 'unavailable', reason: 'changed' }
  return { status: 'ready', images, omitted: Math.max(0, paths.length - limits.maxCaptureAssets) }
}
