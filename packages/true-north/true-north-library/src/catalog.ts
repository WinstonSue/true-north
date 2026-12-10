/** Discover user-added Markdown within the configured document directory without following symlinks. */
import { constants } from 'node:fs'
import { open, readdir, realpath, stat } from 'node:fs/promises'
import { dirname, extname, isAbsolute, join, relative, sep } from 'node:path'

/** A detached file header used only when its canonical path has never been registered. */
export interface CatalogDocument {
  markdownPath: string
  articleDir: string
  title: string
  url: string | null
  savedAt: string
}
/**
 * Resolve an existing Markdown file inside the configured document root.
 * @param root - Absolute configured document directory.
 * @param path - Stored managed path, never supplied directly over the remote API.
 * @returns canonical regular Markdown path; missing or escaped paths reject.
 */
export async function resolveLibraryMarkdown(root: string, path: string): Promise<string> {
  const [directory, file] = await Promise.all([realpath(root), realpath(path)])
  const segment = relative(directory, file)
  if (
    !segment ||
    segment === '..' ||
    segment.startsWith(`..${sep}`) ||
    isAbsolute(segment) ||
    extname(file).toLowerCase() !== '.md' ||
    !(await stat(file)).isFile()
  )
    throw new Error('The document is outside the configured Library directory or is not a regular Markdown file')
  return file
}
/**
 * Read bounded headers while leaving each damaged file isolated from the remaining catalog.
 * @param root - Existing absolute document directory; directory symlinks are never traversed.
 * @param managed - Paths already owned by durable capture intents, including missing artifacts.
 * @returns readable files and explicit per-path failures for visible indexing diagnostics.
 */
export async function catalogDocuments(
  root: string,
  managed: Set<string>,
): Promise<{ documents: CatalogDocument[]; failures: { path: string; error: unknown }[] }> {
  const documents: CatalogDocument[] = [],
    failures: { path: string; error: unknown }[] = []
  const walk = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) {
        try {
          await walk(path)
        } catch (error) {
          failures.push({ path, error })
        }
        continue
      }
      if (!entry.isFile() || extname(path).toLowerCase() !== '.md' || managed.has(path)) continue
      try {
        const canonical = await resolveLibraryMarkdown(root, path)
        if (managed.has(canonical)) continue
        const file = await open(canonical, constants.O_RDONLY | constants.O_NOFOLLOW)
        let head: string, savedAt: string
        try {
          const buffer = Buffer.alloc(8192),
            { bytesRead } = await file.read(buffer, 0, buffer.length, 0),
            metadata = await file.stat()
          head = buffer.subarray(0, bytesRead).toString('utf8')
          const timestamp = /-(\d{13})$/u.exec(directory)?.[1]
          savedAt = timestamp ? new Date(Number(timestamp)).toISOString() : metadata.mtime.toISOString()
        } finally {
          await file.close()
        }
        documents.push({
          markdownPath: canonical,
          articleDir: dirname(canonical),
          title: /^#\s+(.+)$/mu.exec(head)?.[1]?.trim() || entry.name.slice(0, -extname(entry.name).length),
          url: /(?:链接|Source)[：:]\s*(https?:\/\/\S+)/u.exec(head)?.[1] ?? null,
          savedAt,
        })
      } catch (error) {
        failures.push({ path, error })
      }
    }
  }
  await walk(root)
  return { documents, failures }
}
