/** Pure command builders, editor factories, and retry-safe submission for Library forms. */
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import type * as T from '@deepseek-ai/dsh-true-north-library/types'
import type { LibraryActions } from './types.ts'
import type { LibraryEditor, LibraryStoreProps } from './store.ts'

/**
 * Identify one reviewed Library write across retries.
 * @returns A new command ID for the initial submission and its retries.
 */
export function libraryCommandId(): T.LibraryCommandId {
  return randomUUID() as T.LibraryCommandId
}

/**
 * Create a bookmark editor draft prefilled from an existing record or target folder.
 * @param record - Existing bookmark to edit, or null to create a new bookmark.
 * @param folderId - Default destination folder when creating a bookmark.
 * @returns Draft editor carrying a fresh command identity.
 */
export function bookmarkEditor(record: T.LibraryItem | null, folderId: T.LibraryFolderId | null): LibraryEditor {
  return {
    kind: 'bookmark',
    id: libraryCommandId(),
    record,
    title: record?.title ?? '',
    url: record?.url ?? '',
    excerpt: record?.excerpt ?? '',
    tags: record?.tags.join(', ') ?? '',
    folderId: record?.folderId ?? folderId,
  }
}

/**
 * Prepare the normal revision-bound Library editor for a committed item.
 * @param item - Record from the current Library snapshot.
 * @returns Editable fields and a fresh command identity.
 */
export function libraryItemEditor(item: T.LibraryItem): LibraryEditor {
  return item.kind === 'bookmark'
    ? bookmarkEditor(item, item.folderId)
    : { kind: 'rename', id: libraryCommandId(), record: item, title: item.title }
}

/**
 * Convert committed Library items into revision-pinned batch selection descriptors.
 * @param items - Selected records from the current snapshot.
 * @returns Selection entries carrying id, kind, and expectedRevision.
 */
export function selection(items: readonly T.LibraryItem[]): T.LibrarySelection[] {
  return items.map(item => ({ id: item.id, kind: item.kind, expectedRevision: item.revision }))
}

/**
 * Translate a reviewed editor draft into its exact Library mutation command.
 * @param editor - Current reviewed Library editor state.
 * @returns Executable command preserving expected revisions.
 */
export function command(editor: LibraryEditor): T.LibraryCommand {
  switch (editor.kind) {
    case 'bookmark':
      return editor.record
        ? {
          kind: 'updateBookmark',
          id: editor.record.id,
          expectedRevision: editor.record.revision,
          input: {
            title: editor.title,
            url: editor.url,
            excerpt: editor.excerpt,
            tags: editor.tags
              .split(/[,，]/u)
              .map(value => value.trim())
              .filter(Boolean),
            folderId: editor.folderId,
          },
        }
        : { kind: 'saveUrlBookmark', title: editor.title, url: editor.url, folderId: editor.folderId }
    case 'linkDocument': {
      const selected = editor.documents.find(value => value.id === editor.documentId)
      return {
        kind: 'linkDocument',
        id: editor.record.id,
        expectedRevision: editor.record.revision,
        document: selected ? { id: selected.id, expectedRevision: selected.revision } : null,
      }
    }
    case 'folder':
      return editor.record
        ? {
          kind: 'updateFolder',
          id: editor.record.id,
          expectedRevision: editor.record.revision,
          name: editor.name,
          parentId: editor.parentId,
        }
        : { kind: 'createFolder', name: editor.name, parentId: editor.parentId }
    case 'rename':
      return {
        kind: editor.record.kind === 'video' ? 'renameVideo' : 'renameDocument',
        id: editor.record.id,
        expectedRevision: editor.record.revision,
        title: editor.title,
      }
    case 'move':
      return { kind: 'batch', items: editor.selection, action: 'move', folderId: editor.folderId }
    case 'delete':
      return { kind: 'batch', items: editor.selection, action: 'delete' }
    case 'deleteFolder':
      return { kind: 'deleteFolder', id: editor.record.id, expectedRevision: editor.record.revision }
    default:
      return assertNever(editor)
  }
}

/**
 * Submit the reviewed Library editor, retaining exact input when the outcome is unknown.
 * @param editor - Current reviewed form.
 * @param pending - Previously submitted command, if the outcome is unknown.
 * @param actions - Actions of the store that owns the form.
 * @param execute - The Library mutation callback.
 * @returns Whether Library acknowledged the mutation.
 */
export async function submitLibraryEditor(
  editor: LibraryEditor,
  pending: { id: T.LibraryCommandId; command: T.LibraryCommand } | null,
  actions: LibraryStoreProps['actions'],
  execute: LibraryActions['execute'],
): Promise<boolean> {
  const submitted = pending ?? { id: editor.id, command: command(editor) }
  actions.submit(submitted)
  try {
    const response = await execute(submitted.command, submitted.id)
    if (!response.ok) {
      actions.failed(submitted.id, 'unknown', true)
      return false
    }
    const result = response.value
    switch (result.status) {
      case 'applied':
      case 'noop':
        actions.committed(
          submitted.id,
          result.status === 'noop' && submitted.command.kind === 'saveUrlBookmark' ? 'existing' : 'saved',
        )
        return true
      case 'conflict':
        actions.failed(submitted.id, 'conflict', false)
        return false
      case 'notFound':
        actions.failed(submitted.id, 'notFound', false)
        return false
      case 'rejected':
        actions.failed(submitted.id, result.code, false)
        return false
      default:
        return assertNever(result)
    }
  } catch (_error) {
    actions.failed(submitted.id, 'unknown', true)
    return false
  }
}

/**
 * Flatten nested Library folders into indented select options in depth-first order.
 * @param folders - Committed folder records.
 * @param parentId - Current parent folder being expanded.
 * @param prefix - Visual indentation prefix.
 * @returns Ordered `{ id, label }` folder options.
 */
export function folderOptions(
  folders: readonly T.LibraryFolder[],
  parentId: T.LibraryFolderId | null = null,
  prefix = '',
): { id: T.LibraryFolderId; label: string }[] {
  return folders
    .filter(folder => folder.parentId === parentId)
    .flatMap(folder => [
      { id: folder.id, label: prefix + folder.name },
      ...folderOptions(folders, folder.id, prefix + '— '),
    ])
}
