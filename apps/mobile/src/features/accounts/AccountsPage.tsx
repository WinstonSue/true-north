/** Mobile Accounts page: local account directory with explicit tap-to-reveal recovery hints and CRUD. */
import { useMemo, useState } from 'react'
import type { AccountDetail, AccountSummary } from '@deepseek-ai/dsh-true-north-accounts/types'
import { useMobileApp, useMobileResource, useMobileRuntime } from '../../runtime/app-controller.tsx'
import { useMobileNavigation } from '../../router/navigation.tsx'
import {
  Badge,
  BottomSheet,
  Button,
  EmptyState,
  ErrorBanner,
  SearchInput,
  SkeletonList,
  TopBar,
} from '../../ui/Components.tsx'
import { IconAccounts, IconExternal, IconEye, IconPlus } from '../../ui/Icons.tsx'

export function AccountsPage() {
  const { bridge, t, pushToast } = useMobileApp()
  const runtime = useMobileRuntime()
  const { pop } = useMobileNavigation()

  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)

  // Detail & explicit reveal state
  const [selected, setSelected] = useState<AccountSummary | null>(null)
  const [revealedDetail, setRevealedDetail] = useState<AccountDetail | null>(null)
  const [revealing, setRevealing] = useState(false)

  // Add/Edit Sheet
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<AccountSummary | null>(null)
  const [platform, setPlatform] = useState('')
  const [account, setAccount] = useState('')
  const [loginUrl, setLoginUrl] = useState('')
  const [tags, setTags] = useState('')
  const [hintChanged, setHintChanged] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [passwordHint, setPasswordHint] = useState('')

  const resourceAddress = useMemo(() => {
    const params = new URLSearchParams()
    if (query.trim()) params.set('q', query.trim())
    const qs = params.toString()
    return `dsh-resource://true-north-accounts/list${qs ? `?${qs}` : ''}` as const
  }, [query])

  const snap = useMobileResource('true-north-accounts', resourceAddress)
  const entries = snap.value?.entries.list ?? []

  const openDetail = (item: AccountSummary): void => {
    setDeleting(false)
    setSelected(item)
    setRevealedDetail(null)
  }

  const handleRevealHint = async (): Promise<void> => {
    if (!runtime || !selected) return
    setRevealing(true)
    try {
      const res = await runtime.ctx.remote.trueNorthAccounts.detail(selected.id)
      if (!res.ok) throw new Error(res.error.message)
      setRevealedDetail(res.value)
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
    } finally {
      setRevealing(false)
    }
  }

  const openCreate = (): void => {
    setTags('')
    setHintChanged(false)
    setConfirmed(false)
    setEditing(null)
    setPlatform('')
    setAccount('')
    setLoginUrl('')
    setPasswordHint('')
    setFormOpen(true)
  }

  const openEdit = (item: AccountSummary): void => {
    setTags(item.tags.join(', '))
    setHintChanged(false)
    setConfirmed(false)
    setEditing(item)
    setPlatform(item.platform)
    setAccount(item.account)
    setLoginUrl(item.loginUrl ?? '')
    setPasswordHint(revealedDetail?.id === item.id ? (revealedDetail.passwordHint ?? '') : '')
    setRevealedDetail(null)
    setSelected(null)
    setFormOpen(true)
  }

  const handleSave = async (): Promise<void> => {
    if (!runtime || !platform.trim() || !account.trim()) return
    setBusy(true)
    try {
      const payload = {
        platform: platform.trim(),
        account: account.trim(),
        loginUrl: loginUrl.trim(),
        tags: tags
          .split(/[,，]/u)
          .map(tag => tag.trim())
          .filter(Boolean),
        ...(hintChanged ? { passwordHint: passwordHint.trim() } : {}),
      }
      const res = editing
        ? await runtime.ctx.remote.trueNorthAccounts.update(editing.id, payload)
        : await runtime.ctx.remote.trueNorthAccounts.create(payload)
      if (!res.ok) throw new Error(res.error.message)
      setFormOpen(false)
      setPasswordHint('')
      pushToast(t('settingsSavedToast'), 'success')
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async (item: AccountSummary): Promise<void> => {
    if (!runtime) return
    setBusy(true)
    try {
      const res = await runtime.ctx.remote.trueNorthAccounts.delete(item.id)
      if (!res.ok) throw new Error(res.error.message)
      setSelected(null)
      pushToast(t('settingsDeletedToast'), 'success')
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="tnm-shell tnm-page" data-dsw-accent="slate">
      <TopBar
        title={t('hubAccounts')}
        onBack={pop}
        right={
          <button type="button" className="tnm-icon-btn" aria-label={t('accountsNew')} onClick={openCreate}>
            <IconPlus size={20} />
          </button>
        }
      />

      <div className="tnm-scroll">
        <div className="tnm-stack">
          <SearchInput value={query} placeholder={t('search')} onChange={setQuery} />
          {snap.status === 'failed' && snap.failure ? <ErrorBanner message={snap.failure.message} /> : null}
          {snap.status === 'loading' && !snap.value ? (
            <SkeletonList count={4} />
          ) : entries.length === 0 ? (
            <EmptyState icon={<IconAccounts size={22} />} title={t('noData')} />
          ) : (
            entries.map(item => (
              <button
                key={item.id}
                type="button"
                className="tnm-card tnm-card-interactive tnm-stack"
                onClick={() => {
                  openDetail(item)
                }}
              >
                <div className="tnm-row-between">
                  <span className="tnm-title-md">{item.platform}</span>
                  {item.tags.length > 0 ? <Badge>{item.tags[0]}</Badge> : null}
                </div>
                <span className="tnm-subtitle tnm-mono">{item.account}</span>
              </button>
            ))
          )}
        </div>
      </div>

      {/* Account Detail & Explicit Recovery Hint Reveal */}
      <BottomSheet
        open={selected !== null}
        title={selected?.platform ?? ''}
        onClose={() => {
          setSelected(null)
          setRevealedDetail(null)
        }}
        footer={
          selected ? (
            <>
              <Button
                variant="danger"
                disabled={busy}
                onClick={() => {
                  if (deleting) void handleDelete(selected)
                  else setDeleting(true)
                }}
              >
                {deleting ? t('confirmDelete') : t('delete')}
              </Button>
              <Button
                block
                variant="secondary"
                onClick={() => {
                  openEdit(selected)
                }}
              >
                {t('edit')}
              </Button>
            </>
          ) : undefined
        }
      >
        {selected ? (
          <div className="tnm-stack-lg">
            <div className="tnm-card tnm-stack">
              <span className="tnm-meta">{t('accountsIdentifier')}</span>
              <span className="tnm-mono">{selected.account}</span>
              {selected.loginUrl ? (
                <>
                  <div className="tnm-divider" />
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      if (selected.loginUrl) bridge.openExternalUrl(selected.loginUrl)
                    }}
                  >
                    <IconExternal size={14} />
                    {t('openExternal')}
                  </Button>
                </>
              ) : null}
            </div>

            <div className="tnm-card tnm-stack">
              <span className="tnm-meta">{t('accountsRecoveryHint')}</span>
              {revealedDetail?.id === selected.id ? (
                <>
                  <p className="tnm-title-md">{revealedDetail.passwordHint || t('accountsNoHint')}</p>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setRevealedDetail(null)
                    }}
                  >
                    {t('accountsHideHint')}
                  </Button>
                </>
              ) : (
                <Button
                  variant="secondary"
                  disabled={revealing}
                  onClick={() => {
                    void handleRevealHint()
                  }}
                >
                  <IconEye size={16} />
                  {t('accountsRevealHint')}
                </Button>
              )}
            </div>
          </div>
        ) : null}
      </BottomSheet>

      {/* Create / Edit Account Sheet */}
      <BottomSheet
        open={formOpen}
        title={editing ? t('edit') : t('accountsNew')}
        onClose={() => {
          setFormOpen(false)
          setPasswordHint('')
        }}
        footer={
          <Button
            block
            variant="primary"
            disabled={busy || (!!editing && hintChanged && !confirmed) || !platform.trim() || !account.trim()}
            onClick={() => {
              void handleSave()
            }}
          >
            {t('save')}
          </Button>
        }
      >
        <div className="tnm-stack">
          <div className="tnm-field">
            <label className="tnm-label">{t('accountsPlatform')}</label>
            <input
              type="text"
              className="tnm-input"
              value={platform}
              onChange={(e) => {
                setPlatform(e.target.value)
              }}
            />
          </div>
          <div className="tnm-field">
            <label className="tnm-label">{t('accountsIdentifier')}</label>
            <input
              type="text"
              className="tnm-input"
              value={account}
              onChange={(e) => {
                setAccount(e.target.value)
              }}
            />
          </div>
          <div className="tnm-field">
            <label className="tnm-label">URL ({t('optional')})</label>
            <input
              type="url"
              className="tnm-input"
              value={loginUrl}
              onChange={(e) => {
                setLoginUrl(e.target.value)
              }}
            />
          </div>
          <div className="tnm-field">
            <label className="tnm-label">
              {t('accountsRecoveryHint')} ({t('optional')})
            </label>
            {editing && <span className="tnm-meta">{t('keepHint')}</span>}
            <textarea
              className="tnm-textarea"
              value={passwordHint}
              onChange={(e) => {
                setPasswordHint(e.target.value)
                setHintChanged(true)
                setConfirmed(false)
              }}
            />
            {editing && (
              <Button
                size="sm"
                onClick={() => {
                  setPasswordHint('')
                  setHintChanged(true)
                  setConfirmed(false)
                }}
              >
                {t('clearHint')}
              </Button>
            )}
            {editing && hintChanged && (
              <label>
                <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
                {t('confirmHint')}
              </label>
            )}
          </div>
          <div className="tnm-field">
            <label>
              {t('accountTags')}
              <input className="tnm-input" value={tags} onChange={e => setTags(e.target.value)} />
            </label>
          </div>
        </div>
      </BottomSheet>
    </div>
  )
}
