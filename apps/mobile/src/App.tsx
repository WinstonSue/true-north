/** Root True North Mobile Companion App: pairing gate, adaptive navigation, stack views, and host interaction overlays. */
import { useEffect, type ReactNode } from 'react'
import type { MobileBridge } from './bridge/types.ts'
import { AccountsPage } from './features/accounts/AccountsPage.tsx'
import { AutomationPage } from './features/automation/AutomationPage.tsx'
import { ChatDetailPage } from './features/chat/ChatDetailPage.tsx'
import { ChatTab } from './features/chat/ChatTab.tsx'
import { InteractionSheets } from './features/chat/InteractionSheets.tsx'
import { ExpensePage } from './features/expense/ExpensePage.tsx'
import { GrowthTab } from './features/growth/GrowthTab.tsx'
import { HomeTab } from './features/home/HomeTab.tsx'
import { HubTab } from './features/hub/HubTab.tsx'
import { InboxTab } from './features/inbox/InboxTab.tsx'
import { InventoryPage } from './features/inventory/InventoryPage.tsx'
import { LibraryPage } from './features/library/LibraryPage.tsx'
import { PairingScreen } from './features/pairing/PairingScreen.tsx'
import { SettingsTab } from './features/settings/SettingsTab.tsx'
import { TravelPage } from './features/travel/TravelPage.tsx'
import {
  MobileNavigationProvider,
  useMobileNavigation,
  type MobileStackRoute,
  type MobileTabId,
} from './router/navigation.tsx'
import {
  MobileAppProvider,
  useMobileApp,
  useMobileResource,
  useMobileRuntime,
  useObservable,
} from './runtime/app-controller.tsx'
import { ReleaseNotice } from './ui/ReleaseNotice.tsx'
import { Button, SkeletonList, ToastHost, TopBar } from './ui/Components.tsx'
import {
  IconChat,
  IconHome,
  IconHub,
  IconInbox,
  IconSettings,
} from './ui/Icons.tsx'

function renderStackRoute(route: MobileStackRoute) {
  switch (route.kind) {
    case 'chat-detail':
      return <ChatDetailPage key={route.sessionId} sessionId={route.sessionId} />
    case 'growth':
      return (
        <GrowthTab
          initialSubTab={route.subTab}
          focusId={route.focusId}
          autoCreate={route.autoCreate}
          autoFocus={route.autoFocus}
        />
      )
    case 'expense':
      return <ExpensePage initialSubTab={route.subTab} autoCreate={route.autoCreate} />
    case 'inventory':
      return <InventoryPage />
    case 'library':
      return <LibraryPage />
    case 'travel':
      return <TravelPage focusId={route.focusId} />
    case 'accounts':
      return <AccountsPage />
    case 'automation':
      return <AutomationPage initialSubTab={route.subTab} />
    default:
      return null
  }
}

