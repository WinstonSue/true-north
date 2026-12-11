/** Native library organization and explicit, versioned user review forms. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import {
  Button,
  Checkbox,
  DesignSelect,
  EmptyState,
  IconFolderOpenOutlineRegular,
  IconPlusOutlineRegular,
  IconRefreshOutlineRegular,
  IconSearchOutlineRegular,
  InlineNotice,
  Input,
  ListSkeleton,
  Modal,
  PanelHeader,
  Tag,
  Textarea,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type * as T from '@deepseek-ai/dsh-true-north-library/types'
import type { LibraryActions } from './types.ts'
import type { LibraryEditor, LibraryStoreProps } from './store.ts'
import type { LibraryLocaleKey } from './locales.ts'
import css from './LibraryPage.module.css'
import { DocumentPreview } from './DocumentPreview.tsx'

type Text = PropsLocale<'trueNorthLibrary'>['t']
type Props = PropsRuntime<'main'> & PropsRenderFactories & PropsLocale<'trueNorthLibrary'> & InjectFace<LibraryActions> & LibraryStoreProps
const kindLabels = { all: 'all', bookmark: 'bookmarks', document: 'documents', video: 'videos' } as const
const identity = () => randomUUID() as T.LibraryCommandId
function bookmarkEditor(record: T.LibraryItem | null, folderId: T.LibraryFolderId | null): LibraryEditor {
  return {
    kind: 'bookmark',
    id: identity(),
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
    : { kind: 'rename', id: identity(), record: item, title: item.title }
}

function selection(items: readonly T.LibraryItem[]): T.LibrarySelection[] {
  return items.map(item => ({ id: item.id, kind: item.kind, expectedRevision: item.revision }))
}
function command(editor: LibraryEditor): T.LibraryCommand {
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

function folderOptions(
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
function FolderField({
  folders,
  value,
  change,
  t,
  labelKey,
}: {
  folders: readonly T.LibraryFolder[]
  value: T.LibraryFolderId | null
  change: (value: T.LibraryFolderId | null) => void
  t: Text
  labelKey: LibraryLocaleKey
}) {
  const options = [
    { value: '', label: t('unfiled') },
    ...(value && !folders.some(folder => folder.id === value) ? [{ value, label: t('folderMissing') }] : []),
    ...folderOptions(folders).map(folder => ({ value: folder.id, label: folder.label })),
  ]
  return (
    <label>
      {t(labelKey)}
      <DesignSelect
        aria-label={t(labelKey)}
        showSearch
        value={value ?? ''}
        options={options}
        onChange={(next) => {
          change(next ? (next as T.LibraryFolderId) : null)
        }}
      />
    </label>
  )
}

/**
 * Render the same editable Library fields in its main page and Workbench record.
 * @param props - Reviewed draft, current folder choices and localized field labels.
 * @returns The fields for a bookmark, managed file, or folder.
 */
export function LibraryRecordFields({ editor, t, folders, change }: {
  editor: Extract<LibraryEditor, { kind: 'bookmark' | 'rename' | 'folder' }>
  t: Text
  folders: readonly T.LibraryFolder[]
  change: (editor: LibraryEditor) => void
}) {
  if (editor.kind === 'rename') return (
    <label>
      {t('titleLabel')}
      <Input required maxLength={255} value={editor.title}
        onChange={(event) => { change({ ...editor, title: event.target.value }) }} />
    </label>
  )
  if (editor.kind === 'folder') return <>
    <label>
      {t('folderName')}
      <Input required maxLength={255} value={editor.name}
        onChange={(event) => { change({ ...editor, name: event.target.value }) }} />
    </label>
    <FolderField folders={folders} value={editor.parentId}
      change={(parentId) => { change({ ...editor, parentId }) }} t={t} labelKey="parentFolder" />
  </>
  return <>
    <p className={css.help}>{t(editor.record ? 'edit' : 'addHelp')}</p>
    <label>
      {t('url')}
      <Input type="url" required value={editor.url}
        onChange={(event) => { change({ ...editor, url: event.target.value }) }} />
    </label>
    <label>
      {t(editor.record ? 'titleLabel' : 'titleOptional')}
      <Input maxLength={255} value={editor.title}
        onChange={(event) => { change({ ...editor, title: event.target.value }) }} />
    </label>
    {editor.record && <>
      <label>
        {t('excerpt')}
        <Textarea value={editor.excerpt}
          onChange={(event) => { change({ ...editor, excerpt: event.target.value }) }} />
      </label>
      <label>
        {t('tags')}
        <Input value={editor.tags}
          onChange={(event) => { change({ ...editor, tags: event.target.value }) }} />
      </label>
    </>}
    <FolderField folders={folders} value={editor.folderId}
      change={(folderId) => { change({ ...editor, folderId }) }} t={t} labelKey="folder" />
  </>
}

