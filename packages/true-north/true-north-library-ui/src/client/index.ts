/** Register Library navigation, resources, retained review drafts and shared confirmation fields. */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-true-north-business-ui/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { LibraryIcon, LibraryPage, libraryItemEditor } from './LibraryPage.tsx'
import { createLibraryStore } from './store.ts'
import { libraryResourceProvider } from './resource.ts'
import { BookmarkSuggestionEditor } from './SuggestionEditor.tsx'
import { LibraryToolRow } from './ToolRow.tsx'
import { en, zh, type LibraryLocaleKey } from './locales.ts'
import type {} from '@deepseek-ai/dsh-true-north-ui/client'
import type { TrueNorthEntityTarget } from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import { resolveLibraryLocation } from './navigation.ts'
import type { LibraryActions } from './types.ts'
import type { LibraryCommandId } from '@deepseek-ai/dsh-true-north-library/types'
import { LibraryWorkbenchEditor, type LibraryWorkbenchActions } from './WorkbenchActions.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Library organization, reviewed bookmark fields and action outcomes. */ trueNorthLibrary: LibraryLocaleKey
  }
}
export const inject = ['slots', 'locale', 'resources', 'remote', 'remote.trueNorthLibrary', 'trueNorthPlugins', 'trueNorthNavigation']
/** @param ctx - Client owner of domain resources and reversible native entries. */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('trueNorthLibrary', { en, zh }), 'library: dictionaries')
  ctx.effect(() => ctx.resources.register(libraryResourceProvider(ctx)), 'library: resource')
  const t = ctx.locale.bind('trueNorthLibrary'),
    panelId = 'true-north-library' as MainPanelId,
    store = createLibraryStore()
  const read = async (target: TrueNorthEntityTarget, signal: AbortSignal) => {
    const response = await ctx.remote.trueNorthLibrary.snapshot({})
    signal.throwIfAborted()
    if (!response.ok) throw response.error
    const location = resolveLibraryLocation(response.value, target)
    return location ? { location, snapshot: response.value } : null
  }
  ctx.slots.inject('main', function* () {
    yield ctx.slots.register(
      {
        name: 'main',
        key: panelId,
        locale: 'trueNorthLibrary',
        store,
        inject: (): LibraryActions => ({
          backToPlugins: () => { ctx.trueNorthPlugins.openDirectory(panelId) },
          openBrowser: url => ctx.trueNorthNavigation.openBrowser(url),
          execute: (command, id) => ctx.remote.trueNorthLibrary.execute(command, id),
          sync: () => ctx.remote.trueNorthLibrary.syncDocuments(),
          current: () => ctx.remote.trueNorthLibrary.snapshot({}),
          document: id => ctx.remote.trueNorthLibrary.document(id),
          documentImages: (id, revision, contentHash, signal) =>
            ctx.remote.trueNorthLibrary.documentImages(id, revision, contentHash, signal),
          openDocument: (id, reveal) =>
            ctx.remote.trueNorthLibrary.openDocument(id, reveal, new AbortController().signal),
          openVideo: (id, reveal) =>
            ctx.remote.trueNorthLibrary.openVideo(id, reveal, new AbortController().signal),
        }),
      },
      LibraryPage,
    )
    yield ctx.trueNorthPlugins.register({ panelId, order: 40,
      title: () => t('title'), description: () => t('subtitle') }, LibraryIcon)
    yield ctx.trueNorthNavigation.register('library', panelId, async (target, signal) => {
      const record = await read(target, signal)
      return record ? () => { ctx.slots.rootActions(store).locate(record.location) } : null
    }, async (target, signal) => {
      const record = await read(target, signal)
      if (!record) return null
      const { location, snapshot } = record
      if (target.collection === 'folders') {
        const folder = snapshot.folders.find(item => item.id === location.folder)
        if (!folder) return null
        const parent = snapshot.folders.find(item => item.id === folder.parentId)
        return { title: folder.name, facts: parent ? [{ label: t('parentFolder'), value: parent.name }] : [] }
      }
      const row = snapshot.items.find(item => item.id === location.itemId)
      if (!row) return null
      const folder = snapshot.folders.find(current => current.id === row.folderId)
      const facts = [{ label: t('folder'), value: folder?.name ?? t('unfiled') }]
      if (row.url) facts.push({ label: t('url'), value: row.url })
      if (row.excerpt) facts.push({ label: t('excerpt'), value: row.excerpt })
      if (row.tags.length > 0) facts.push({ label: t('tags'), value: row.tags.join(', ') })
      return { title: row.title, facts }
    })
  })
  const workbenchStore = createLibraryStore()
  ctx.slots.inject('trueNorth.workbench.recordActions', () => ctx.slots.register({
    name: 'trueNorth.workbench.recordActions', key: 'library', locale: 'trueNorthLibrary', store: workbenchStore,
    inject: (): LibraryWorkbenchActions => ({
      execute: (command, id) => ctx.remote.trueNorthLibrary.execute(command, id),
      readEditor: async (target, signal) => {
        const record = await read(target, signal)
        if (!record) return null
        const { location, snapshot } = record
        if (target.collection === 'folders') {
          const folder = snapshot.folders.find(value => value.id === location.folder)
          return folder ? {
            kind: 'folder', id: brandString<LibraryCommandId>(randomUUID()),
            record: folder, name: folder.name, parentId: folder.parentId,
          } : null
        }
        const item = snapshot.items.find(row => row.id === location.itemId)
        return item ? libraryItemEditor(item) : null
      },
    }),
  }, LibraryWorkbenchEditor))
  ctx.slots.inject('business.suggestion.editor', () =>
    ctx.slots.register(
      { name: 'business.suggestion.editor', key: 'library.create-bookmark', locale: 'trueNorthLibrary' },
      BookmarkSuggestionEditor,
    ),
  )
  ctx.slots.inject('tool.call.toolview', function* () {
    for (const key of ['read_library', 'suggest_bookmark'])
      yield ctx.slots.register({ name: 'tool.call.toolview', key, locale: 'trueNorthLibrary' }, LibraryToolRow)
  })
}