function AuthenticatedShell() {
  const { t, appInfo, runtimeError, reverifyActiveHost } = useMobileApp()
  const runtime = useMobileRuntime()
  const { activeTab, selectTab, stack, showAddHost, openAddHost } = useMobileNavigation()

  const connState = useObservable(runtime?.connection.state, undefined)
  const inboxSnap = useMobileResource(
    'true-north-notifications',
    runtime ? 'dsh-resource://true-north-notifications/inbox?offset=0' : null,
  )
  const unreadCount = inboxSnap.value?.unreadCount ?? 0

  if (showAddHost) {
    return (
      <PairingScreen
        mode="add-host"
        onClose={() => { openAddHost(false) }}
      />
    )
  }

  const topRoute = stack[stack.length - 1]
  const split = appInfo.platform === 'android' && (activeTab === 'hub' || activeTab === 'chat')
  if (topRoute && appInfo.platform !== 'android') {
    return (
      <>
        {renderStackRoute(topRoute)}
        <InteractionSheets />
      </>
    )
  }

  const tabs: readonly {
    readonly id: MobileTabId
    readonly label: string
    readonly icon: (active: boolean) => ReactNode
    readonly badge?: number
  }[] = [
    { id: 'home', label: t('tabHome'), icon: active => <IconHome size={20} weight={active ? 'medium' : 'regular'} /> },
    { id: 'hub', label: t('tabHub'), icon: active => <IconHub size={20} weight={active ? 'medium' : 'regular'} /> },
    { id: 'chat', label: t('tabChat'), icon: active => <IconChat size={20} weight={active ? 'medium' : 'regular'} /> },
    { id: 'inbox', label: t('tabInbox'), icon: active => <IconInbox size={20} weight={active ? 'medium' : 'regular'} />, badge: unreadCount },
    { id: 'settings', label: t('tabSettings'), icon: active => <IconSettings size={20} weight={active ? 'medium' : 'regular'} /> },
  ]

  const showBanner = Boolean(runtimeError) || (connState !== undefined && connState !== 'connected')

  return (
    <div className={split ? 'tnm-shell tnm-adaptive' : 'tnm-shell'} data-detail={Boolean(topRoute)} data-platform={appInfo.platform}>
      {showBanner ? (
        <div
          className="tnm-status-banner"
          data-tone={runtimeError || connState === 'disconnected' ? 'danger' : undefined}
          role="status"
        >
          <span>
            {runtimeError
              ? runtimeError
              : connState === 'disconnected'
                ? t('statusDisconnected')
                : t('statusConnecting')}
          </span>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              if (runtime) runtime.reconnect()
              else void reverifyActiveHost()
            }}
          >
            {t('reconnectNow')}
          </Button>
        </div>
      ) : null}

      <main className="tnm-main">
        {topRoute && !split ? renderStackRoute(topRoute) : (
          <>
            {activeTab === 'home' ? <HomeTab /> : null}
            {activeTab === 'hub' ? <HubTab /> : null}
            {activeTab === 'chat' ? <ChatTab /> : null}
            {activeTab === 'inbox' ? <InboxTab /> : null}
            {activeTab === 'settings' ? <SettingsTab /> : null}
          </>
        )}
      </main>

      <nav className="tnm-tabbar" aria-label={t('appName')}>
        {tabs.map((tab) => {
          const active = activeTab === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              className="tnm-tab-btn"
              aria-label={tab.label}
              aria-current={active ? 'page' : undefined}
              onClick={() => { selectTab(tab.id) }}
            >
              <span className="tnm-tab-icon-wrap">
                {tab.icon(active)}
                {tab.badge && tab.badge > 0 ? (
                  <span className="tnm-tab-badge">
                    {tab.badge > 99 ? '99+' : String(tab.badge)}
                  </span>
                ) : null}
              </span>
              <span>{tab.label}</span>
            </button>
          )
        })}
      </nav>

      {split ? (
        <section className="tnm-detail">
          {topRoute ? renderStackRoute(topRoute) : (
            <p className="tnm-meta">{t(activeTab === 'chat' ? 'selectSessionHint' : 'selectModuleHint')}</p>
          )}
        </section>
      ) : null}
      <InteractionSheets />
    </div>
  )
}

function MobileRouterGate() {
  const { authState, t, appInfo, activeHost } = useMobileApp()
  const { stack, pop, showAddHost, openAddHost } = useMobileNavigation()
  useEffect(() => {
    if (appInfo.platform !== 'android') return
    function back(event: Event) {
      const dismiss = Array.from(document.querySelectorAll<HTMLButtonElement>(
        '.tnm-sheet-header button, .tnm-scanner button',
      )).at(-1)
      if (dismiss) dismiss.click()
      else if (showAddHost) openAddHost(false)
      else if (stack.length) pop()
      else return
      event.preventDefault()
    }
    window.addEventListener('tnm-back', back)
    return () => window.removeEventListener('tnm-back', back)
  }, [appInfo.platform, stack, pop, showAddHost, openAddHost])

  if (authState === 'checking') {
    return (
      <div className="tnm-shell">
        <TopBar title={t('appName')} subtitle={t('statusConnecting')} />
        <div className="tnm-scroll">
          <SkeletonList count={4} />
        </div>
      </div>
    )
  }

  if (authState === 'unpaired') {
    return <PairingScreen mode="onboarding" />
  }

  if (authState === 'unauthorized') {
    return <PairingScreen mode="onboarding" notice={t('statusUnauthorized')} />
  }

  return <AuthenticatedShell key={activeHost?.id} />
}

/**
 * Top-level True North Mobile Companion application component.
 * @param props - Optional bridge override for unit/component testing.
 * @returns Mounted mobile companion app tree.
 */
export function MobileApp({ bridge }: { readonly bridge?: MobileBridge } = {}) {
  return (
    <MobileNavigationProvider>
      <MobileAppProvider bridge={bridge}>
        <MobileRouterGate />
        <ReleaseNotice />
        <ToastHost />
      </MobileAppProvider>
    </MobileNavigationProvider>
  )
}
