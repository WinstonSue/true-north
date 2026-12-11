/** Native library organization and explicit, versioned user review forms. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import {
  Button,
  Checkbox,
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
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type * as T from '@deepseek-ai/dsh-true-north-library/types'
import type { LibraryActions } from './types.ts'
import type { LibraryEditor, LibraryStoreProps } from './store.ts'
import type { LibraryLocaleKey } from './locales.ts'
import css from './LibraryPage.module.css'
import { DocumentPreview } from './DocumentPreview.tsx'
import {
  bookmarkEditor,
  libraryCommandId as identity,
  libraryItemEditor,
  selection,
  submitLibraryEditor,
} from './LibraryEditorHelpers.ts'
import { FolderTree, LibraryEditorModal, LibraryRecordFields } from './LibraryFormParts.tsx'

export { libraryItemEditor, submitLibraryEditor, LibraryRecordFields }

type Props = PropsRuntime<'main'> & PropsRenderFactories & PropsLocale<'trueNorthLibrary'> & InjectFace<LibraryActions> & LibraryStoreProps
const kindLabels = { all: 'all', bookmark: 'bookmarks', document: 'documents', video: 'videos' } as const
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
        <LibraryEditorModal
          editor={editor}
          titleKey={editorTitleKey}
          isDelete={isDelete}
          locked={locked}
          busy={state.busy}
          hasPending={state.pending !== null}
          notice={state.notice}
          items={data?.items ?? []}
          folders={data?.folders ?? []}
          actions={actions}
          save={save}
          reload={reload}
          t={t}
        />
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
