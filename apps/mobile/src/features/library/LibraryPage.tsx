/** Mobile Library page: folders, bookmarks with external open, offline Markdown & image reader. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { offlineArticles, type OfflineArticle } from './offline.ts'
import { Capture } from './Capture.tsx'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {
  LibraryCommandId,
  LibraryCommand,
  LibraryFolderId,
  LibraryItem,
} from '@deepseek-ai/dsh-true-north-library/types'
import {
  useMobileApp,
  useDomainTranslator,
  useMobileResource,
  useMobileRuntime,
} from '../../runtime/app-controller.tsx'
import { useMobileNavigation } from '../../router/navigation.tsx'
import {
  Badge,
  BottomSheet,
  Button,
  EmptyState,
  ErrorBanner,
  SearchInput,
  SegmentedControl,
  SkeletonList,
  TopBar,
} from '../../ui/Components.tsx'
import { IconExternal, IconLibrary, IconPlus } from '../../ui/Icons.tsx'
import { MobileMarkdown } from '../../ui/MobileMarkdown.tsx'

function newLibCommandId(): LibraryCommandId {
  return brandString<LibraryCommandId>(`mob-lib-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`)
}

export function LibraryPage() {
  const { bridge, t, pushToast } = useMobileApp()
  const { activeHost } = useMobileApp()
  const tr = useDomainTranslator(
    {
      save: 'Keep text offline',
      local: 'Offline reading',
      remove: 'Remove offline copy',
      missing: 'No offline copy. Reconnect to read this document.',
    },
    { save: '保存正文供离线阅读', local: '离线阅读', remove: '移除离线副本', missing: '没有离线副本，请联网后再阅读。' },
  )
  const [copies, setCopies] = useState<OfflineArticle[]>([])
  const [local, setLocal] = useState<OfflineArticle | null>(null)
  const host = activeHost?.id
  useEffect(() => {
    let mounted = true
    if (host)
      void offlineArticles(host)
        .then((rows) => {
          if (mounted) setCopies(rows)
        })
        .catch(() => {
          if (mounted) setCopies([])
        })
    return () => {
      mounted = false
    }
  }, [host])
  async function saveLocal(value: OfflineArticle | string) {
    if (!host) return
    try {
      setCopies(await offlineArticles(host, value))
      setLocal(null)
      pushToast(t('settingsSavedToast'), 'success')
    } catch (_error) {
      pushToast(t('settingsOperationFailed'), 'danger')
    }
  }
  const runtime = useMobileRuntime()
  const { pop } = useMobileNavigation()

  const [kindFilter, setKindFilter] = useState<'all' | 'bookmark' | 'document'>('all')
  const [folderFilter, setFolderFilter] = useState<string>('all')
  const [query, setQuery] = useState('')
  const attempts = useRef(new Map<string, ReturnType<typeof newLibCommandId>>())
  const [busy, setBusy] = useState(false)

  // Add Bookmark sheet
  const [showAdd, setShowAdd] = useState(false)
  const [bmTitle, setBmTitle] = useState('')
  const [bmUrl, setBmUrl] = useState('')

  // Document Reader state
  const [readingItem, setReadingItem] = useState<LibraryItem | null>(null)
  const [docMarkdown, setDocMarkdown] = useState<string | null>(null)
  const [docImages, setDocImages] = useState<readonly { readonly path: string; readonly url: string }[]>([])
  const [docLoading, setDocLoading] = useState(false)

  const resourceAddress = useMemo(() => {
    const params = new URLSearchParams()
    if (query.trim()) params.set('q', query.trim())
    if (kindFilter !== 'all') params.set('kind', kindFilter)
    if (folderFilter !== 'all') params.set('folder', folderFilter)
    const qs = params.toString()
    return `dsh-resource://true-north-library/list${qs ? `?${qs}` : ''}` as const
  }, [folderFilter, kindFilter, query])

  const snap = useMobileResource('true-north-library', resourceAddress)
  const data = snap.value

  useEffect(() => {
    return () => {
      for (const img of docImages) URL.revokeObjectURL(img.url)
    }
  }, [docImages])

  const openDocument = async (item: LibraryItem): Promise<void> => {
    const cached = copies.find(row => row.id === item.id)
    if (!runtime || !navigator.onLine) {
      if (cached) setLocal(cached)
      else pushToast(tr('missing'), 'danger')
      return
    }
    setReadingItem(item)
    setDocMarkdown(null)
    for (const img of docImages) URL.revokeObjectURL(img.url)
    setDocImages([])
    setDocLoading(true)
    try {
      const res = await runtime.ctx.remote.trueNorthLibrary.document(item.id)
      if (!res.ok) throw new Error(res.error.message)
      if (res.value.status !== 'ready') {
        setDocMarkdown(t('libraryNoDocumentContent'))
        return
      }
      setDocMarkdown(res.value.markdown)
      const imgRes = await runtime.ctx.remote.trueNorthLibrary.documentImages(
        item.id,
        res.value.item.revision,
        res.value.contentHash,
      )
      if (imgRes.ok && imgRes.value.status === 'ready') {
        const urls: { path: string; url: string }[] = []
        for (const image of imgRes.value.images) {
          if (image.status === 'ready') {
            const bytes = new Uint8Array(image.data)
            const blob = new Blob([bytes], { type: image.mediaType })
            urls.push({ path: image.path, url: URL.createObjectURL(blob) })
          }
        }
        setDocImages(urls)
      }
    } catch (_error) {
      if (cached) {
        setReadingItem(null)
        setLocal(cached)
      } else setDocMarkdown(tr('missing'))
    } finally {
      setDocLoading(false)
    }
  }

  const [draft, setDraft] = useState<{
    kind: 'folder' | 'rename' | 'move' | 'delete'
    row?: LibraryItem
    name: string
    folder: LibraryFolderId | null
  } | null>(null)
  const selectedFolder = data?.folders.find(folder => folder.id === folderFilter)?.id ?? null
  async function submitDraft() {
    if (!draft) return
    const { row, kind, name, folder } = draft
    if (!row) return execute({ kind: 'createFolder', name: name.trim(), parentId: folder })
    const target = { id: row.id, expectedRevision: row.revision }
    if (kind === 'move')
      return execute({ kind: 'batch', items: [{ ...target, kind: row.kind }], action: 'move', folderId: folder })
    if (kind === 'delete') return execute({ kind: 'deleteItem', ...target })
    const title = name.trim()
    return execute(
      row.kind === 'bookmark'
        ? { kind: 'updateBookmark', ...target, input: { title } }
        : { kind: row.kind === 'document' ? 'renameDocument' : 'renameVideo', ...target, title },
    )
  }
  const handleAddBookmark = async (): Promise<void> => {
    if (!runtime || !bmUrl.trim()) return
    await execute({
      kind: 'saveUrlBookmark',
      url: bmUrl.trim(),
      folderId: selectedFolder,
      ...(bmTitle.trim() ? { title: bmTitle.trim() } : {}),
    })
  }
  async function execute(command: LibraryCommand) {
    if (!runtime) return
    setBusy(true)
    try {
      const key = JSON.stringify(command)
      const request = attempts.current.get(key) ?? newLibCommandId()
      attempts.current.set(key, request)
      const res = await runtime.ctx.remote.trueNorthLibrary.execute(command, request)
      if (!res.ok) throw new Error(res.error.message)
      attempts.current.delete(key)
      if (res.value.status === 'rejected') throw new Error(res.value.code)
      if (res.value.status === 'notFound') throw new Error(t('noData'))
      if (res.value.status === 'conflict') throw new Error(t('recordConflict'))
      setDraft(null)
      setShowAdd(false)
      setBmTitle('')
      setBmUrl('')
      pushToast(t('settingsSavedToast'), 'success')
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
    } finally {
      setBusy(false)
    }
  }

  if (local)
    return (
      <div className="tnm-shell tnm-page">
        <TopBar title={local.title} subtitle={tr('local')} onBack={() => setLocal(null)} />
        <div className="tnm-scroll">
          <div className="tnm-stack">
            <Button
              variant="secondary"
              onClick={() => {
                void saveLocal(local.id)
              }}
            >
              {tr('remove')}
            </Button>
            <MobileMarkdown content={local.body} />
          </div>
        </div>
      </div>
    )
  if (readingItem) {
    return (
      <div className="tnm-shell tnm-page" data-dsw-accent="blue" data-surface="base">
        <TopBar
          title={readingItem.title}
          subtitle={readingItem.author ?? undefined}
          onBack={() => {
            setReadingItem(null)
          }}
          right={
            readingItem.url ? (
              <button
                type="button"
                className="tnm-icon-btn"
                aria-label={t('libraryOpenUrl')}
                onClick={() => {
                  if (readingItem.url) bridge.openExternalUrl(readingItem.url)
                }}
              >
                <IconExternal size={18} />
              </button>
            ) : undefined
          }
        />
        <div className="tnm-scroll">
          {docLoading ? (
            <SkeletonList count={5} />
          ) : (
            <div className="tnm-stack-lg">
              <div className="tnm-card">
                {docMarkdown && docMarkdown !== tr('missing') && docMarkdown !== t('libraryNoDocumentContent') && (
                  <Button
                    size="sm"
                    onClick={() => {
                      void saveLocal({
                        id: readingItem.id,
                        title: readingItem.title,
                        body: docMarkdown,
                        savedAt: Date.now(),
                      })
                    }}
                  >
                    {tr('save')}
                  </Button>
                )}
                <MobileMarkdown content={docMarkdown ?? t('libraryNoDocumentContent')} />
              </div>
              {docImages.length > 0 ? (
                <div className="tnm-stack">
                  <h3 className="tnm-section-title">{t('libraryDocumentImages')}</h3>
                  {docImages.map(img => (
                    <div key={img.path} className="tnm-card">
                      <img
                        src={img.url}
                        alt={img.path}
                        style={{ width: '100%', height: 'auto', borderRadius: 8, display: 'block' }}
                      />
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="tnm-shell tnm-page" data-dsw-accent="blue">
      <TopBar
        title={t('hubLibrary')}
        onBack={pop}
        right={
          <button
            type="button"
            className="tnm-icon-btn"
            aria-label={t('libraryNewBookmark')}
            onClick={() => {
              setShowAdd(true)
            }}
          >
            <IconPlus size={20} />
          </button>
        }
      />

      <div className="tnm-scroll">
        <div className="tnm-stack">
          {copies.length > 0 && (
            <details className="tnm-card">
              <summary>
                {tr('local')} · {copies.length}
              </summary>
              {copies.map(row => (
                <Button key={row.id} block variant="ghost" onClick={() => setLocal(row)}>
                  {row.title}
                </Button>
              ))}
            </details>
          )}
          <SearchInput value={query} placeholder={t('search')} onChange={setQuery} />

          <SegmentedControl
            value={kindFilter}
            options={[
              { value: 'all', label: t('libraryFilterAll') },
              { value: 'bookmark', label: t('libraryFilterBookmarks') },
              { value: 'document', label: t('libraryFilterDocs') },
            ]}
            onChange={setKindFilter}
          />

          {data && <Capture folders={data.folders} folder={selectedFolder} />}
          <Button size="sm" onClick={() => setDraft({ kind: 'folder', name: '', folder: selectedFolder })}>
            {t('newFolder')}
          </Button>
          <BottomSheet
            open={!!draft}
            title={draft?.kind === 'folder' ? t('newFolder') : draft?.name || t('edit')}
            onClose={() => setDraft(null)}
          >
            {draft && (
              <div className="tnm-stack">
                {(draft.kind === 'folder' || draft.kind === 'rename') && (
                  <input
                    className="tnm-input"
                    value={draft.name}
                    onChange={e => setDraft({ ...draft, name: e.target.value })}
                  />
                )}
                {(draft.kind === 'folder' || draft.kind === 'move') && (
                  <select
                    className="tnm-input"
                    value={draft.folder ?? ''}
                    onChange={e =>
                      setDraft({
                        ...draft,
                        folder: data?.folders.find(folder => folder.id === e.target.value)?.id ?? null,
                      })
                    }
                  >
                    <option value="">{t('libraryUnfiled')}</option>
                    {data?.folders.map(folder => (
                      <option key={folder.id} value={folder.id}>
                        {folder.name}
                      </option>
                    ))}
                  </select>
                )}
                <Button
                  disabled={busy || !draft.name.trim()}
                  variant={draft.kind === 'delete' ? 'danger' : 'primary'}
                  onClick={() => {
                    void submitDraft()
                  }}
                >
                  {draft.kind === 'delete' ? t('confirmDelete') : t('save')}
                </Button>
              </div>
            )}
          </BottomSheet>
          {data && data.folders.length > 0 ? (
            <div className="tnm-segmented">
              <button
                type="button"
                className="tnm-segmented-item"
                aria-pressed={folderFilter === 'all'}
                onClick={() => {
                  setFolderFilter('all')
                }}
              >
                {t('libraryAllFolders')}
              </button>
              <button
                type="button"
                className="tnm-segmented-item"
                aria-pressed={folderFilter === 'unfiled'}
                onClick={() => {
                  setFolderFilter('unfiled')
                }}
              >
                {t('libraryUnfiled')}
              </button>
              {data.folders.map(folder => (
                <button
                  key={folder.id}
                  type="button"
                  className="tnm-segmented-item"
                  aria-pressed={folderFilter === folder.id}
                  onClick={() => {
                    setFolderFilter(folder.id)
                  }}
                >
                  {folder.name}
                </button>
              ))}
            </div>
          ) : null}

          {snap.status === 'failed' && snap.failure ? <ErrorBanner message={snap.failure.message} /> : null}

          {snap.status === 'loading' && !data ? (
            <SkeletonList count={4} />
          ) : !data || data.items.length === 0 ? (
            <EmptyState icon={<IconLibrary size={22} />} title={t('noData')} />
          ) : (
            data.items.map(item => (
              <div key={item.id} className="tnm-card tnm-stack">
                <div className="tnm-row-between">
                  <span className="tnm-title-md">{item.title}</span>
                  <Badge tone={item.kind === 'document' ? 'accent' : 'info'}>{item.kind}</Badge>
                </div>
                <div className="tnm-row-wrap">
                  {(['rename', 'move', 'delete'] as const).map(kind => (
                    <Button
                      key={kind}
                      size="sm"
                      variant="ghost"
                      onClick={() => setDraft({ kind, row: item, name: item.title, folder: item.folderId })}
                    >
                      {t(kind === 'rename' ? 'edit' : kind === 'move' ? 'moveItem' : 'delete')}
                    </Button>
                  ))}
                </div>
                {item.excerpt ? <p className="tnm-subtitle">{item.excerpt}</p> : null}
                <div className="tnm-row-wrap">
                  {item.markdownPath ? (
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => {
                        void openDocument(item)
                      }}
                    >
                      {t('libraryReadDoc')}
                    </Button>
                  ) : null}
                  {item.url ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        if (item.url) bridge.openExternalUrl(item.url)
                      }}
                    >
                      <IconExternal size={14} />
                      {t('libraryOpenUrl')}
                    </Button>
                  ) : null}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <BottomSheet
        open={showAdd}
        title={t('libraryNewBookmark')}
        onClose={() => {
          setShowAdd(false)
        }}
        footer={
          <Button
            block
            variant="primary"
            disabled={busy || !bmUrl.trim()}
            onClick={() => {
              void handleAddBookmark()
            }}
          >
            {t('save')}
          </Button>
        }
      >
        <div className="tnm-stack">
          <div className="tnm-field">
            <label className="tnm-label">URL</label>
            <input
              type="url"
              className="tnm-input"
              placeholder="https://..."
              value={bmUrl}
              onChange={(e) => {
                setBmUrl(e.target.value)
              }}
            />
          </div>
          <div className="tnm-field">
            <label className="tnm-label">
              {t('libraryFilterBookmarks')} ({t('optional')})
            </label>
            <input
              type="text"
              className="tnm-input"
              value={bmTitle}
              onChange={(e) => {
                setBmTitle(e.target.value)
              }}
            />
          </div>
        </div>
      </BottomSheet>
    </div>
  )
}
