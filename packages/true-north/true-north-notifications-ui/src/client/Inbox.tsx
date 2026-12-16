/** User-owned read and mute actions remain separate from view-only destination navigation. */
import { useState } from 'react'
import {
  AccentSurface,
  Button,
  EmptyState,
  IconArchiveOutlineRegular,
  InlineNotice,
  ListSkeleton,
  Modal,
  PanelHeader,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { brandString } from '@deepseek-ai/dsh-brand'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { PropsStore } from '@deepseek-ai/dsh-client-store'
import type { PropsLocale, PropsRuntime, InjectFace } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  NotificationCommand,
  NotificationCommandId,
  NotificationRecord,
  NotificationTarget,
} from '@deepseek-ai/dsh-true-north-notifications/types'
import type { createInboxStore, InboxRequest } from './store.ts'
import type { NotificationPresentation } from './presentation.ts'
import css from './Inbox.module.css'

/** Native command owner retains exact retry input and reports unresolved writes in the root store. */
export interface InboxActions {
  send: (request: InboxRequest) => Promise<void>
  openTarget: (target: NotificationTarget) => Promise<boolean>
  describe: (row: NotificationRecord) => NotificationPresentation
}
type Props = PropsRuntime<'main'> &
  PropsLocale<'trueNorthNotifications'> &
  PropsStore<ReturnType<typeof createInboxStore>> &
  InjectFace<InboxActions>

/**
 * Display the bell and a live unread badge in the native sidebar.
 * @param props - Native sidebar seat and resource reader.
 * @returns decorative icon with an accessible unread count.
 */
