/** Folder ancestry and mixed-content selection are shared by reads and mutations. */
import type { LibraryFolder, LibraryFolderId, LibraryItem, LibraryQuery } from './types.ts'

/**
 * Return the selected folder and all descendants, tolerating malformed cycles without looping.
 * @param folders - Current undeleted folder records.
 * @param id - Selected root identity.
 * @returns a detached set of included identities.
 */
export function descendantIds(folders: readonly LibraryFolder[], id: LibraryFolderId): Set<LibraryFolderId> {
  const result = new Set([id])
  let changed = true
  while (changed) {
    changed = false
    for (const folder of folders) {
      if (folder.parentId !== null && result.has(folder.parentId) && !result.has(folder.id)) {
        result.add(folder.id)
        changed = true
      }
    }
  }
  return result
}

/**
 * Match metadata by kind, descendant folder and case-insensitive title, URL, excerpt or tags.
 * @param items - Current undeleted content records.
 * @param folders - Current undeleted folder tree.
 * @param query - Omitted filters include all content; a null folder selects the root.
 * @returns newest-first metadata with stable identity ordering for equal timestamps.
 */
export function queryItems(
  items: readonly LibraryItem[],
  folders: readonly LibraryFolder[],
  query: LibraryQuery,
): LibraryItem[] {
  const keyword = query.keyword?.trim().toLocaleLowerCase()
  const included = query.folderId ? descendantIds(folders, query.folderId) : null
  return items
    .filter(
      item =>
        (query.kind === undefined || item.kind === query.kind) &&
        (query.folderId === undefined ||
          (included ? item.folderId !== null && included.has(item.folderId) : item.folderId === null)) &&
        (!keyword ||
          [item.title, item.url ?? '', item.excerpt, ...item.tags].some(value =>
            value.toLocaleLowerCase().includes(keyword),
          )),
    )
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt) || a.id.localeCompare(b.id))
}
