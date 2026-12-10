/** Exact live resource resolution and view changes preserve unresolved reviewed commands. */
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it } from 'vitest'
import type { TrueNorthEntityId, TrueNorthEntityTarget } from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import type {
  LibraryCommandId,
  LibraryFolderId,
  LibraryItemId,
  LibrarySnapshot,
} from '@deepseek-ai/dsh-true-north-library/types'
import { resolveLibraryLocation } from '../src/client/navigation.ts'
import { createLibraryStore } from '../src/client/store.ts'

const snapshot: LibrarySnapshot = {
  folders: [
    {
      id: brandString<LibraryFolderId>('folder'),
      name: 'Folder',
      parentId: null,
      revision: 1,
      createdAt: '',
      updatedAt: '',
    },
  ],
  items: [
    {
      id: brandString<LibraryItemId>('bookmark'),
      kind: 'bookmark',
      title: 'Bookmark',
      revision: 1,
      createdAt: '',
      updatedAt: '',
      folderId: null,
      url: 'https://example.com/',
      excerpt: '',
      tags: [],
      savedAt: '',
      markdownPath: null,
      articleDir: null,
      fileStatus: 'pending',
      author: null,
      publishedTime: null,
    },
  ],
  documentSync: 'ready',
  limits: {
    maxBatchItems: 10,
    maxDocumentBytes: 4096,
    maxCaptureBytes: 16384,
    maxCaptureAssets: 10,
    canOpenDocuments: false,
  },
}
function target(collection: string, id: string): TrueNorthEntityTarget {
  return { namespace: 'library', collection, id: brandString<TrueNorthEntityId>(id) }
}
it('resolves only current exact folder, collection and personal library identities', () => {
  expect(resolveLibraryLocation(snapshot, target('folders', 'folder'))).toEqual({
    folder: 'folder',
    kind: 'all',
    itemId: null,
  })
  expect(resolveLibraryLocation(snapshot, target('bookmarks', 'bookmark'))).toEqual({
    folder: 'all',
    kind: 'bookmark',
    itemId: 'bookmark',
  })
  expect(resolveLibraryLocation(snapshot, target('documents', 'bookmark'))).toBeNull()
  expect(resolveLibraryLocation(snapshot, target('bookmarks', 'deleted'))).toBeNull()
  expect(resolveLibraryLocation(snapshot, target('folders', 'deleted'))).toBeNull()
  expect(resolveLibraryLocation(snapshot, target('documents', 'folder'))).toBeNull()
  expect(resolveLibraryLocation(snapshot, target('bookmarks', 'folder'))).toBeNull()
  expect(resolveLibraryLocation(snapshot, target('library', 'personal'))).toEqual({
    folder: 'all',
    kind: 'all',
    itemId: null,
  })
  expect(resolveLibraryLocation(snapshot, { ...target('folders', 'folder'), namespace: 'expense' })).toBeNull()
})
it('keeps the submitted command and form when navigation locates another current resource', () => {
  const store = createLibraryStore().create(),
    id = brandString<LibraryCommandId>('pending'),
    command = { kind: 'saveUrlBookmark' as const, url: 'https://example.com/reviewed' }
  store.actions.open({
    kind: 'bookmark',
    id,
    record: null,
    title: 'Reviewed',
    url: command.url,
    excerpt: '',
    tags: '',
    folderId: null,
  })
  store.actions.submit({ id, command })
  store.actions.failed(id, 'unknown', true)
  const editor = store.getSnapshot().editor
  store.actions.locate({ folder: snapshot.folders[0]!.id, kind: 'all', itemId: null })
  expect(store.getSnapshot()).toMatchObject({ folder: 'folder', pending: { id, command }, editor, notice: 'unknown' })
})
