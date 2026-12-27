/** Mobile Chat list tab: workspace filters, search, new conversation, pin/archive/rename actions. */
import { useEffect, useMemo, useState } from 'react'
import type { SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { useMobileApp, useMobileRuntime, useObservable } from '../../runtime/app-controller.tsx'
import { useMobileNavigation } from '../../router/navigation.tsx'
import {
  Badge,
  BottomSheet,
  Button,
  EmptyState,
  SearchInput,
  SegmentedControl,
  SkeletonList,
  TopBar,
} from '../../ui/Components.tsx'
import { IconChat, IconMore, IconPlus } from '../../ui/Icons.tsx'

function formatRelativeTime(timestamp: number, locale: 'zh' | 'en'): string {
  if (!timestamp) return ''
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000))
  if (diffSec < 60) return locale === 'zh' ? '刚刚' : 'Just now'
  if (diffSec < 3600) {
    const mins = Math.floor(diffSec / 60)
    return locale === 'zh' ? `${String(mins)} 分钟前` : `${String(mins)}m`
  }
  if (diffSec < 86400) {
    const hours = Math.floor(diffSec / 3600)
    return locale === 'zh' ? `${String(hours)} 小时前` : `${String(hours)}h`
  }
  return new Date(timestamp).toLocaleDateString(locale === 'zh' ? 'zh-CN' : 'en-US', {
    month: 'short',
    day: 'numeric',
  })
}

