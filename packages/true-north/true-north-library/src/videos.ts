/** Managed MP4 files and the approved imports that can recover their SQLite rows. */
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import { z } from 'zod'
import { itemSchema, videoMetadataSchema } from './database.ts'
import type { LibraryCommandId, LibraryItemId, LibraryVideoMetadata } from './types.ts'

const videoName = /^library-video-[a-f0-9]{32}$/u
const intentSchema = z.object({
  version: z.literal(1),
  commandId: z.string().min(1).max(4096).transform(brandString<LibraryCommandId>),
  commandHash: z.string().regex(/^[a-f0-9]{64}$/u),
  item: itemSchema.and(z.object({
    kind: z.literal('video'),
    video: videoMetadataSchema,
    revision: z.literal(1),
  })),
}).strict()

/** Complete reviewed import persisted with its verified media before the SQLite commit. */
export type VideoIntent = z.output<typeof intentSchema>

/**
 * Recognize a missing filesystem entry without interpreting error messages.
 * @param error - File operation failure.
 * @returns Whether the filesystem reported a missing entry.
 */
export function isMissingVideoFile(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

/**
 * Derive the managed video identity from the command that imports it.
 * @param commandId - Stable reviewed save identity.
 * @returns Deterministic managed video identity.
 */
export function videoId(commandId: LibraryCommandId): LibraryItemId {
  const digest = createHash('sha256').update(commandId).digest('hex').slice(0, 32)
  return brandString<LibraryItemId>(`library-video-${digest}`)
}

async function managedRoot(documents: string, create: boolean): Promise<string> {
  const parent = await realpath(documents)
  const root = join(parent, '.library-videos')
  if (create) await mkdir(root, { recursive: true, mode: 0o700 })
  if (!(await lstat(root)).isDirectory() || await realpath(root) !== root)
    throw new Error('Invalid managed video directory')
  return root
}

async function videoDirectory(root: string, id: string): Promise<string> {
  if (!videoName.test(id)) throw new Error('Invalid managed video identity')
  const directory = join(root, id)
  if (!(await lstat(directory)).isDirectory() || dirname(await realpath(directory)) !== root)
    throw new Error('Invalid managed video directory')
  return directory
}

async function verifiedPath(directory: string, size: number): Promise<string> {
  const path = join(directory, 'video.mp4')
  const stat = await lstat(path)
  if (!stat.isFile() || stat.size !== size) throw new Error('Invalid managed video file')
  return path
}

async function* verifiedBytes(
  path: string, metadata: LibraryVideoMetadata, signal: AbortSignal,
): AsyncIterable<Buffer> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size !== metadata.byteLength) throw new Error('Invalid staged video size')
    const hash = createHash('sha256')
    let size = 0
    const content = file.createReadStream({ autoClose: false, signal }) as AsyncIterable<Buffer>
    for await (const bytes of content) {
      size += bytes.length
      if (size > metadata.byteLength) throw new Error('Staged video grew during verification')
      hash.update(bytes)
      yield bytes
    }
    if (size !== metadata.byteLength || hash.digest('hex') !== metadata.sha256)
      throw new Error('Staged video changed during verification')
  } finally {
    await file.close()
  }
}

async function readIntent(root: string, id: string): Promise<VideoIntent> {
  const directory = await videoDirectory(root, id)
  const file = await open(join(directory, 'capture.json'), constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size > 32768) throw new Error('Invalid video capture metadata')
    const intent = intentSchema.parse(JSON.parse(await file.readFile('utf8')))
    if (id !== intent.item.id || id !== videoId(intent.commandId)) throw new Error('Video capture identity mismatch')
    return intent
  } finally {
    await file.close()
  }
}

/**
 * Publish an approved import as a directory containing both the complete media and its intent.
 * @param documents - Configured document directory that owns managed media.
 * @param candidate - First complete reviewed import for the command.
 * @param stagedPath - Private Desktop file already checked by the capture owner.
 * @param signal - Stops copying before publication when the Library unloads.
 * @returns Original intent on exact retry, or null for a conflicting command.
 */
export async function prepareVideo(
  documents: string, candidate: VideoIntent, stagedPath: string, signal: AbortSignal,
): Promise<VideoIntent | null> {
  const root = await managedRoot(documents, true)
  const id = candidate.item.id
  async function existing(): Promise<VideoIntent | undefined | null> {
    try {
      await lstat(join(root, id))
    } catch (error) {
      if (isMissingVideoFile(error)) return undefined
      throw error
    }
    const intent = await readIntent(root, id)
    if (intent.commandId !== candidate.commandId || intent.commandHash !== candidate.commandHash) return null
    const path = await verifiedPath(await videoDirectory(root, id), intent.item.video.byteLength)
    for await (const _bytes of verifiedBytes(path, intent.item.video, signal)) {
      // Consume the stored media to verify the full hash before settling an uncommitted import.
    }
    return intent
  }
  const previous = await existing()
  if (previous !== undefined) return previous

  const temporary = await mkdtemp(join(root, '.prepare-'))
  try {
    const output = await open(join(temporary, 'video.mp4'), 'wx', 0o600)
    try {
      for await (const bytes of verifiedBytes(stagedPath, candidate.item.video, signal)) {
        await output.writeFile(bytes)
      }
      await output.sync()
    } finally {
      await output.close()
    }
    await writeFile(join(temporary, 'capture.json'), JSON.stringify(candidate), {
      flag: 'wx', mode: 0o600, flush: true,
    })
    signal.throwIfAborted()
    try {
      await rename(temporary, join(root, id))
    } catch (error) {
      const concurrent = await existing()
      if (concurrent !== undefined) return concurrent
      throw error
    }
    return candidate
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}

/**
 * Read only finalized imports without a registered item, including deleted identities in that check.
 * @param documents - Configured document directory that owns managed media.
 * @param registered - Every item identity already present in SQLite.
 * @param signal - Disposes file verification on service shutdown.
 * @returns Verified recoverable imports and isolated diagnostics for damaged imports.
 */
export async function recoverableVideos(
  documents: string, registered: ReadonlySet<string>, signal: AbortSignal,
): Promise<{ intents: VideoIntent[]; errors: { id: string; error: unknown }[] }> {
  const intents: VideoIntent[] = []
  const errors: { id: string; error: unknown }[] = []
  let root: string
  try {
    root = await managedRoot(documents, false)
  } catch (error) {
    if (isMissingVideoFile(error)) return { intents, errors }
    throw error
  }
  for (const id of await readdir(root)) {
    signal.throwIfAborted()
    if (!videoName.test(id) || registered.has(id)) continue
    try {
      const intent = await readIntent(root, id)
      const media = await verifiedPath(await videoDirectory(root, id), intent.item.video.byteLength)
      for await (const _bytes of verifiedBytes(media, intent.item.video, signal)) {
        // A recovered intent requires the same full hash as the initial import.
      }
      intents.push(intent)
    } catch (error) {
      signal.throwIfAborted()
      errors.push({ id, error })
    }
  }
  return { intents, errors }
}

/**
 * Resolve an existing regular managed MP4 whose size matches the registered item.
 * @param documents - Configured document directory that owns managed media.
 * @param id - Registered video identity.
 * @param size - Length recorded by the approved import.
 * @returns Private path usable by the native opener.
 */
export async function resolveLibraryVideo(documents: string, id: LibraryItemId, size: number): Promise<string> {
  const root = await managedRoot(documents, false)
  return verifiedPath(await videoDirectory(root, id), size)
}
