/** Mobile Inbox tab: live notifications, unread badge, mark read/all read, ignore, and deep-link opening. */
import { useMemo, useState } from 'react'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { NotificationCommandId, NotificationRecord } from '@deepseek-ai/dsh-true-north-notifications/types'
import {
  useMobileApp,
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
  SegmentedControl,
  SkeletonList,
  TopBar,
} from '../../ui/Components.tsx'
import { IconInbox } from '../../ui/Icons.tsx'

function newNotifCommandId(): NotificationCommandId {
  return brandString<NotificationCommandId>(`mob-notif-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`)
}

export function InboxTab() {
  const { t, pushToast } = useMobileApp()
  const runtime = useMobileRuntime()
  const { openEntityUri } = useMobileNavigation()

  const [offset, setOffset] = useState(0)
  const [filter, setFilter] = useState<'unread' | 'all'>('unread')
  const [busy, setBusy] = useState(false)
  const [ignoreTarget, setIgnoreTarget] = useState<NotificationRecord | null>(null)

  const snap = useMobileResource(
    'true-north-notifications',
    `dsh-resource://true-north-notifications/inbox?offset=${String(offset)}`,
  )

  const visibleItems = useMemo(() => {
    const items = snap.value?.items ?? []
    return filter === 'unread' ? items.filter(item => item.readAt === null) : items
  }, [filter, snap.value?.items])

  const handleMarkRead = async (row: NotificationRecord): Promise<void> => {
    if (!runtime || row.readAt !== null) return
    setBusy(true)
    try {
      const res = await runtime.ctx.remote.trueNorthNotifications.markRead(row.id, newNotifCommandId())
      if (!res.ok) throw new Error(res.error.message)
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
    } finally {
      setBusy(false)
    }
  }

  const handleMarkAllRead = async (): Promise<void> => {
    if (!runtime) return
    setBusy(true)
    try {
      const res = await runtime.ctx.remote.trueNorthNotifications.markAllRead(newNotifCommandId())
      if (!res.ok) throw new Error(res.error.message)
      pushToast(t('settingsSavedToast'), 'success')
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
    } finally {
      setBusy(false)
    }
  }

  const handleConfirmIgnore = async (): Promise<void> => {
    if (!runtime || !ignoreTarget) return
    setBusy(true)
    try {
      const res = await runtime.ctx.remote.trueNorthNotifications.ignore(ignoreTarget.id, newNotifCommandId())
      if (!res.ok) throw new Error(res.error.message)
      setIgnoreTarget(null)
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
    } finally {
      setBusy(false)
    }
  }

  const handleOpenRow = (row: NotificationRecord): void => {
    void handleMarkRead(row)
    if (row.target?.kind === 'entity') {
      openEntityUri(row.target.uri)
    }
  }

  const unreadCount = snap.value?.unreadCount ?? 0

  return (
    <div className="tnm-page" data-dsw-accent="blue">
      <TopBar
        title={t('inboxTitle')}
        right={
          unreadCount > 0 ? (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => { void handleMarkAllRead() }}>
              {t('inboxMarkAllRead')}
            </Button>
          ) : undefined
        }
      />

      <div className="tnm-scroll tnm-scroll-tab">
        <div className="tnm-stack">
          <SegmentedControl
            value={filter}
            options={[
              { value: 'unread', label: t('inboxUnreadOnly'), count: unreadCount },
              { value: 'all', label: t('inboxAll') },
            ]}
            onChange={setFilter}
          />

          {snap.status === 'failed' && snap.failure ? <ErrorBanner message={snap.failure.message} /> : null}

          {snap.status === 'loading' && !snap.value ? (
            <SkeletonList count={4} />
          ) : visibleItems.length === 0 ? (
            <EmptyState icon={<IconInbox size={22} />} title={t('inboxEmpty')} hint={t('inboxEmptyHint')} />
          ) : (
            <div className="tnm-stack">
              {visibleItems.map((row) => {
                const presented = runtime?.notificationPresentation.describe(row) ?? {
                  title: row.title,
                  body: row.body,
                  source: row.source,
                  attention: false,
                }
                const unread = row.readAt === null
                return (
                  <div key={row.id} className="tnm-card tnm-stack">
                    <div className="tnm-row-between">
                      <div className="tnm-row" style={{ minWidth: 0 }}>
                        {unread ? <span className="tnm-dot" data-tone={presented.attention ? 'warning' : 'accent'} /> : null}
                        <span className="tnm-title-md">{presented.title}</span>
                      </div>
                      <Badge tone={presented.attention ? 'warning' : 'neutral'}>{presented.source}</Badge>
                    </div>
                    {presented.body ? <p className="tnm-subtitle">{presented.body}</p> : null}
                    <div className="tnm-row-wrap">
                      {row.target?.kind === 'entity' ? (
                        <Button size="sm" variant="primary" onClick={() => { handleOpenRow(row) }}>
                          {t('inboxOpenTarget')}
                        </Button>
                      ) : null}
                      {unread ? (
                        <Button size="sm" variant="secondary" disabled={busy} onClick={() => { void handleMarkRead(row) }}>
                          {t('inboxMarkRead')}
                        </Button>
                      ) : null}
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setIgnoreTarget(row) }}>
                        {t('inboxIgnore')}
                      </Button>
                    </div>
                  </div>
                )
              })}

              {snap.value?.hasMore ? (
                <Button
                  block
                  variant="secondary"
                  onClick={() => { setOffset(prev => prev + (snap.value?.pageSize ?? 20)) }}
                >
                  {t('inboxLoadMore')}
                </Button>
              ) : null}
            </div>
          )}
        </div>
      </div>

      <BottomSheet
        open={ignoreTarget !== null}
        title={t('inboxIgnore')}
        onClose={() => { setIgnoreTarget(null) }}
        footer={
          <>
            <Button block variant="secondary" onClick={() => { setIgnoreTarget(null) }}>
              {t('cancel')}
            </Button>
            <Button block variant="danger" disabled={busy} onClick={() => { void handleConfirmIgnore() }}>
              {t('confirm')}
            </Button>
          </>
        }
      >
        <p className="tnm-subtitle">{t('inboxIgnoreConfirm')}</p>
      </BottomSheet>
    </div>
  )
}