export function ChatTab() {
  const { t, locale, pushToast, activeHost } = useMobileApp()
  const runtime = useMobileRuntime()
  const { openDetail, stack } = useMobileNavigation()
  const selected = stack.at(-1)

  const sessionList = useObservable(runtime?.ctx.sessions.list, {
    ids: [] as SessionId[],
    byId: {},
    phase: 'pending' as const,
    projectionsBySession: {},
  })

  const workspaceSnap = useObservable(runtime?.ctx.workspaces.list, {
    items: [],
    archivedSessionIds: [],
    pinnedSessionIds: [],
    state: 'idle' as const,
    phase: 'pending' as const,
    error: null,
  })

  const archivedSet = useMemo(() => new Set(workspaceSnap.archivedSessionIds), [workspaceSnap.archivedSessionIds])
  const pinnedSet = useMemo(() => new Set(workspaceSnap.pinnedSessionIds), [workspaceSnap.pinnedSessionIds])

  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<'all' | WorkspaceId>('all')
  const [archiveMode, setArchiveMode] = useState<'active' | 'archived'>('active')
  const [searchQuery, setSearchQuery] = useState('')
  const [searchMatches, setSearchMatches] = useState<ReadonlySet<SessionId> | null>(null)
  const [creating, setCreating] = useState(false)
  const [menuSession, setMenuSession] = useState<SessionSummary | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [renameDraft, setRenameDraft] = useState('')
  const [actionBusy, setActionBusy] = useState(false)

  useEffect(() => {
    const query = searchQuery.trim()
    if (!query || !runtime) {
      setSearchMatches(null)
      return
    }
    const controller = new AbortController()
    const timer = setTimeout(() => {
      void runtime.ctx.sessions.search(query, controller.signal).then((result) => {
        if (controller.signal.aborted) return
        if (result.ok) {
          setSearchMatches(new Set(result.value.items.map(item => item.sessionId)))
        }
      })
    }, 240)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [runtime, searchQuery])

  const workspaces = workspaceSnap.items

  const selectedWorkspace = useMemo(
    () => selectedWorkspaceId === 'all' ? undefined : workspaces.find(ws => ws.workspaceId === selectedWorkspaceId),
    [selectedWorkspaceId, workspaces],
  )

  const visibleSessions = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    const rows: SessionSummary[] = []
    for (const id of sessionList.ids) {
      const row = sessionList.byId[id]
      if (!row || row.origin === 'subagent') continue
      const isArchived = archivedSet.has(id)
      if (archiveMode === 'active' && isArchived) continue
      if (archiveMode === 'archived' && !isArchived) continue
      if (selectedWorkspace && row.cwd && row.cwd !== selectedWorkspace.path) continue
      if (query) {
        const titleMatch = row.displayTitle.toLowerCase().includes(query)
        const contentMatch = searchMatches?.has(id) ?? false
        if (!titleMatch && !contentMatch) continue
      }
      rows.push(row)
    }
    rows.sort((a, b) => {
      const pinA = pinnedSet.has(a.id) ? 1 : 0
      const pinB = pinnedSet.has(b.id) ? 1 : 0
      if (pinA !== pinB) return pinB - pinA
      return b.updatedAt - a.updatedAt
    })
    return rows
  }, [
    archiveMode,
    archivedSet,
    pinnedSet,
    searchMatches,
    searchQuery,
    selectedWorkspace,
    sessionList.byId,
    sessionList.ids,
  ])

  const handleCreateSession = async (): Promise<void> => {
    if (!runtime || creating) return
    setCreating(true)
    try {
      const targetWorkspaceId = selectedWorkspaceId === 'all'
        ? workspaces[0]?.workspaceId
        : selectedWorkspaceId
      const createdId = await runtime.ctx.sessions.create(
        targetWorkspaceId ? { workspaceId: targetWorkspaceId } : undefined,
      )
      openDetail({ kind: 'chat-detail', sessionId: createdId })
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
    } finally {
      setCreating(false)
    }
  }

  const handleTogglePin = async (session: SessionSummary): Promise<void> => {
    if (!runtime) return
    setActionBusy(true)
    try {
      if (pinnedSet.has(session.id)) {
        await runtime.ctx.workspaces.unpinSession(session.id)
      } else {
        await runtime.ctx.workspaces.pinSession(session.id)
      }
      setMenuSession(null)
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
    } finally {
      setActionBusy(false)
    }
  }

  const handleToggleArchive = async (session: SessionSummary): Promise<void> => {
    if (!runtime) return
    setActionBusy(true)
    try {
      if (archivedSet.has(session.id)) {
        await runtime.ctx.workspaces.unarchiveSession(session.id)
      } else {
        await runtime.ctx.workspaces.archiveSession(session.id, { stopActivity: true })
      }
      setMenuSession(null)
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
    } finally {
      setActionBusy(false)
    }
  }

  const handleRename = async (): Promise<void> => {
    if (!runtime || !menuSession || !renameDraft.trim()) return
    setActionBusy(true)
    try {
      const res = await runtime.ctx.remote.session.rename({
        sessionId: menuSession.id,
        title: renameDraft.trim(),
      })
      if (!res.ok) throw new Error(res.error.message)
      pushToast(t('settingsSavedToast'), 'success')
      setRenaming(false)
      setMenuSession(null)
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
    } finally {
      setActionBusy(false)
    }
  }

  return (
    <div className="tnm-page">
      <TopBar
        title={t('chatTitle')}
        subtitle={activeHost?.name}
        right={
          <button
            type="button"
            className="tnm-icon-btn"
            aria-label={t('chatNew')}
            disabled={creating || !runtime}
            onClick={() => { void handleCreateSession() }}
          >
            <IconPlus size={22} />
          </button>
        }
      />

      <div className="tnm-scroll tnm-scroll-tab">
        <div className="tnm-stack">
          <SearchInput
            value={searchQuery}
            placeholder={t('chatSearchPlaceholder')}
            onChange={setSearchQuery}
          />

          <SegmentedControl
            value={archiveMode}
            options={[
              { value: 'active', label: t('chatActiveOnly') },
              { value: 'archived', label: t('chatShowArchived') },
            ]}
            onChange={setArchiveMode}
          />

          {workspaces.length > 1 ? (
            <div className="tnm-segmented">
              <button
                type="button"
                className="tnm-segmented-item"
                aria-pressed={selectedWorkspaceId === 'all'}
                onClick={() => { setSelectedWorkspaceId('all') }}
              >
                {t('chatAllWorkspaces')}
              </button>
              {workspaces.map(ws => (
                <button
                  key={ws.workspaceId}
                  type="button"
                  className="tnm-segmented-item"
                  aria-pressed={selectedWorkspaceId === ws.workspaceId}
                  onClick={() => { setSelectedWorkspaceId(ws.workspaceId) }}
                >
                  {ws.title}
                </button>
              ))}
            </div>
          ) : null}

          {sessionList.phase === 'pending' && visibleSessions.length === 0 ? (
            <SkeletonList count={5} />
          ) : visibleSessions.length === 0 ? (
            <EmptyState
              icon={<IconChat size={22} />}
              title={t('chatEmpty')}
              hint={t('chatEmptyHint')}
              action={
                <Button variant="primary" disabled={creating} onClick={() => { void handleCreateSession() }}>
                  <IconPlus size={16} />
                  {t('chatNew')}
                </Button>
              }
            />
          ) : (
            <div className="tnm-stack">
              {visibleSessions.map((session) => {
                const pinned = pinnedSet.has(session.id)
                return (
                  <div key={session.id} className="tnm-card tnm-row-between">
                    <button
                      type="button"
                      className="tnm-card-interactive"
                      style={{ flex: 1, minWidth: 0, background: 'transparent', padding: 0 }}
                      aria-current={selected?.kind === 'chat-detail' && selected.sessionId === session.id ? 'true' : undefined}
                      onClick={() => { openDetail({ kind: 'chat-detail', sessionId: session.id }) }}
                    >
                      <div className="tnm-row" style={{ gap: 6 }}>
                        {session.running ? <span className="tnm-dot" data-tone="success" /> : null}
                        <span className="tnm-title-md" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {session.displayTitle || t('chatUntitled')}
                        </span>
                      </div>
                      <div className="tnm-row-wrap" style={{ marginTop: 4 }}>
                        <span className="tnm-meta">{formatRelativeTime(session.updatedAt, locale)}</span>
                        {pinned ? <Badge tone="accent">{t('chatPin')}</Badge> : null}
                      </div>
                    </button>
                    <button
                      type="button"
                      className="tnm-icon-btn"
                      aria-label={t('edit')}
                      onClick={() => {
                        setMenuSession(session)
                        setRenameDraft(session.displayTitle)
                        setRenaming(false)
                      }}
                    >
                      <IconMore size={18} />
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      <BottomSheet
        open={menuSession !== null}
        title={menuSession?.displayTitle || t('chatUntitled')}
        onClose={() => {
          setMenuSession(null)
          setRenaming(false)
        }}
      >
        {menuSession ? (
          renaming ? (
            <div className="tnm-stack">
              <input
                type="text"
                className="tnm-input"
                placeholder={t('chatRenamePlaceholder')}
                value={renameDraft}
                onChange={(event) => { setRenameDraft(event.target.value) }}
              />
              <div className="tnm-row">
                <Button block variant="secondary" onClick={() => { setRenaming(false) }}>
                  {t('cancel')}
                </Button>
                <Button block variant="primary" disabled={actionBusy || !renameDraft.trim()} onClick={() => { void handleRename() }}>
                  {t('save')}
                </Button>
              </div>
            </div>
          ) : (
            <div className="tnm-stack">
              <Button block variant="secondary" disabled={actionBusy} onClick={() => { void handleTogglePin(menuSession) }}>
                {pinnedSet.has(menuSession.id) ? t('chatUnpin') : t('chatPin')}
              </Button>
              <Button block variant="secondary" onClick={() => { setRenaming(true) }}>
                {t('chatRename')}
              </Button>
              <Button block variant="danger" disabled={actionBusy} onClick={() => { void handleToggleArchive(menuSession) }}>
                {archivedSet.has(menuSession.id) ? t('chatUnarchive') : t('chatArchive')}
              </Button>
            </div>
          )
        ) : null}
      </BottomSheet>
    </div>
  )
}
