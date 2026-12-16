import { useState } from 'react'
import {
  AccentSurface,
  Button,
  Checkbox,
  DesignSelect,
  EmptyState,
  IconPlusOutlineRegular,
  IconSearchOutlineRegular,
  IconUserOutlineRegular,
  InlineNotice,
  Input,
  ListSkeleton,
  Modal,
  PanelHeader,
  Tag,
  Textarea,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  AccountDetail,
  AccountId,
  AccountSummary,
  CreateAccountInput,
  UpdateAccountInput,
} from '@deepseek-ai/dsh-true-north-accounts/types'
import { isAccountsLocaleKey } from './locales.ts'
import styles from './AccountsPage.module.css'

/** User actions injected by the owning Client plugin. */
export interface AccountsActions {
  backToPlugins: () => void
  openBrowser: (url: string) => boolean
  create: (input: CreateAccountInput) => Promise<RemoteResult<AccountSummary>>
  update: (id: AccountId, input: UpdateAccountInput) => Promise<RemoteResult<AccountSummary>>
  detail: (id: AccountId) => Promise<RemoteResult<AccountDetail>>
  remove: (id: AccountId) => Promise<RemoteResult<boolean>>
}

type AccountsPageProps = PropsRuntime<'main'> &
  PropsLocale<'trueNorthAccounts'> &
  PropsRenderFactories &
  InjectFace<AccountsActions>

interface Draft {
  id?: AccountId
  platform: string
  account: string
  loginUrl: string
  tags: string
  passwordHint: string
  acknowledged: boolean
}

function draftFor(entry?: AccountDetail): Draft {
  return {
    ...(entry === undefined ? {} : { id: entry.id }),
    platform: entry?.platform ?? '',
    account: entry?.account ?? '',
    loginUrl: entry?.loginUrl ?? '',
    tags: entry?.tags.join(', ') ?? '',
    passwordHint: entry?.passwordHint ?? '',
    acknowledged: false,
  }
}

/** Render the existing user-outline glyph in the native sidebar icon seat.
 * @param props - Sidebar-owned icon dimensions.
 * @returns the decorative account-directory icon.
 */
export function AccountsIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconUserOutlineRegular size={size} />
}

/** Render account metadata and explicit local recovery-hint actions.
 * @param props - Native resource hook, locale and user-action callbacks.
 * @returns the account-directory page.
 */
