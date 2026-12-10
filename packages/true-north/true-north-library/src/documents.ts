/** Managed capture intents permit SQLite recovery without moving or deleting article files. */
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { eventSchema, itemSchema } from './database.ts'
import type { LibraryCommandId, LibraryDomainEvent, LibraryItem } from './types.ts'
import type { PreparedCaptureAsset } from './assets.ts'

/** Complete durable capture selection; the artifact precedes its SQLite receipt. */
interface DocumentIntent {
  version: 1
  commandId: LibraryCommandId
  commandHash: string
  item: LibraryItem & { kind: 'document'; markdownPath: string; articleDir: string }
  event: LibraryDomainEvent
  assets?: string[]
}
const intentSchema: z.ZodType<DocumentIntent> = z
  .object({
    version: z.literal(1),
    commandId: z.string().transform(value => brandString<LibraryCommandId>(value)),
    commandHash: z.string().regex(/^[a-f0-9]{64}$/u),
    item: itemSchema.and(z.object({ kind: z.literal('document'), markdownPath: z.string(), articleDir: z.string() })),
    event: eventSchema,
    assets: z.array(z.string().regex(/^images\/[a-f0-9]{64}\.(?:jpg|png|webp|gif|avif)$/u)).optional(),
  })
  .strict()
  .transform(({ assets, ...value }) => ({ ...value, ...(assets ? { assets } : {}) }))
function missing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}
function parseIntent(value: unknown, directory: string): DocumentIntent {
  const intent = intentSchema.parse(value)
  const identity = `library-item-${createHash('sha256').update(intent.commandId).digest('hex').slice(0, 32)}`
  if (
    intent.item.id !== identity ||
    intent.item.revision !== 1 ||
    intent.item.articleDir !== directory ||
    intent.item.markdownPath !== join(directory, 'index.md') ||
    intent.event.commandId !== intent.commandId ||
    intent.event.source.revision !== 1 ||
    intent.event.localId !== 'documentSaved' ||
    intent.event.payload.entityId !== intent.item.id ||
    intent.event.source.uri !== `tn://library/documents/${intent.item.id}`
  )
    throw new Error('Managed capture metadata does not match its identity or storage directory')
  return intent
}
/**
 * Read declared capture images only after checking the original capture identity and current stored Markdown path.
 * @param value - Decoded capture.json from the same safely resolved article directory.
 * @param directory - Current registered article directory, including linked-bookmark targets.
 * @param markdownPath - Markdown path held by the current registered item.
 * @returns declared relative asset paths; malformed or mismatched capture metadata rejects.
 */
export function captureImagePaths(value: unknown, directory: string, markdownPath: string): string[] {
  const intent = parseIntent(value, directory)
  if (intent.item.markdownPath !== markdownPath) throw new Error('Capture metadata belongs to another document')
  return intent.assets ?? []
}
async function atomicWrite(path: string, content: string | Buffer): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    await rename(temporary, path)
  } catch (error) {
    await unlink(temporary).catch(() => undefined)
    throw error
  }
}

/**
 * Persist a complete capture intent and atomically prepare its Markdown artifact.
 * @param root - Absolute Library-owned document directory.
 * @param candidate - Validated complete document selection and domain fact.
 * @param markdown - Complete bounded article text.
 * @param assets - Validated complete image bytes whose names appear in the intent.
 * @returns the original intent on an exact retry, or a collision before changing its files.
 */
export async function prepareDocument(
  root: string,
  candidate: DocumentIntent,
  markdown: string,
  assets: PreparedCaptureAsset[] = [],
): Promise<{ status: 'ready'; intent: DocumentIntent } | { status: 'collision' }> {
  const directory = join(root, candidate.item.id),
    path = join(directory, 'capture.json')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  if (dirname(await realpath(directory)) !== (await realpath(root)))
    throw new Error('Capture directory escapes the Library document root')
  let selected = candidate
  try {
    if (!(await lstat(path)).isFile()) throw new Error('Capture metadata is not a regular file')
    const current = parseIntent(JSON.parse(await readFile(path, 'utf8')), directory)
    if (current.commandId !== candidate.commandId || current.commandHash !== candidate.commandHash)
      return { status: 'collision' }
    selected = current
  } catch (error) {
    if (!missing(error)) throw error
    await atomicWrite(path, JSON.stringify(candidate))
  }
  if (assets.length) {
    const images = join(directory, 'images')
    await mkdir(images, { recursive: true, mode: 0o700 })
    if (dirname(await realpath(images)) !== (await realpath(directory)))
      throw new Error('Capture image directory escapes its article directory')
    for (const asset of assets) {
      const target = join(directory, asset.relativePath)
      try {
        if (!(await lstat(target)).isFile()) throw new Error('Capture image is not a regular file')
      } catch (error) {
        if (!missing(error)) throw error
        await atomicWrite(target, asset.bytes)
      }
    }
  }
  try {
    if (!(await lstat(selected.item.markdownPath)).isFile()) throw new Error('Captured Markdown is not a regular file')
  } catch (error) {
    if (!missing(error)) throw error
    await atomicWrite(selected.item.markdownPath, markdown)
  }
  return { status: 'ready', intent: selected }
}

/**
 * Inspect only managed capture directories; deleted SQLite identities remain the consumer's authority.
 * @param root - Absolute Library-owned document directory.
 * @returns detached intents, owned Markdown paths and isolated capture failures for visible diagnostics.
 */
export async function documentIntents(root: string): Promise<{
  captures: { intent: DocumentIntent; available: boolean }[]
  managedPaths: Set<string>
  failures: { path: string; error: unknown }[]
}> {
  const captures: { intent: DocumentIntent; available: boolean }[] = [],
    managedPaths = new Set<string>(),
    failures: { path: string; error: unknown }[] = []
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^library-item-[a-f0-9]{32}$/u.test(entry.name)) continue
    const directory = join(root, entry.name)
    let intent: DocumentIntent
    try {
      const metadata = join(directory, 'capture.json')
      if (!(await lstat(metadata)).isFile()) throw new Error('Capture metadata is not a regular file')
      managedPaths.add(join(directory, 'index.md'))
      intent = parseIntent(JSON.parse(await readFile(metadata, 'utf8')), directory)
    } catch (error) {
      if (missing(error)) continue
      managedPaths.add(join(directory, 'index.md'))
      failures.push({ path: directory, error })
      continue
    }
    let available = true
    try {
      for (const file of [intent.item.markdownPath, ...(intent.assets ?? []).map(asset => join(directory, asset))]) {
        if (!(await lstat(file)).isFile()) throw new Error('Capture artifact is not a regular file')
        if ((await realpath(file)) !== join(await realpath(directory), file.slice(directory.length + 1)))
          throw new Error('Capture artifact escapes its article directory')
      }
    } catch (error) {
      if (!missing(error)) failures.push({ path: directory, error })
      available = false
    }
    captures.push({ intent, available })
  }
  return { captures, managedPaths, failures }
}