export function InboxIcon({
  size,
  useResource,
  t,
}: PropsRuntime<'sidebar.panellist'> & PropsLocale<'trueNorthNotifications'>) {
  const resource = useResource<'true-north-notifications'>('dsh-resource://true-north-notifications/inbox')
  const unread = resource.value?.unreadCount ?? 0
  return (
    <span className={css.icon}>
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3.4 7a4.6 4.6 0 1 1 9.2 0c0 3.2 1.4 3.3 1.4 4.7H2C2 10.3 3.4 10.2 3.4 7ZM6.5 13.6a1.75 1.75 0 0 0 3 0M8 1.4v1" />
      </svg>
      {unread > 0 && (
        <span className={css.badge} data-multiple={unread > 9 || undefined} aria-label={t('unreadCount', { count: unread })}>
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </span>
  )
}

/**
 * Render one bounded inbox page with explicit read, ignore and navigation controls.
 * @param props - Committed resource and root-owned command actions.
 * @returns localized inbox, failure recovery and ignore confirmation.
 */
export function InboxPage({ t, useResource, useStore, actions, send, openTarget, describe }: Props) {
  const { offset, refresh, request, busy, failed } = useStore(state => state)
  const resource = useResource<'true-north-notifications'>(
    `dsh-resource://true-north-notifications/inbox?offset=${offset}&refresh=${refresh}`,
  )
  const data = resource.value
  const [ignored, setIgnored] = useState<NotificationRecord | null>(null)
  const [openFailed, setOpenFailed] = useState(false)
  const submit = (command: NotificationCommand) => {
    if (!request) void send({ command, id: brandString<NotificationCommandId>(randomUUID()) })
  }
  const navigate = async (target: NotificationTarget) => {
    try {
      setOpenFailed(!(await openTarget(target)))
    } catch (_error) {
      setOpenFailed(true)
    }
  }
  return (
    <AccentSurface as="main" className={css.page} accent="blue">
      <PanelHeader
        title={t('title')}
        subtitle={t('description')}
        actions={data ? (
          <>
            <Tag tone={data.unreadCount > 0 ? 'info' : 'neutral'}>
              {t('unreadCount', { count: data.unreadCount })}
            </Tag>
            <Button
              size="sm"
              variant="outline"
              className={css.headerAction}
              disabled={!!request || !data.unreadCount}
              onClick={() => {
                submit({ kind: 'markAllRead' })
              }}
            >
              {t('markAllRead')}
            </Button>
          </>
        ) : undefined}
      />
      <div className={css.pageScroll}>
        <div className={css.pageContent}>
          {(resource.status === 'failed' || failed || openFailed) && (
            <div className={css.feedback}>
              {resource.status === 'failed' && (
                <InlineNotice
                  tone="danger"
                  action={(
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        actions.refresh()
                      }}
                    >
                      {t('retry')}
                    </Button>
                  )}
                >
                  {t('unavailable')}
                </InlineNotice>
              )}
              {failed && (
                <InlineNotice
                  tone="danger"
                  action={(
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        if (request) void send(request)
                      }}
                    >
                      {t('retry')}
                    </Button>
                  )}
                >
                  {t('saveFailed')}
                </InlineNotice>
              )}
              {openFailed && <InlineNotice tone="danger">{t('openFailed')}</InlineNotice>}
            </div>
          )}
          <section className={css.content} aria-label={t('title')}>
            {!data && resource.status !== 'failed' ? (
              <ListSkeleton label={t('loading')} />
            ) : data && !data.items.length ? (
              <EmptyState icon={<IconArchiveOutlineRegular size={22} />} title={t('empty')} />
            ) : (
              <div className={css.list}>
                {data?.items.map((row) => {
                  const display = describe(row)
                  const unread = !row.readAt
                  return (
                    <article className={css.row} data-unread={unread || undefined} key={row.id}>
                      <span className={css.unreadIndicator} data-unread={unread || undefined} aria-hidden="true" />
                      <div className={css.text}>
                        <div className={css.heading}>
                          <h2 data-attention={display.attention}>{display.title}</h2>
                          <Tag tone={unread ? 'info' : 'neutral'}>{t(row.readAt ? 'read' : 'unread')}</Tag>
                        </div>
                        <p className={css.body}>{display.body}</p>
                        <p className={css.meta}>
                          {row.source === 'growth' ? t('growth') : row.source === 'expense' ? t('expense') : display.source}
                          {' · '}
                          <time dateTime={row.createdAt}>{new Date(row.createdAt).toLocaleString()}</time>
                        </p>
                      </div>
                      <div className={css.actions}>
                        {row.target && (
                          <Button
                            size="sm"
                            variant="soft"
                            onClick={() => {
                              if (row.target) void navigate(row.target)
                            }}
                          >
                            {t('open')}
                          </Button>
                        )}
                        {unread && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!!request}
                            onClick={() => {
                              submit({ kind: 'markRead', id: row.id })
                            }}
                          >
                            {t('markRead')}
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          tone="danger"
                          disabled={!!request}
                          onClick={() => {
                            setIgnored(row)
                          }}
                        >
                          {t('ignore')}
                        </Button>
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </section>
          {data && (
            <footer className={css.pagination}>
              <span>
                {t('pageCount', {
                  start: data.items.length ? data.offset + 1 : 0,
                  end: Math.min(data.offset + data.items.length, data.total),
                  total: data.total,
                })}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={!!request || offset === 0}
                onClick={() => {
                  actions.page(Math.max(0, offset - data.pageSize))
                }}
              >
                {t('previous')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!!request || !data.hasMore}
                onClick={() => {
                  actions.page(offset + data.pageSize)
                }}
              >
                {t('next')}
              </Button>
            </footer>
          )}
        </div>
      </div>
      <Modal
        open={ignored !== null}
        tone="warning"
        title={t('ignoreTitle')}
        closeLabel={t('close')}
        onClose={() => {
          setIgnored(null)
        }}
      >
        <p className={css.body}>{t('ignoreHelp')}</p>
        <div className={css.modalActions}>
          <Button
            variant="outline"
            onClick={() => {
              setIgnored(null)
            }}
          >
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            tone="danger"
            onClick={() => {
              if (ignored) submit({ kind: 'ignore', id: ignored.id })
              setIgnored(null)
            }}
          >
            {t('ignore')}
          </Button>
        </div>
      </Modal>
    </AccentSurface>
  )
}
