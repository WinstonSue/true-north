/** Current Library entity resolution prepares view-only navigation without changing reviewed commands. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type {
  LibraryFolderId,
  LibraryItemId,
  LibraryKind,
  LibrarySnapshot,
} from '@deepseek-ai/dsh-true-north-library/types'
import type { TrueNorthEntityTarget } from '@deepseek-ai/dsh-true-north-ui/client/navigation'

/** A located row or folder; no selection grants mutation authority. */
export interface LibraryLocation {
  folder: 'all' | LibraryFolderId
  kind: 'all' | LibraryKind
  itemId: LibraryItemId | null
}
/**
 * Resolve exact live kinds and identifiers from a fresh snapshot.
 * @param snapshot - Current unfiltered Library state.
 * @param target - Parsed user-selected resource address.
 * @returns a view-only location or absence for a missing or mismatched entity.
 */
export function resolveLibraryLocation(
  snapshot: LibrarySnapshot,
  target: TrueNorthEntityTarget,
): LibraryLocation | null {
  if (target.namespace !== 'library') return null
  if (target.collection === 'library' && target.id === 'personal') return { folder: 'all', kind: 'all', itemId: null }
  if (target.collection === 'folders') {
    const id = brandString<LibraryFolderId>(target.id)
    return snapshot.folders.some(folder => folder.id === id) ? { folder: id, kind: 'all', itemId: null } : null
  }
  const kind = target.collection === 'bookmarks' ? 'bookmark' : target.collection === 'documents' ? 'document'
    : target.collection === 'videos' ? 'video' : null
  if (!kind) return null
  const id = brandString<LibraryItemId>(target.id)
  return snapshot.items.some(item => item.id === id && item.kind === kind)
    ? { folder: 'all', kind, itemId: id }
    : null
}