function FolderTree({
  folders,
  parentId = null,
  choose,
  selected,
}: {
  folders: readonly T.LibraryFolder[]
  parentId?: T.LibraryFolderId | null
  choose: (id: T.LibraryFolderId) => void
  selected: string
}) {
  return (
    <ul className={css.folderTree}>
      {folders
        .filter(folder => folder.parentId === parentId)
        .map(folder => (
          <li key={folder.id}>
            <Button
              variant="ghost"
              aria-current={selected === folder.id ? 'page' : undefined}
              onClick={() => {
                choose(folder.id)
              }}
            >
              {folder.name}
            </Button>
            <FolderTree folders={folders} parentId={folder.id} choose={choose} selected={selected} />
          </li>
        ))}
    </ul>
  )
}
/** @param props - Existing sidebar icon dimensions. @returns the native folder glyph. */
export function LibraryIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconFolderOpenOutlineRegular size={size} />
}

/**
 * Show committed library metadata and retain exact reviewed commands across remounts or uncertain replies.
 * @param props - Framework resources, renderer-owned drafts, localized text and injected domain callbacks.
 * @returns native organization, review and document-reading controls.
 */
export function LibraryPage(props: Props) {
  const { t, actions } = props,
    state = props.useStore(value => value)
  const [syncing, setSyncing] = useState(false),
    [opening, setOpening] = useState(false)
  const [syncProblem, setSyncProblem] = useState<LibraryLocaleKey | null>(null)
  const lifetime = useRef<AbortController | null>(null),
    syncRequest = useRef<AbortSignal | null>(null),
    syncPending = useRef<AbortSignal | null>(null)
  const [preview, setPreview] = useState<Extract<T.LibraryDocumentContent, { status: 'ready' }> | null>(null)
  const params = new URLSearchParams({
    folder: state.folder,
    kind: state.kind,
    q: state.keyword,
    refresh: String(state.refresh),
  })
  const resource = props.useResource<'true-north-library'>(`dsh-resource://true-north-library/snapshot?${params}`),
    data = resource.value
  const selectedFolder = data?.folders.find(folder => folder.id === state.folder)
  const activeFolder = state.folder === 'all' || state.folder === 'unfiled' ? null : state.folder
  const labels = useMemo(
    () => ({ code: { copyLabel: t('copy'), copiedLabel: t('copied') }, footnotes: t('footnotes') }),
    [t],
  )
  const filter = (value: Partial<Pick<typeof state, 'folder' | 'kind' | 'keyword'>>): void => {
    actions.filter({ folder: state.folder, kind: state.kind, keyword: state.keyword, ...value })
  }
  const save = async (): Promise<void> => {
    const editor = state.editor
    if (!editor || state.busy || (editor.kind === 'linkDocument' && !editor.ready)) return
    await submitLibraryEditor(editor, state.pending, actions, props.execute)
  }
  const link = async (record: T.LibraryItem): Promise<void> => {
    const draft: Extract<LibraryEditor, { kind: 'linkDocument' }> = {
      kind: 'linkDocument',
      id: identity(),
      record,
      documents: [],
      documentId: null,
      ready: false,
    }
    actions.open(draft)
    try {
      const response = await props.current()
      if (!response.ok) {
        actions.notice('loadFailed')
        return
      }
      const documents = response.value.items.filter(value => value.kind === 'document')
      actions.edit({
        ...draft,
        documents,
        documentId: documents.find(value => value.markdownPath === record.markdownPath)?.id ?? null,
        ready: true,
      })
    } catch (_error) {
      actions.notice('loadFailed')
    }
  }
  const reload = async (): Promise<void> => {
    if (!state.editor || state.pending || state.busy) return
    let response: Awaited<ReturnType<LibraryActions['current']>>
    try {
      response = await props.current()
    } catch (_error) {
      actions.notice('loadFailed')
      return
    }
    if (!response.ok) {
      actions.notice('loadFailed')
      return
    }
    const editor = state.editor,
      current = response.value
    switch (editor.kind) {
      case 'linkDocument': {
        const record = current.items.find(value => value.id === editor.record.id && value.kind === 'bookmark')
        if (!record) {
          actions.notice('notFound')
          return
        }
        const documents = current.items.filter(value => value.kind === 'document')
        actions.open({
          kind: 'linkDocument',
          id: identity(),
          record,
          documents,
          documentId: documents.find(value => value.markdownPath === record.markdownPath)?.id ?? null,
          ready: true,
        })
        break
      }
      case 'bookmark':
      case 'rename': {
        const item = current.items.find(value => value.id === editor.record?.id)
        if (!item) {
          actions.notice('notFound')
          return
        }
        actions.open(
          editor.kind === 'bookmark'
            ? bookmarkEditor(item, item.folderId)
            : { kind: 'rename', id: identity(), record: item, title: item.title },
        )
        break
      }
      case 'folder':
      case 'deleteFolder': {
        const folder = current.folders.find(value => value.id === editor.record?.id)
        if (!folder) {
          actions.notice('notFound')
          return
        }
        actions.open(
          editor.kind === 'folder'
            ? { kind: 'folder', id: identity(), record: folder, name: folder.name, parentId: folder.parentId }
            : { kind: 'deleteFolder', id: identity(), record: folder },
        )
        break
      }
      case 'move':
      case 'delete': {
        const items = editor.selection.map(entry => current.items.find(value => value.id === entry.id))
        if (items.some(item => !item)) {
          actions.notice('notFound')
          return
        }
        actions.open({
          ...editor,
          id: identity(),
          selection: selection(items.filter((item): item is T.LibraryItem => item !== undefined)),
        })
        break
      }
      default:
        assertNever(editor)
    }
  }
  const refresh = useCallback(async (): Promise<void> => {
    const signal = lifetime.current?.signal
    if (!signal) return
    if (syncRequest.current && !syncRequest.current.aborted) {
      syncPending.current = signal
      return
    }
    syncRequest.current = signal
    setSyncing(true)
    try {
      const result = await props.sync()
      if (signal.aborted) return
      setSyncProblem(
        !result.ok
          ? 'loadFailed'
          : result.value.skipped
            ? 'documentIndexFailed'
            : result.value.missing
              ? 'incompleteCapture'
              : null,
      )
      actions.refresh()
    } catch (_error) {
      if (!signal.aborted) setSyncProblem('loadFailed')
    } finally {
      if (syncRequest.current === signal) {
        syncRequest.current = null
        if (!signal.aborted) {
          setSyncing(false)
          if (syncPending.current === signal) {
            syncPending.current = null
            void refresh()
          }
        }
      }
    }
  }, [actions, props.sync])
  useEffect(() => {
    const owner = new AbortController()
    lifetime.current = owner
    const focus = (): void => {
      void refresh()
    }
    window.addEventListener('focus', focus)
    void refresh()
    return () => {
      owner.abort()
      window.removeEventListener('focus', focus)
      if (syncPending.current === owner.signal) syncPending.current = null
      if (lifetime.current === owner) lifetime.current = null
    }
  }, [refresh])
  const openArtifact = async (item: T.LibraryItem, reveal: boolean): Promise<void> => {
    if (opening) return
    setOpening(true)
    const video = item.kind === 'video'
    const failure = video ? 'videoFailed' : 'documentFailed'
    try {
      const result = await (video ? props.openVideo : props.openDocument)(item.id, reveal)
      if (!result.ok) actions.notice(failure)
      else if (result.value.status === 'unavailable')
        actions.notice(
          result.value.reason === 'unsupported'
            ? 'unsupported'
            : result.value.reason === 'missing'
              ? 'missing'
              : 'notFound',
        )
    } catch (_error) {
      actions.notice(failure)
    } finally {
      setOpening(false)
    }
  }
  const readDocument = async (item: T.LibraryItem): Promise<void> => {
    if (opening) return
    setOpening(true)
    try {
      const result = await props.document(item.id)
      if (!result.ok) actions.notice('documentFailed')
      else if (result.value.status === 'ready') setPreview(result.value)
      else
        actions.notice(
          result.value.status === 'notFound'
            ? 'notFound'
            : result.value.reason === 'missing'
              ? 'missing'
              : result.value.reason === 'tooLarge'
                ? 'tooLarge'
                : 'documentFailed',
        )
    } catch (_error) {
      actions.notice('documentFailed')
    } finally {
      setOpening(false)
    }
  }
  const editor = state.editor,
    locked = state.busy || state.pending !== null
  const locatedRef = useCallback(
    (element: HTMLElement | null): void => {
      if (element && !state.editor) {
        element.scrollIntoView({ block: 'nearest' })
        element.focus({ preventScroll: true })
      }
    },
    [state.located, state.editor],
  )
  const editorTitleKey: LibraryLocaleKey =
    editor?.kind === 'linkDocument'
      ? 'linkDocument'
      : editor?.kind === 'bookmark'
        ? editor.record
          ? 'edit'
          : 'add'
        : editor?.kind === 'folder'
          ? editor.record
            ? 'editFolder'
            : 'newFolder'
          : editor?.kind === 'rename'
            ? 'rename'
            : editor?.kind === 'move'
              ? 'moveSelected'
              : editor?.kind === 'deleteFolder'
                ? 'deleteFolder'
                : 'deleteTitle'
  const isDelete = editor?.kind === 'delete' || editor?.kind === 'deleteFolder'
  return (
    <section className={css.page}>
      <PanelHeader
        back={props.renderFactorySlot('trueNorth.plugins.back', { onBack: props.backToPlugins })}
        title={t('title')}
        actions={(
          <>
            <Button
              size="sm"
              variant="outline"
              className={css.headerAction}
              icon={<IconRefreshOutlineRegular size={13} />}
              disabled={syncing}
              onClick={() => {
                void refresh()
              }}
            >
              {t('refresh')}
            </Button>
            <Button
              size="sm"
              variant="primary"
              className={css.headerAction}
              icon={<IconPlusOutlineRegular size={13} />}
              disabled={state.pending !== null}
              onClick={() => {
                actions.open(bookmarkEditor(null, activeFolder))
              }}
            >
              {t('add')}
            </Button>
          </>
        )}
      />
      <div className={css.notices}>
        {resource.status === 'failed' && <InlineNotice tone="danger">{t('loadFailed')}</InlineNotice>}
        {syncProblem && <InlineNotice tone="warning">{t(syncProblem)}</InlineNotice>}
        {!syncProblem && data?.documentSync === 'failed' && (
          <InlineNotice tone="warning">{t('documentIndexFailed')}</InlineNotice>
        )}
        {data && activeFolder && !selectedFolder && (
          <InlineNotice
            tone="warning"
            action={(
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  filter({ folder: 'all' })
                }}
              >
                {t('all')}
              </Button>
            )}
          >
            {t('folderMissing')}
          </InlineNotice>
        )}
        {!editor && state.notice && (
          <InlineNotice
            tone={state.notice === 'saved' || state.notice === 'existing' ? 'success' : 'danger'}
            role={state.notice === 'saved' || state.notice === 'existing' ? 'status' : 'alert'}
          >
            {t(state.notice)}
          </InlineNotice>
        )}
      </div>
      <div className={css.body}>
        <nav className={css.folders} aria-label={t('folders')}>
          <Button
            size="sm"
            variant="outline"
            className={css.newFolderButton}
            icon={<IconPlusOutlineRegular size={13} />}
            disabled={state.pending !== null}
            onClick={() => {
              actions.open({ kind: 'folder', id: identity(), record: null, name: '', parentId: activeFolder })
            }}
          >
            {t('newFolder')}
          </Button>
          <Button
            variant="ghost"
            aria-current={state.folder === 'all' ? 'page' : undefined}
            onClick={() => {
              filter({ folder: 'all' })
            }}
          >
            {t('all')}
          </Button>
          <Button
            variant="ghost"
            aria-current={state.folder === 'unfiled' ? 'page' : undefined}
            onClick={() => {
              filter({ folder: 'unfiled' })
            }}
          >
            {t('unfiled')}
          </Button>
          <FolderTree
            folders={data?.folders ?? []}
            selected={state.folder}
            choose={(id) => {
              filter({ folder: id })
            }}
          />
          {selectedFolder && (
            <div className={css.folderActions}>
              <Button
                size="sm"
                variant="outline"
                disabled={state.pending !== null}
                onClick={() => {
                  actions.open({
                    kind: 'folder',
                    id: identity(),
                    record: selectedFolder,
                    name: selectedFolder.name,
                    parentId: selectedFolder.parentId,
                  })
                }}
              >
                {t('editFolder')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                tone="danger"
                disabled={state.pending !== null}
                onClick={() => {
                  actions.open({ kind: 'deleteFolder', id: identity(), record: selectedFolder })
                }}
              >
                {t('deleteFolder')}
              </Button>
            </div>
          )}
        </nav>
        <div className={css.content}>
          <div className={css.contentInner}>
            <div className={css.filters}>
              <div className={css.searchRow}>
                <div className={css.searchField}>
                  <Input
                    icon={<IconSearchOutlineRegular size={14} />}
                    aria-label={t('search')}
                    placeholder={t('search')}
                    value={state.keyword}
                    onChange={(event) => {
                      filter({ keyword: event.target.value })
                    }}
                  />
                </div>
                <div className={css.actions}>
                  <Checkbox
                    label={t('selectAll')}
                    checked={
                      !!data?.items.length &&
                      data.items.every(item => state.selection.some(entry => entry.id === item.id))
                    }
                    onChange={(checked) => {
                      actions.select(checked ? selection(data?.items ?? []) : [])
                    }}
                  />
                  {!!state.selection.length && (
                    <>
                      <span className={css.selectionCount}>
                        {t('selected')} {state.selection.length}
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={locked}
                        onClick={() => {
                          actions.open({ kind: 'move', id: identity(), selection: state.selection, folderId: null })
                        }}
                      >
                        {t('moveSelected')}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        tone="danger"
                        disabled={locked}
                        onClick={() => {
                          actions.open({ kind: 'delete', id: identity(), selection: state.selection })
                        }}
                      >
                        {t('deleteSelected')}
                      </Button>
                    </>
                  )}
                </div>
              </div>
              <div className={css.viewTabs}>
                {(['all', 'bookmark', 'document', 'video'] as const).map(kind => (
                  <button
                    key={kind}
                    type="button"
                    className={css.viewTab}
                    aria-pressed={state.kind === kind}
                    onClick={() => {
                      filter({ kind })
                    }}
                  >
                    {t(kindLabels[kind])}
                  </button>
                ))}
              </div>
            </div>
            {!data && resource.status !== 'failed' ? (
              <ListSkeleton label={t('loading')} />
            ) : data && !data.items.length ? (
              <EmptyState icon={<IconFolderOpenOutlineRegular size={22} />} title={t('empty')} />
            ) : (
              <div className={css.rows}>
                {data?.items.map(item => (
                  <article
                    className={css.row}
                    key={item.id}
                    aria-current={state.located === item.id ? true : undefined}
                    tabIndex={-1}
                    ref={state.located === item.id ? locatedRef : undefined}
                  >
                    <div className={css.itemInfo}>
                      <h2>
                        <Checkbox
                          label={item.title}
                          checked={state.selection.some(entry => entry.id === item.id)}
                          onChange={(checked) => {
                            actions.select(
                              checked
                                ? [...state.selection.filter(entry => entry.id !== item.id), ...selection([item])]
                                : state.selection.filter(entry => entry.id !== item.id),
                            )
                          }}
                        />
                      </h2>
                      <div className={css.metadata}>
                        <Tag tone={item.kind === 'bookmark' ? 'info' : item.kind === 'video' ? 'warning' : 'neutral'}>
                          {t(kindLabels[item.kind])}
                        </Tag>
                        <span>{item.savedAt.slice(0, 10)}</span>
                        {item.fileStatus === 'missing' || item.fileStatus === 'unreadable' ? (
                          <Tag tone="danger">{t('missing')}</Tag>
                        ) : (
                          item.kind === 'bookmark' && !item.markdownPath && <Tag tone="warning">{t('pending')}</Tag>
                        )}
                      </div>
                      {item.url && <p className={css.urlText}>{item.url}</p>}
                      {item.excerpt && <p>{item.excerpt}</p>}
                      {!!item.tags.length && <p className={css.tagsText}>{item.tags.join(' · ')}</p>}
                    </div>
                    <div className={css.actions}>
                      {item.url && (
                        <Button size="sm" variant="outline" onClick={() => {
                          if (item.url && !props.openBrowser(item.url)) actions.notice('browserUnavailable')
                        }}>
                          {t('openUrl')}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={locked}
                        onClick={() => {
                          actions.open(libraryItemEditor(item))
                        }}
                      >
                        {t(item.kind === 'bookmark' ? 'edit' : 'rename')}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={locked}
                        onClick={() => {
                          actions.open({
                            kind: 'move',
                            id: identity(),
                            selection: selection([item]),
                            folderId: item.folderId,
                          })
                        }}
                      >
                        {t('move')}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        tone="danger"
                        disabled={locked}
                        onClick={() => {
                          actions.open({ kind: 'delete', id: identity(), selection: selection([item]) })
                        }}
                      >
                        {t('delete')}
                      </Button>
                      {item.kind === 'bookmark' && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={locked}
                          onClick={() => {
                            void link(item)
                          }}
                        >
                          {t('linkDocument')}
                        </Button>
                      )}
                      {item.markdownPath && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={opening}
                          onClick={() => { void readDocument(item) }}
                        >
                          {t('preview')}
                        </Button>
                      )}
                      {(item.markdownPath || item.kind === 'video') && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={opening || !data.limits.canOpenDocuments}
                            onClick={() => {
                              void openArtifact(item, false)
                            }}
                          >
                            {t(item.kind === 'video' ? 'openVideo' : 'openDocument')}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={opening || !data.limits.canOpenDocuments}
                            onClick={() => {
                              void openArtifact(item, true)
                            }}
                          >
                            {t('reveal')}
                          </Button>
                        </>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
      {editor && (
        <Modal
          open
          {...(isDelete ? { tone: 'warning' as const } : {})}
          title={t(editorTitleKey)}
          closeLabel={t('close')}
          onClose={() => {
            actions.close()
          }}
          className={css.dialog ?? ''}
          contentClassName={css.dialogContent ?? ''}
        >
          <form
            className={css.form}
            onSubmit={(event) => {
              event.preventDefault()
              void save()
            }}
          >
            <fieldset disabled={locked}>
              {(editor.kind === 'bookmark' || editor.kind === 'folder' || editor.kind === 'rename') && (
                <LibraryRecordFields editor={editor} folders={data?.folders ?? []} t={t} change={actions.edit} />
              )}
              {editor.kind === 'linkDocument' && (
                <>
                  <p className={css.help}>{t('linkDocumentHelp')}</p>
                  <label>
                    {t('localDocument')}
                    <DesignSelect
                      aria-label={t('localDocument')}
                      showSearch
                      disabled={!editor.ready || state.busy || state.pending !== null}
                      value={editor.documentId ?? ''}
                      options={[
                        { value: '', label: t('noDocument') },
                        ...editor.documents.map(document => ({ value: document.id, label: document.title })),
                      ]}
                      onChange={(next) => {
                        actions.edit({
                          ...editor,
                          documentId: next ? (next as T.LibraryItemId) : null,
                        })
                      }}
                    />
                  </label>
                </>
              )}
              {(editor.kind === 'delete' || editor.kind === 'move') && (
                <>
                  <ul>
                    {editor.selection.map(item => (
                      <li key={item.id}>{data?.items.find(value => value.id === item.id)?.title ?? item.id}</li>
                    ))}
                  </ul>
                  {editor.kind === 'move' ? (
                    <FolderField
                      folders={data?.folders ?? []}
                      value={editor.folderId}
                      change={(folderId) => {
                        actions.edit({ ...editor, folderId })
                      }}
                      t={t}
                      labelKey="folder"
                    />
                  ) : (
                    <p className={css.help}>{t('deleteHelp')}</p>
                  )}
                </>
              )}
              {editor.kind === 'deleteFolder' && (
                <>
                  <p className={css.deleteSummary}>{editor.record.name}</p>
                  <p className={css.help}>{t('folderDeleteHelp')}</p>
                </>
              )}
            </fieldset>
            {state.pending && <p className={css.help}>{t('pendingHelp')}</p>}
            {state.notice && <InlineNotice tone="danger">{t(state.notice)}</InlineNotice>}
            {(state.notice === 'conflict' || (editor.kind === 'linkDocument' && !editor.ready)) && (
              <div className={css.actions}>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={locked}
                  onClick={() => {
                    void reload()
                  }}
                >
                  {t('reload')}
                </Button>
              </div>
            )}
            <div className={css.footer}>
              <Button
                variant="outline"
                disabled={locked}
                onClick={() => {
                  actions.close()
                }}
              >
                {t('cancel')}
              </Button>
              <Button
                type="submit"
                variant="primary"
                {...(isDelete ? { tone: 'danger' as const } : {})}
                disabled={state.busy || (editor.kind === 'linkDocument' && !editor.ready)}
              >
                {t(state.pending ? 'retry' : isDelete ? 'delete' : 'save')}
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {preview && (
        <Modal
          open
          title={preview.item.title}
          closeLabel={t('close')}
          onClose={() => {
            setPreview(null)
          }}
          className={css.dialog ?? ''}
          contentClassName={css.dialogContent ?? ''}
        >
          <DocumentPreview
            key={`${preview.item.id}:${preview.item.revision}:${preview.contentHash}`}
            content={preview}
            documentImages={props.documentImages}
            labels={labels}
            t={t}
            onReload={() => {
              void readDocument(preview.item)
            }}
          />
        </Modal>
      )}
    </section>
  )
}
