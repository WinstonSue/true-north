/** Mobile Companion Settings tab: iOS inset-grouped host connection, appearance, language, and diagnostics (zero host-admin controls). */
import { useState } from 'react'
import { useMobileApp, useMobileRuntime, useObservable } from '../../runtime/app-controller.tsx'
import { useMobileNavigation } from '../../router/navigation.tsx'
import { BottomSheet, Button, SegmentedControl, TopBar } from '../../ui/Components.tsx'
import { BrandMark } from '../../ui/BrandMark.tsx'
import {
  IconChevronRight,
  IconRefresh,
  IconServer,
  IconThemeDark,
  IconThemeLight,
  IconThemeSystem,
} from '../../ui/Icons.tsx'
import { HostSwitcherSheet } from '../pairing/HostSwitcherSheet.tsx'

export function SettingsTab() {
  const {
    appInfo,
    bridge,
    hosts,
    activeHost,
    locale,
    theme,
    setLocale,
    setTheme,
    logoutActiveHost,
    t,
  } = useMobileApp()
  const runtime = useMobileRuntime()
  const { openAddHost } = useMobileNavigation()

  const connState = useObservable(runtime?.connection.state, undefined)
  const [showHosts, setShowHosts] = useState(false)
  const [confirmLogout, setConfirmLogout] = useState(false)
  const web = appInfo?.platform === 'web'
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)

  const stateTone = connState === 'connected'
    ? 'success'
    : connState === 'connecting'
      ? 'warning'
      : 'danger'

  const stateLabel = connState === 'connected'
    ? t('statusConnected')
    : connState === 'connecting'
      ? t('statusConnecting')
      : t('statusDisconnected')

  const handleLogout = async (): Promise<void> => {
    setBusy(true)
    try {
      await logoutActiveHost()
      setConfirmLogout(false)
    } catch (error) {
      console.error('Sign-out failed', error)
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="tnm-page">
      <TopBar title={t('settingsTitle')} />

      <div className="tnm-scroll tnm-scroll-tab">
        <div className="tnm-stack-lg">
          {/* Active Desktop Host (clean inset-grouped list) */}
          <section className="tnm-stack">
            <div className="tnm-section-header">
              <h2 className="tnm-section-title">{t('settingsSectionHost')}</h2>
              <span className="tnm-meta">{t('settingsCompanionBadge')}</span>
            </div>

            {activeHost ? (
              <div className="tnm-list-group">
                <div className="tnm-settings-host-head">
                  <span className="tnm-settings-host-icon" data-dsw-accent="blue">
                    <IconServer size={18} />
                  </span>
                  <div className="tnm-settings-host-info">
                    <div className="tnm-row-between" style={{ gap: 8 }}>
                      <span className="tnm-title-md tnm-truncate">{activeHost.name}</span>
                      <span className="tnm-settings-status">
                        <span className="tnm-dot" data-tone={stateTone} />
                        <span>{stateLabel}</span>
                      </span>
                    </div>
                    <div className="tnm-meta tnm-truncate" style={{ marginTop: 2 }}>
                      {!web && <><span className="tnm-mono">{activeHost.origin}</span>{' · '}</>}
                      <span>{activeHost.caFingerprint256 ? t('hostsPinnedLan') : t('hostsSystemTls')}</span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  className="tnm-list-action"
                  onClick={() => { if (web) location.assign('/'); else setShowHosts(true) }}
                >
                  <span>{t(web ? 'webDesktop' : 'switchHost')}</span>
                  <span className="tnm-list-action-right tnm-tabular">
                    {!web && <span>{String(hosts.length)}</span>}
                    <IconChevronRight size={15} />
                  </span>
                </button>

                {web && !window.matchMedia('(display-mode: standalone)').matches && (
                  <p className="tnm-meta" style={{ paddingInline: 16 }}>{t('webInstall')}</p>
                )}
                <button
                  type="button"
                  className="tnm-list-action"
                  onClick={() => { runtime?.reconnect() }}
                >
                  <span>{t('reconnectNow')}</span>
                  <span className="tnm-list-action-right">
                    <IconRefresh size={15} />
                  </span>
                </button>

                <button
                  type="button"
                  className="tnm-list-action"
                  data-tone="danger"
                  onClick={() => { setFailed(false); setConfirmLogout(true) }}
                >
                  <span>{t(web ? 'webLogout' : 'hostsLogout')}</span>
                </button>
              </div>
            ) : (
              <Button variant="primary" block onClick={() => { openAddHost(true) }}>
                {t('hostsAddNew')}
              </Button>
            )}
            <p className="tnm-settings-footnote">{t('settingsCompanionNote')}</p>
          </section>

          {/* Appearance */}
          <section className="tnm-stack">
            <div className="tnm-section-header">
              <h2 className="tnm-section-title">{t('settingsSectionAppearance')}</h2>
            </div>
            <SegmentedControl
              value={theme}
              options={[
                { value: 'system', label: t('settingsThemeSystem'), icon: <IconThemeSystem size={14} /> },
                { value: 'light', label: t('settingsThemeLight'), icon: <IconThemeLight size={14} /> },
                { value: 'dark', label: t('settingsThemeDark'), icon: <IconThemeDark size={14} /> },
              ]}
              onChange={setTheme}
            />
          </section>

          {/* Language */}
          <section className="tnm-stack">
            <div className="tnm-section-header">
              <h2 className="tnm-section-title">{t('settingsSectionLanguage')}</h2>
            </div>
            <SegmentedControl
              value={locale}
              options={[
                { value: 'zh', label: t('settingsLangZh') },
                { value: 'en', label: t('settingsLangEn') },
              ]}
              onChange={setLocale}
            />
          </section>

          {/* Diagnostics */}
          <section className="tnm-stack">
            <div className="tnm-section-header">
              <h2 className="tnm-section-title">{t('settingsSectionAbout')}</h2>
            </div>
            <div className="tnm-list-group">
              <div className="tnm-settings-about-head">
                <BrandMark size={32} />
                <div>
                  <div className="tnm-title-md">{t('appName')}</div>
                  <div className="tnm-meta">{t(appInfo.platform === 'android' ? 'androidSubtitle' : 'appSubtitle')}</div>
                </div>
              </div>
              <div className="tnm-list-kv">
                <span className="tnm-meta">{t('settingsAppVersion')}</span>
                <span className="tnm-mono tnm-tabular">{appInfo.version} ({appInfo.platform})</span>
              </div>
              {bridge.isNativeTauri && <Button block onClick={() => window.dispatchEvent(new Event('tnm-check-release'))}>
                {t('releaseCheck')}
              </Button>}
              <div className="tnm-list-kv">
                <span className="tnm-meta">{t('settingsTransportMode')}</span>
                <span className="tnm-meta">
                  {web ? t('hostsSystemTls') : bridge.isNativeTauri ? t('settingsTransportTauri') : t('settingsTransportBrowser')}
                </span>
              </div>
              <div className="tnm-list-kv">
                <span className="tnm-meta">{t('settingsConnectionState')}</span>
                <span className="tnm-meta">{connState ?? 'idle'}</span>
              </div>
            </div>
          </section>
        </div>
      </div>

      <HostSwitcherSheet open={showHosts} onClose={() => { setShowHosts(false) }} />

      <BottomSheet
        open={confirmLogout}
        title={t(web ? 'webLogout' : 'hostsLogout')}
        onClose={() => { setConfirmLogout(false) }}
        footer={
          <>
            <Button block variant="secondary" onClick={() => { setConfirmLogout(false) }}>
              {t('cancel')}
            </Button>
            <Button block variant="danger" disabled={busy} onClick={() => { void handleLogout() }}>
              {t('confirm')}
            </Button>
          </>
        }
      >
        <p className="tnm-subtitle">{t(failed ? 'webError' : 'hostsLogoutConfirm')}</p>
      </BottomSheet>
    </div>
  )
}
