/** Host-managed HTTPS listeners and the current browser's sign-out control. */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { z } from 'zod'
import {
  Button,
  EmptyState,
  IconCopyOutlineRegular,
  IconDownloadOutlineRegular,
  IconGlobeOutlineMedium,
  IconLinkOutlineRegular,
  IconRefreshOutlineRegular,
  InlineNotice,
  Input,
  ListSkeleton,
  Select,
  StateDot,
  Tag,
  type ButtonTone,
  type ButtonVariant,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { NotificationLocaleKey } from './locales.ts'
import { CopyableField, SettingsActionButton, formatSettingsTimestamp } from './SettingsWidgets.tsx'
import css from './PhoneSettings.module.css'

const status = z.object({
  port: z.int(),
  interfaces: z.array(z.object({ name: z.string(), address: z.ipv4(), tailscale: z.boolean().optional() })),
  fingerprint: z.string().optional(),
  exported: z.string().optional(),
  endpoints: z.array(z.object({
    origin: z.url(), port: z.int(), active: z.boolean(), issue: z.string().optional(), kind: z.string(),
  })),
  invitation: z.object({
    url: z.url(),
    expiresAt: z.int(),
    id: z.string(),
    mobileWeb: z.object({ uri: z.url(), qrDataUrl: z.string().min(1) }).optional(),
    mobilePairing: z.object({
      uri: z.string().min(1),
      qrDataUrl: z.string().min(1),
      caFingerprint256: z.string().optional(),
    }).optional(),
  }).optional(),
  devices: z.array(z.object({
    id: z.uuid(), online: z.boolean(), origin: z.url(), name: z.string(), expiresAt: z.int(), lastSeen: z.int().optional(),
  })),
})
type Status = z.infer<typeof status>

function endpointKindKey(kind: string): NotificationLocaleKey {
  if (kind === 'custom') return 'custom'
  if (kind === 'tailscale-serve') return 'serve'
  return 'lan'
}

/**
 * Render the settings navigation icon for Remote access.
 * @param props - Slot-supplied icon dimensions.
 * @returns Globe glyph matching settings rail stroke weight.
 */
export function RemoteSectionIcon({ size }: PropsRuntime<'settings.section.icon'>) {
  return <IconGlobeOutlineMedium size={size} />
}

/**
 * Offer only browser-local actions on enrolled devices, and listener/device management on the host.
 * @param props - Client locale and carrier identity.
 * @returns Settings content for the current carrier.
 */
export function RemoteSettings({ t, device }: PropsLocale<'trueNorthNotifications'> & InjectFace<{ device: boolean }>) {
  const [state, set] = useState<Status>()
  const [busy, lock] = useState(!device)
  const [feedback, notice] = useState<'copied' | 'remoteError'>()
  const [kind, mode] = useState('local')
  const [confirm, ask] = useState(false)
  const [invitation, show] = useState<Status['invitation']>()
  const [now, tick] = useState(Date.now)

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      notice('copied')
    } catch (_error) {
      notice('remoteError')
    }
  }

  const run = useCallback(async (action: string, args: object = {}) => {
    lock(true)
    notice(undefined)
    ask(false)
    try {
      const response = await fetch(device ? 'auth/logout' : 'api/remote-access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...args }),
        redirect: 'error',
        cache: 'no-store',
      })
      if (!response.ok) throw new Error('Remote access request failed')
      if (device) {
        location.replace('/pair')
        return
      }
      const data = status.parse(await response.json())
      set(data)
      if (data.invitation) {
        tick(Date.now())
        show(data.invitation)
        await copy(data.invitation.url)
      } else if (['cancel', 'stop', 'disable', 'enable', 'revoke'].includes(action)) {
        show(undefined)
      }
    } catch (_error) {
      notice('remoteError')
    } finally {
      lock(false)
    }
  }, [device])

  useEffect(() => {
    if (!device) void run('status')
  }, [device, run])

  useEffect(() => {
    if (!invitation) return
    const timer = setInterval(() => {
      tick(Date.now())
      if (Date.now() >= invitation.expiresAt) show(undefined)
    }, 1000)
    return () => { clearInterval(timer) }
  }, [invitation])

  const button = (
    label: NotificationLocaleKey,
    click: () => void,
    options: { variant?: ButtonVariant; tone?: ButtonTone; icon?: ReactNode } = {},
  ) => (
    <SettingsActionButton
      label={t(label)}
      disabled={busy}
      onClick={click}
      variant={options.variant}
      tone={options.tone}
      icon={options.icon}
    />
  )

  if (device) {
    return (
      <div className={css.page}>
        <section className={css.card} aria-labelledby="tn-remote-device-heading">
          <div className={css.cardHeader}>
            <div className={css.headingGroup}>
              <div className={css.titleRow}>
                <h2 className={css.title} id="tn-remote-device-heading">{t('remote')}</h2>
                <Tag tone="success">{t('connected')}</Tag>
              </div>
            </div>
            <div className={css.headerActions}>
              {button('logout', () => void run('logout'), { tone: 'danger' })}
            </div>
          </div>
          <CopyableField
            label={t('hostOrigin')}
            value={location.origin}
            copyLabel={t('copyValue')}
            copiedLabel={t('copiedValue')}
          />
          <InlineNotice tone="info">{t('install')}</InlineNotice>
          {feedback === 'remoteError' && <InlineNotice tone="danger">{t('remoteError')}</InlineNotice>}
        </section>
      </div>
    )
  }

  if (!state && busy) {
    return (
      <div className={css.page}>
        <ListSkeleton label={t('loading')} />
      </div>
    )
  }

  if (!state) {
    return (
      <div className={css.page}>
        <InlineNotice
          tone="danger"
          action={button('status', () => void run('status'), { icon: <IconRefreshOutlineRegular size={14} /> })}
        >
          {t('remoteError')}
        </InlineNotice>
      </div>
    )
  }

  const activeCount = state.endpoints.filter(item => item.active).length
  const hasIssues = state.endpoints.some(item => Boolean(item.issue))
  const statusTone = activeCount > 0 ? 'success' : hasIssues ? 'warning' : 'neutral'
  const statusLabel = activeCount > 0
    ? t('activeCount', { count: activeCount })
    : hasIssues
      ? t('issueBadge')
      : t('disabled')
  const missingInterfaces = kind !== 'tailscale-serve' && state.interfaces.length === 0

  return (
    <div className={css.page}>
      <section className={css.card} aria-labelledby="tn-remote-heading">
        <div className={css.cardHeader}>
          <div className={css.headingGroup}>
            <div className={css.titleRow}>
              <h2 className={css.title} id="tn-remote-heading">{t('remote')}</h2>
              <Tag tone={statusTone}>{statusLabel}</Tag>
            </div>
            <p className={css.description}>{t('remoteHelp')}</p>
          </div>
          <div className={css.headerActions}>
            {button('status', () => void run('status'), { icon: <IconRefreshOutlineRegular size={14} /> })}
            {state.endpoints.length > 0 && button('stopAll', () => void run('stop'), { tone: 'danger' })}
          </div>
        </div>

        {feedback === 'copied' && <InlineNotice tone="success" role="status">{t('copied')}</InlineNotice>}
        {feedback === 'remoteError' && <InlineNotice tone="danger">{t('remoteError')}</InlineNotice>}

        {invitation && (() => {
          const { mobilePairing, mobileWeb } = invitation
          return (
            <div className={css.invitationBanner}>
              <div className={css.invitationHeader}>
                <div className={css.invitationMeta}>
                  <span className={css.subTitle}>{t('invitationTitle')}</span>
                  <span className={css.countdown}>
                    {t('linkExpires', { count: Math.max(0, Math.ceil((invitation.expiresAt - now) / 1000)) })}
                  </span>
                </div>
                <div className={css.row}>
                  {button('copy', () => void copy(invitation.url), { icon: <IconCopyOutlineRegular size={14} /> })}
                  {mobilePairing && button('copyMobilePair', () => void copy(mobilePairing.uri), {
                    icon: <IconCopyOutlineRegular size={14} />,
                  })}
                  {button('cancelLink', () => void run('cancel', { id: invitation.id }), { tone: 'danger' })}
                </div>
              </div>
              {mobileWeb && (
                <div className={css.qrLayout}>
                  <div className={css.qrFrame}>
                    <img className={css.qrImage} alt={t('mobileWebHint')} src={mobileWeb.qrDataUrl} />
                  </div>
                  <div className={css.qrBody}>
                    <p className={css.description}>{t('mobileWebHint')}</p>
                    {button('copyMobileWeb', () => void copy(mobileWeb.uri))}
                  </div>
                </div>
              )}
              {mobilePairing && (
                <div className={css.qrLayout}>
                  <div className={css.qrFrame}>
                    <img
                      className={css.qrImage}
                      alt={t('mobilePairQrAlt')}
                      src={mobilePairing.qrDataUrl}
                    />
                  </div>
                  <div className={css.qrBody}>
                    <p className={css.description}>{t('mobilePairHint')}</p>
                  </div>
                </div>
              )}
              {feedback === 'remoteError' && (
                <div className={css.codeBox}>
                  <code className={css.codeText}>{invitation.url}</code>
                </div>
              )}
            </div>
          )
        })()}

        {state.endpoints.length > 0 && (
          <div className={css.stack}>
            <h3 className={css.subTitle}>{t('listenersTitle')}</h3>
            {state.endpoints.map(item => (
              <div key={item.origin} className={css.endpointCard}>
                <div className={css.endpointTop}>
                  <div className={css.endpointIdentity}>
                    <StateDot state={item.active ? 'done' : item.issue ? 'error' : 'idle'} size={8} />
                    <code className={css.originText}>{item.origin}</code>
                    <Tag tone="neutral">{t(endpointKindKey(item.kind))}</Tag>
                  </div>
                  <div className={css.row}>
                    {item.active && button('invite', () => void run('invite', { origin: item.origin }), {
                      variant: 'primary',
                      icon: <IconLinkOutlineRegular size={14} />,
                    })}
                    {item.active && button('copy', () => void copy(item.origin), {
                      icon: <IconCopyOutlineRegular size={14} />,
                    })}
                    {button('disable', () => void run('disable', { origin: item.origin }), { tone: 'danger' })}
                  </div>
                </div>
                {item.kind === 'tailscale-serve' && (
                  <CopyableField
                    label={t('serveCommandLabel')}
                    value={t('serveCommand', { port: String(item.port) })}
                    copyLabel={t('copyValue')}
                    copiedLabel={t('copiedValue')}
                  />
                )}
                {item.issue && (
                  <InlineNotice tone="danger">
                    {t(item.issue === 'interface' ? 'interfaceError' : item.issue === 'port' ? 'portError' : 'listenerError')}
                  </InlineNotice>
                )}
              </div>
            ))}
          </div>
        )}

        <div className={css.subPanel}>
          <h3 className={css.subTitle}>{t('addListener')}</h3>
          <form
            className={css.form}
            onSubmit={(event) => {
              event.preventDefault()
              const fields = Object.fromEntries(new FormData(event.currentTarget))
              void run('enable', { endpoint: { ...fields, kind, port: Number(fields.port) } })
            }}
          >
            {kind === 'tailscale-serve' && <InlineNotice tone="info">{t('serveHelp')}</InlineNotice>}
            {missingInterfaces && <InlineNotice tone="warning">{t('noInterfaces')}</InlineNotice>}
            <div className={css.formGrid}>
              <label className={css.field}>
                <span className={css.fieldLabel}>{t('mode')}</span>
                <Select
                  className={css.fieldControl}
                  value={kind}
                  disabled={busy}
                  onChange={(event) => { mode(event.target.value) }}
                >
                  <option value="local">{t('lan')}</option>
                  <option value="custom">{t('custom')}</option>
                  <option value="tailscale-serve">{t('serve')}</option>
                </Select>
              </label>

              {kind !== 'tailscale-serve' && (
                <label className={css.field}>
                  <span className={css.fieldLabel}>{t('network')}</span>
                  <Select
                    className={css.fieldControl}
                    required
                    name="address"
                    disabled={busy || missingInterfaces}
                  >
                    {state.interfaces.map(row => (
                      <option key={row.address} value={row.address}>
                        {row.tailscale
                          ? `${row.address} · ${row.name} (${t('tailscaleTag')})`
                          : `${row.address} · ${row.name}`}
                      </option>
                    ))}
                  </Select>
                </label>
              )}

              {kind !== 'local' && (
                <label className={css.field}>
                  <span className={css.fieldLabel}>{t('domain')}</span>
                  <Input
                    className={css.fieldControl ?? ''}
                    name="domain"
                    placeholder={t('domainPlaceholder')}
                    disabled={busy}
                    required
                  />
                </label>
              )}

              <label className={css.field}>
                <span className={css.fieldLabel}>{t('port')}</span>
                <Input
                  className={css.fieldControl ?? ''}
                  type="number"
                  name="port"
                  min={1}
                  max={65535}
                  disabled={busy}
                  required
                  defaultValue={state.port}
                />
              </label>

              {kind === 'custom' && (
                <>
                  <label className={`${css.field} ${css.fieldFull}`}>
                    <span className={css.fieldLabel}>{t('certFile')}</span>
                    <Input
                      className={css.fieldControl ?? ''}
                      name="certFile"
                      placeholder={t('certPlaceholder')}
                      disabled={busy}
                      required
                    />
                  </label>
                  <label className={`${css.field} ${css.fieldFull}`}>
                    <span className={css.fieldLabel}>{t('keyFile')}</span>
                    <Input
                      className={css.fieldControl ?? ''}
                      name="keyFile"
                      placeholder={t('keyPlaceholder')}
                      disabled={busy}
                      required
                    />
                  </label>
                </>
              )}
            </div>
            <div className={css.formFooter}>
              <Button size="sm" variant="primary" type="submit" disabled={busy || missingInterfaces}>
                {t('add')}
              </Button>
            </div>
          </form>
        </div>
      </section>

      {state.fingerprint && (
        <section className={css.card} aria-labelledby="tn-remote-ca-heading">
          <div className={css.cardHeader}>
            <div className={css.headingGroup}>
              <h2 className={css.title} id="tn-remote-ca-heading">{t('caTitle')}</h2>
              <p className={css.description}>{t('caHelp')}</p>
            </div>
            <div className={css.headerActions}>
              {button('exportCa', () => void run('export'), { icon: <IconDownloadOutlineRegular size={14} /> })}
            </div>
          </div>
          <CopyableField
            label={t('fingerprint')}
            value={state.fingerprint}
            copyLabel={t('copyValue')}
            copiedLabel={t('copiedValue')}
          />
          {state.exported && (
            <CopyableField
              label={t('exportedPath')}
              value={state.exported}
              copyLabel={t('copyValue')}
              copiedLabel={t('copiedValue')}
            />
          )}
        </section>
      )}

      <section className={css.card} aria-labelledby="tn-remote-devices-heading">
        <div className={css.cardHeader}>
          <div className={css.headingGroup}>
            <div className={css.titleRow}>
              <h2 className={css.title} id="tn-remote-devices-heading">{t('devices')}</h2>
              {state.devices.length > 0 && (
                <Tag tone="neutral">{t('deviceCount', { count: state.devices.length })}</Tag>
              )}
            </div>
          </div>
          {state.devices.length > 0 && (
            <div className={css.headerActions}>
              {confirm ? (
                <>
                  {button('confirmAll', () => void run('revoke', { id: 'all' }), { variant: 'primary', tone: 'danger' })}
                  {button('cancel', () => { ask(false) })}
                </>
              ) : (
                button('forgetAll', () => { ask(true) }, { tone: 'danger' })
              )}
            </div>
          )}
        </div>

        {!state.devices.length ? (
          <EmptyState compact title={t('none')} />
        ) : (
          <div className={css.stack}>
            {state.devices.map(row => (
              <div key={row.id + row.name} className={css.deviceCard}>
                <form
                  className={css.deviceForm}
                  onSubmit={(event) => {
                    event.preventDefault()
                    void run('rename', { id: row.id, name: new FormData(event.currentTarget).get('name') })
                  }}
                >
                  <div className={css.deviceStatusRow}>
                    <label className={css.fieldLabel} htmlFor={`tn-device-${row.id}`}>{t('deviceName')}</label>
                    <StateDot state={row.online ? 'done' : 'idle'} size={8} />
                    <Tag tone={row.online ? 'success' : 'neutral'}>{t(row.online ? 'online' : 'offline')}</Tag>
                  </div>
                  <div className={css.deviceControlRow}>
                    <div className={css.deviceInputWrap}>
                      <Input
                        id={`tn-device-${row.id}`}
                        className={css.fieldControl ?? ''}
                        name="name"
                        required
                        maxLength={128}
                        disabled={busy}
                        defaultValue={row.name}
                      />
                    </div>
                    <div className={css.deviceActions}>
                      <Button size="sm" variant="outline" type="submit" disabled={busy}>{t('rename')}</Button>
                      {button('forget', () => void run('revoke', { id: row.id }), { tone: 'danger' })}
                    </div>
                  </div>
                  <div className={css.deviceMeta}>
                    <span className={css.deviceMetaItem}>
                      <span className={css.deviceOrigin}>{row.origin}</span>
                    </span>
                    {row.lastSeen && (
                      <span className={css.deviceMetaItem}>
                        <span>{t('lastSeen')}</span>
                        <span>·</span>
                        <span>{formatSettingsTimestamp(row.lastSeen)}</span>
                      </span>
                    )}
                    <span className={css.deviceMetaItem}>
                      <span>{t('expires')}</span>
                      <span>·</span>
                      <span>{formatSettingsTimestamp(row.expiresAt)}</span>
                    </span>
                  </div>
                </form>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