export function AccountsPage(props: AccountsPageProps) {
  const { t } = props
  const [filters, setFilters] = useState({ keyword: '', platform: '', tag: '', page: 1 })
  const [retry, setRetry] = useState(0)
  const [draft, setDraft] = useState<Draft>()
  const [hint, setHint] = useState<AccountDetail>()
  const [deleting, setDeleting] = useState<AccountSummary>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const parameters = new URLSearchParams({
    q: filters.keyword,
    platform: filters.platform,
    tag: filters.tag,
    page: String(filters.page),
    retry: String(retry),
  })
  const resource = props.useResource<'true-north-accounts'>(`dsh-resource://true-north-accounts/list?${parameters}`)
  const data = resource.value
  const entries = data?.entries

  const failure = (result: { error: { message: string } }, fallback: 'saveFailed' | 'actionFailed'): void => {
    setError(isAccountsLocaleKey(result.error.message) ? t(result.error.message) : t(fallback))
  }
  const show = async (entry: AccountSummary, edit: boolean): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      const result = await props.detail(entry.id)
      if (!result.ok) {
        failure(result, 'actionFailed')
        return
      }
      if (edit) setDraft(draftFor(result.value))
      else setHint(result.value)
    } catch (_error) {
      setError(t('actionFailed'))
    } finally {
      setBusy(false)
    }
  }
  const save = async (): Promise<void> => {
    if (!draft) return
    if (draft.passwordHint.trim() && !draft.acknowledged) {
      setError(t('confirmHint'))
      return
    }
    setBusy(true)
    setError('')
    try {
      const input: CreateAccountInput = {
        platform: draft.platform,
        account: draft.account,
        loginUrl: draft.loginUrl,
        tags: draft.tags
          .split(/[,，]/u)
          .map(tag => tag.trim())
          .filter(Boolean),
        passwordHint: draft.passwordHint,
      }
      const result = draft.id ? await props.update(draft.id, input) : await props.create(input)
      if (!result.ok) {
        failure(result, 'saveFailed')
        return
      }
      setDraft(undefined)
    } catch (_error) {
      setError(t('saveFailed'))
    } finally {
      setBusy(false)
    }
  }
  const remove = async (): Promise<void> => {
    if (!deleting) return
    setBusy(true)
    setError('')
    try {
      const result = await props.remove(deleting.id)
      if (!result.ok) {
        failure(result, 'actionFailed')
        return
      }
      setDeleting(undefined)
    } catch (_error) {
      setError(t('actionFailed'))
    } finally {
      setBusy(false)
    }
  }
  const closeEditor = (): void => {
    if (!busy) {
      setDraft(undefined)
      setError('')
    }
  }

  return (
    <AccentSurface className={styles.page} accent="slate" aria-label={t('title')}>
      <PanelHeader
        back={props.renderFactorySlot('trueNorth.plugins.back', { onBack: props.backToPlugins })}
        title={t('title')}
        actions={(
          <Button
            size="sm"
            variant="primary"
            className={styles.headerAction}
            icon={<IconPlusOutlineRegular size={13} />}
            onClick={() => {
              setDraft(draftFor())
              setError('')
            }}
          >
            {t('create')}
          </Button>
        )}
      />
      <div className={styles.pageScroll}>
        <div className={styles.pageContent}>
          <div className={styles.filters}>
            <div className={styles.searchField} data-filtered={!!filters.keyword || undefined}>
              <Input
                icon={<IconSearchOutlineRegular size={14} />}
                aria-label={t('search')}
                placeholder={t('search')}
                value={filters.keyword}
                onChange={(event) => {
                  setFilters({ ...filters, keyword: event.target.value, page: 1 })
                }}
              />
            </div>
            <div className={styles.selectField} data-filtered={!!filters.platform || undefined}>
              <DesignSelect
                aria-label={t('platform')}
                showSearch
                value={filters.platform}
                options={[
                  { value: '', label: t('allPlatforms') },
                  ...(data?.options.platforms.map(platform => ({ value: platform, label: platform })) ?? []),
                ]}
                onChange={(platform) => {
                  setFilters({ ...filters, platform, page: 1 })
                }}
              />
            </div>
            <div className={styles.selectField} data-filtered={!!filters.tag || undefined}>
              <DesignSelect
                aria-label={t('tags')}
                showSearch
                value={filters.tag}
                options={[
                  { value: '', label: t('allTags') },
                  ...(data?.options.tags.map(tag => ({ value: tag, label: tag })) ?? []),
                ]}
                onChange={(tag) => {
                  setFilters({ ...filters, tag, page: 1 })
                }}
              />
            </div>
          </div>
          {resource.status === 'failed' && (
            <div className={styles.notice}>
              <InlineNotice
                tone="danger"
                action={(
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setRetry(value => value + 1)
                    }}
                  >
                    {t('retry')}
                  </Button>
                )}
              >
                {t('loadFailed')}
              </InlineNotice>
            </div>
          )}
          {error && !draft && !deleting && (
            <div className={styles.notice}>
              <InlineNotice tone="danger">{error}</InlineNotice>
            </div>
          )}
          <div className={styles.content}>
            {!data && resource.status !== 'failed' ? (
              <ListSkeleton label={t('loading')} />
            ) : entries?.list.length ? (
              <div className={styles.tableWrap}>
                <table className={styles.table} aria-label={t('title')}>
                  <thead>
                    <tr>
                      <th>{t('platform')}</th>
                      <th>{t('account')}</th>
                      <th>{t('tags')}</th>
                      <th>{t('loginUrl')}</th>
                      <th>{t('updated')}</th>
                      <th>{t('actions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entries.list.map(entry => (
                      <tr key={entry.id}>
                        <td className={styles.primaryCell}>{entry.platform}</td>
                        <td>{entry.account}</td>
                        <td>
                          <div className={styles.tags}>
                            {entry.tags.map(tag => (
                              <Tag key={tag} tone="neutral">
                                {tag}
                              </Tag>
                            ))}
                          </div>
                        </td>
                        <td>
                          {entry.loginUrl && (
                            <Button size="sm" variant="ghost" className={styles.loginLink} onClick={() => {
                              if (entry.loginUrl) setError(props.openBrowser(entry.loginUrl) ? '' : t('browserUnavailable'))
                            }}>
                              {entry.loginUrl}
                            </Button>
                          )}
                        </td>
                        <td>
                          <time dateTime={entry.updatedAt}>{new Date(entry.updatedAt).toLocaleString()}</time>
                        </td>
                        <td>
                          <div className={styles.actions}>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => {
                                void show(entry, false)
                              }}
                            >
                              {t('showHint')}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => {
                                void show(entry, true)
                              }}
                            >
                              {t('edit')}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              tone="danger"
                              disabled={busy}
                              onClick={() => {
                                setDeleting(entry)
                                setError('')
                              }}
                            >
                              {t('remove')}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : resource.status !== 'failed' ? (
              <EmptyState icon={<IconUserOutlineRegular size={22} />} title={t('empty')} />
            ) : null}
          </div>
          {entries && (
            <footer className={styles.pagination}>
              <span>
                {t('total')} {entries.total}
              </span>
              <span>
                {t('page')} {entries.page}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={entries.page <= 1}
                onClick={() => {
                  setFilters({ ...filters, page: filters.page - 1 })
                }}
              >
                {t('previous')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={entries.page * entries.pageSize >= entries.total}
                onClick={() => {
                  setFilters({ ...filters, page: filters.page + 1 })
                }}
              >
                {t('next')}
              </Button>
            </footer>
          )}
        </div>
      </div>
      <Modal
        open={draft !== undefined}
        title={draft?.id ? t('edit') : t('create')}
        closeLabel={t('close')}
        onClose={closeEditor}
      >
        {draft && (
          <form
            className={styles.form}
            onSubmit={(event) => {
              event.preventDefault()
              void save()
            }}
          >
            <label>
              {t('platform')}
              <Input
                required
                maxLength={80}
                data-modal-autofocus
                value={draft.platform}
                onChange={(event) => {
                  setDraft({ ...draft, platform: event.target.value })
                }}
              />
            </label>
            <label>
              {t('account')}
              <Input
                required
                maxLength={255}
                value={draft.account}
                onChange={(event) => {
                  setDraft({ ...draft, account: event.target.value })
                }}
              />
            </label>
            <label>
              {t('loginUrl')}
              <Input
                type="url"
                maxLength={2048}
                value={draft.loginUrl}
                onChange={(event) => {
                  setDraft({ ...draft, loginUrl: event.target.value })
                }}
              />
            </label>
            <label>
              {t('tags')}
              <Input
                value={draft.tags}
                onChange={(event) => {
                  setDraft({ ...draft, tags: event.target.value })
                }}
              />
              <span className={styles.help}>{t('tagsHelp')}</span>
            </label>
            <label>
              {t('hint')}
              <Textarea
                maxLength={500}
                rows={3}
                value={draft.passwordHint}
                onChange={(event) => {
                  setDraft({ ...draft, passwordHint: event.target.value, acknowledged: false })
                }}
              />
            </label>
            <p className={styles.help}>{t('hintWarning')}</p>
            {draft.passwordHint.trim() && (
              <Checkbox
                checked={draft.acknowledged}
                label={t('hintAcknowledgement')}
                onChange={(acknowledged) => {
                  setDraft({ ...draft, acknowledged })
                }}
              />
            )}
            {error && <InlineNotice tone="danger">{error}</InlineNotice>}
            <div className={styles.formActions}>
              <Button variant="outline" disabled={busy} onClick={closeEditor}>
                {t('cancel')}
              </Button>
              <Button type="submit" variant="primary" disabled={busy}>
                {t('save')}
              </Button>
            </div>
          </form>
        )}
      </Modal>
      <Modal
        open={hint !== undefined}
        title={t('hint')}
        closeLabel={t('close')}
        onClose={() => {
          setHint(undefined)
        }}
      >
        <p className={styles.hint}>{hint?.passwordHint || t('noHint')}</p>
        <p className={styles.help}>{t('hintWarning')}</p>
      </Modal>
      <Modal
        open={deleting !== undefined}
        tone="warning"
        title={t('deleteTitle')}
        description={t('deleteDescription')}
        closeLabel={t('close')}
        onClose={() => {
          if (!busy) {
            setDeleting(undefined)
            setError('')
          }
        }}
      >
        <p className={styles.deleteSummary}>
          {deleting?.platform} · {deleting?.account}
        </p>
        {error && <InlineNotice tone="danger">{error}</InlineNotice>}
        <div className={styles.formActions}>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              setDeleting(undefined)
              setError('')
            }}
          >
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            tone="danger"
            disabled={busy}
            onClick={() => {
              void remove()
            }}
          >
            {t('remove')}
          </Button>
        </div>
      </Modal>
    </AccentSurface>
  )
}
