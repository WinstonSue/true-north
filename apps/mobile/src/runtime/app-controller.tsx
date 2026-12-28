/** Root mobile application controller managing pairing state, host switching, runtime lifecycle, locale, theme, and toasts. */
import { productVersion } from '../product-version.ts'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import type { ResourceProtocol, ResourceProtocolMap, ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { PairedHost } from '@deepseek-ai/dsh-true-north-client-core/pairing'
import { clearOfflineArticles } from '../features/library/offline.ts'
import { resolveMobileBridge } from '../bridge/index.ts'
import type { MobileAppInfo, MobileBridge, PairExchangeRequest } from '../bridge/types.ts'
import { en as mobileEn, zh as mobileZh, type MobileLocaleKey } from '../locales/mobile.ts'
import { useMobileNavigation } from '../router/navigation.tsx'
import { bootMobileRuntime, type MobileLocale, type MobileSessionRuntime } from './mobile-runtime.ts'

export type MobileThemeMode = 'system' | 'light' | 'dark'
export type MobileAuthState = 'checking' | 'unpaired' | 'unauthorized' | 'authenticated'

export interface MobileToastItem {
  readonly id: number
  readonly tone: 'default' | 'success' | 'danger'
  readonly message: string
}

const THEME_STORAGE_KEY = 'true_north_mobile_theme'
const LOCALE_STORAGE_KEY = 'true_north_mobile_locale'

function initialTheme(): MobileThemeMode {
  try {
    const stored = globalThis.localStorage.getItem(THEME_STORAGE_KEY)
    if (stored === 'light' || stored === 'dark' || stored === 'system') return stored
  } catch (_err) {
    // Ignore restricted storage access.
  }
  return 'system'
}

function initialLocale(): MobileLocale {
  try {
    const stored = globalThis.localStorage.getItem(LOCALE_STORAGE_KEY)
    if (stored === 'zh' || stored === 'en') return stored
  } catch (_err) {
    // Ignore restricted storage access.
  }
  const navLang = typeof navigator !== 'undefined' ? navigator.language.toLowerCase() : 'zh'
  return navLang.startsWith('zh') ? 'zh' : 'en'
}

function resolveAppliedTheme(mode: MobileThemeMode): 'light' | 'dark' {
  if (mode === 'light' || mode === 'dark') return mode
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }
  return 'light'
}

export interface MobileAppContextValue {
  readonly bridge: MobileBridge
  readonly appInfo: MobileAppInfo
  readonly hosts: readonly PairedHost[]
  readonly activeHost: PairedHost | null
  readonly authState: MobileAuthState
  readonly runtime: MobileSessionRuntime | null
  readonly runtimeError: string | null
  readonly locale: MobileLocale
  readonly theme: MobileThemeMode
  readonly toasts: readonly MobileToastItem[]
  readonly t: (key: MobileLocaleKey) => string
  readonly setLocale: (locale: MobileLocale) => void
  readonly setTheme: (mode: MobileThemeMode) => void
  readonly pushToast: (message: string, tone?: MobileToastItem['tone']) => void
  readonly pairHost: (request: PairExchangeRequest) => Promise<PairedHost>
  readonly selectHost: (hostId: string) => Promise<void>
  readonly renameHost: (hostId: string, name: string) => Promise<void>
  readonly removeHost: (hostId: string) => Promise<void>
  readonly logoutActiveHost: () => Promise<void>
  readonly reverifyActiveHost: () => Promise<void>
}

const MobileAppContext = createContext<MobileAppContextValue | null>(null)

export interface MobileAppProviderProps {
  readonly bridge?: MobileBridge | undefined
  readonly children: ReactNode
}

/**
 * Root provider coordinating the native bridge, paired hosts, Cordis runtime, locale, and theme.
 * @param props - Optional bridge override (used in unit/component tests) and child UI tree.
 * @returns Context provider wrapping the mobile app.
 */
export function MobileAppProvider({ bridge: bridgeProp, children }: MobileAppProviderProps) {
  const bridge = useMemo(() => bridgeProp ?? resolveMobileBridge(), [bridgeProp])
  const navigation = useMobileNavigation()

  const [appInfo, setAppInfo] = useState<MobileAppInfo>({ version: productVersion, platform: 'ios' })
  const [hosts, setHosts] = useState<readonly PairedHost[]>([])
  const [activeHostId, setActiveHostId] = useState<string | null>(null)
  const [authState, setAuthState] = useState<MobileAuthState>('checking')
  const [runtime, setRuntime] = useState<MobileSessionRuntime | null>(null)
  const [runtimeError, setRuntimeError] = useState<string | null>(null)
  const [locale, setLocaleState] = useState<MobileLocale>(initialLocale)
  const [theme, setThemeState] = useState<MobileThemeMode>(initialTheme)
  const [toasts, setToasts] = useState<readonly MobileToastItem[]>([])

  const localeRef = useRef<MobileLocale>(locale)
  localeRef.current = locale
  const toastSeqRef = useRef(0)
  const runtimeRef = useRef<MobileSessionRuntime | null>(null)
  const generationRef = useRef(0)

  const activeHost = useMemo(
    () => hosts.find(host => host.id === activeHostId) ?? null,
    [hosts, activeHostId],
  )

  const pushToast = useCallback((message: string, tone: MobileToastItem['tone'] = 'default') => {
    const id = ++toastSeqRef.current
    setToasts(prev => [...prev.slice(-2), { id, tone, message }])
    setTimeout(() => {
      setToasts(prev => prev.filter(item => item.id !== id))
    }, 3200)
  }, [])

  const setLocale = useCallback((next: MobileLocale) => {
    setLocaleState(next)
    try {
      globalThis.localStorage.setItem(LOCALE_STORAGE_KEY, next)
    } catch (_err) {
      // Ignore storage failures.
    }
  }, [])

  const setTheme = useCallback((next: MobileThemeMode) => {
    setThemeState(next)
    try {
      globalThis.localStorage.setItem(THEME_STORAGE_KEY, next)
    } catch (_err) {
      // Ignore storage failures.
    }
  }, [])

  useEffect(() => {
    const syncHairline = (): void => {
      if (typeof document === 'undefined') return
      const dpr = typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0
        ? window.devicePixelRatio
        : 1
      const hairlinePx = Math.max(1, Math.floor(0.5 * dpr)) / dpr
      document.documentElement.style.setProperty('--dsh-hairline-width', `${hairlinePx}px`)
    }
    const apply = (): void => {
      if (typeof document === 'undefined') return
      const applied = resolveAppliedTheme(theme)
      document.documentElement.dataset.theme = applied
      document.documentElement.style.backgroundColor = ''
      document.body?.toggleAttribute('data-ds-dark-theme', applied === 'dark')
      const themeColor = applied === 'dark' ? '#151517' : '#ffffff'
      for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
        meta.setAttribute('content', themeColor)
      }
      syncHairline()
    }
    apply()
    if (typeof window === 'undefined') return
    window.addEventListener('resize', syncHairline)
    if (theme !== 'system' || typeof window.matchMedia !== 'function') {
      return () => { window.removeEventListener('resize', syncHairline) }
    }
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    media.addEventListener('change', apply)
    return () => {
      window.removeEventListener('resize', syncHairline)
      media.removeEventListener('change', apply)
    }
  }, [theme])

  const disposeCurrentRuntime = useCallback(async () => {
    const prev = runtimeRef.current
    runtimeRef.current = null
    setRuntime(null)
    if (prev) await prev.dispose()
  }, [])

  const connectHost = useCallback(async (host: PairedHost | null) => {
    const generation = ++generationRef.current
    await disposeCurrentRuntime()
    setRuntimeError(null)
    if (!host) {
      setAuthState('unpaired')
      return
    }
    setAuthState('checking')
    try {
      const check = await bridge.verifySession(host.id)
      if (generation !== generationRef.current) return
      if (!check.authenticated && check.status === 401) {
        clearOfflineArticles(host.id)
        setAuthState('unauthorized')
        return
      }
      const activeTransport = bridge.createTransport(host, () => {
        if (generation !== generationRef.current) return
        clearOfflineArticles(host.id)
        setAuthState('unauthorized')
      })
      const nextRuntime = await bootMobileRuntime({
        host,
        activeTransport,
        getLocale: () => localeRef.current,
        beginNavigation: navigation.beginNavigation,
        onReportError: (error) => {
          console.error('[mobile-runtime]', error)
        },
      })
      if (generation !== generationRef.current) {
        await nextRuntime.dispose()
        return
      }
      runtimeRef.current = nextRuntime
      setRuntime(nextRuntime)
      setAuthState('authenticated')
    } catch (error) {
      if (generation !== generationRef.current) return
      setRuntimeError(error instanceof Error ? error.message : String(error))
      setAuthState('authenticated')
    }
  }, [bridge, disposeCurrentRuntime, navigation.beginNavigation])

  // Initial startup: load app info and saved host directory.
  useEffect(() => {
    const state = { active: true }
    void (async () => {
      try {
        const [info, directory] = await Promise.all([bridge.appInfo(), bridge.listHosts()])
        if (!state.active) return
        setAppInfo(info)
        setHosts(directory.hosts)
        const selected = directory.selectedId
          ? directory.hosts.find(item => item.id === directory.selectedId) ?? directory.hosts[0] ?? null
          : directory.hosts[0] ?? null
        setActiveHostId(selected?.id ?? null)
        await connectHost(selected)
      } catch (error) {
        if (!state.active) return
        setRuntimeError(error instanceof Error ? error.message : String(error))
        setAuthState('unpaired')
      }
    })()
    return () => {
      state.active = false
      generationRef.current += 1
      void disposeCurrentRuntime()
    }
  }, [bridge, connectHost, disposeCurrentRuntime])

  // Re-verify companion session & nudge reconnect when returning to foreground or regaining network.
  useEffect(() => {
    if (!activeHost || authState !== 'authenticated') return
    let disposed = false
    let checking = false
    const checkOnResume = (): void => {
      if (checking) return
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      checking = true
      const runtime = runtimeRef.current
      void bridge.verifySession(activeHost.id).then((res) => {
        if (disposed || runtime !== runtimeRef.current) return
        if (!res.authenticated && res.status === 401) {
          clearOfflineArticles(activeHost.id)
          setAuthState('unauthorized')
          void disposeCurrentRuntime()
        } else {
          runtimeRef.current?.reconnect()
        }
      }).catch(() => {
        if (!disposed && runtime === runtimeRef.current) runtime?.reconnect()
      }).finally(() => { checking = false })
    }
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', checkOnResume)
    const offerUpdate = (): void => {
      if (window.confirm((localeRef.current === 'zh' ? mobileZh : mobileEn).webUpdate)) location.reload()
    }
    window.addEventListener('tn-mobile-update', offerUpdate)
    window.addEventListener('pageshow', checkOnResume)
    if (typeof window !== 'undefined') window.addEventListener('online', checkOnResume)
    return () => {
      disposed = true
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', checkOnResume)
      window.removeEventListener('tn-mobile-update', offerUpdate)
      window.removeEventListener('pageshow', checkOnResume)
      if (typeof window !== 'undefined') window.removeEventListener('online', checkOnResume)
    }
  }, [activeHost, authState, bridge, disposeCurrentRuntime])

  const pairHost = useCallback(async (request: PairExchangeRequest): Promise<PairedHost> => {
    const paired = await bridge.exchangePairing(request)
    const directory = await bridge.listHosts()
    setHosts(directory.hosts)
    setActiveHostId(paired.id)
    navigation.openAddHost(false)
    navigation.resetStack()
    await connectHost(paired)
    return paired
  }, [bridge, connectHost, navigation])

  const selectHost = useCallback(async (hostId: string): Promise<void> => {
    const directory = await bridge.selectHost(hostId)
    setHosts(directory.hosts)
    const next = directory.hosts.find(item => item.id === directory.selectedId) ?? null
    setActiveHostId(next?.id ?? null)
    navigation.resetStack()
    await connectHost(next)
  }, [bridge, connectHost, navigation])

  const renameHost = useCallback(async (hostId: string, name: string): Promise<void> => {
    const directory = await bridge.renameHost(hostId, name)
    setHosts(directory.hosts)
  }, [bridge])

  const removeHost = useCallback(async (hostId: string): Promise<void> => {
    const wasActive = hostId === activeHostId
    const directory = await bridge.removeHost(hostId)
    clearOfflineArticles(hostId)
    setHosts(directory.hosts)
    const next = directory.selectedId
      ? directory.hosts.find(item => item.id === directory.selectedId) ?? null
      : null
    setActiveHostId(next?.id ?? null)
    if (wasActive) {
      navigation.resetStack()
      await connectHost(next)
    }
  }, [activeHostId, bridge, connectHost, navigation])

  const logoutActiveHost = useCallback(async (): Promise<void> => {
    if (!activeHost) return
    const directory = await bridge.logoutHost(activeHost.id)
    clearOfflineArticles(activeHost.id)
    await disposeCurrentRuntime()
    setHosts(directory.hosts)
    const next = directory.selectedId
      ? directory.hosts.find(item => item.id === directory.selectedId) ?? null
      : null
    setActiveHostId(next?.id ?? null)
    navigation.resetStack()
    await connectHost(next)
  }, [activeHost, bridge, connectHost, disposeCurrentRuntime, navigation])

  const reverifyActiveHost = useCallback(async (): Promise<void> => {
    await connectHost(activeHost)
  }, [activeHost, connectHost])

  const t = useCallback((key: MobileLocaleKey): string => {
    return locale === 'zh' ? mobileZh[key] : mobileEn[key]
  }, [locale])

  const value = useMemo<MobileAppContextValue>(() => ({
    bridge,
    appInfo,
    hosts,
    activeHost,
    authState,
    runtime,
    runtimeError,
    locale,
    theme,
    toasts,
    t,
    setLocale,
    setTheme,
    pushToast,
    pairHost,
    selectHost,
    renameHost,
    removeHost,
    logoutActiveHost,
    reverifyActiveHost,
  }), [
    bridge,
    appInfo,
    hosts,
    activeHost,
    authState,
    runtime,
    runtimeError,
    locale,
    theme,
    toasts,
    t,
    setLocale,
    setTheme,
    pushToast,
    pairHost,
    selectHost,
    renameHost,
    removeHost,
    logoutActiveHost,
    reverifyActiveHost,
  ])

  return <MobileAppContext.Provider value={value}>{children}</MobileAppContext.Provider>
}

/** Consume the root mobile app controller. */
export function useMobileApp(): MobileAppContextValue {
  const ctx = useContext(MobileAppContext)
  if (!ctx) throw new Error('useMobileApp must be used inside MobileAppProvider')
  return ctx
}

/** Consume the active host Cordis runtime (returns null before authentication settles). */
export function useMobileRuntime(): MobileSessionRuntime | null {
  return useMobileApp().runtime
}

/** Subscribe to any DSH ObservableSnapshot safely with React 18 external store hooks. */
export function useObservable<T>(source: ObservableSnapshot<T> | null | undefined, fallback: T): T {
  const subscribe = useCallback((listener: () => void) => {
    if (!source) return () => {}
    return source.subscribe(listener)
  }, [source])
  const getSnapshot = useCallback(() => {
    return source ? source.getSnapshot() : fallback
  }, [source, fallback])
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

const IDLE_RESOURCE: ResourceSnapshot<never> = { status: 'loading', value: undefined, failure: undefined }

/**
 * Observe a shared True North native resource stream directly on the active mobile runtime.
 * @param _protocol - Declared resource protocol selecting the typed snapshot payload.
 * @param address - `dsh-resource://<protocol>/...` address, or null to remain idle.
 * @returns Typed live snapshot (`loading` | `live` | `failed` | `none`).
 */
export function useMobileResource<P extends ResourceProtocol>(
  _protocol: P,
  address: string | null,
): ResourceSnapshot<ResourceProtocolMap[P]> {
  const runtime = useMobileRuntime()
  const source = useMemo(() => {
    if (!runtime || !address) return null
    return runtime.resources.source(address) as ObservableSnapshot<ResourceSnapshot<ResourceProtocolMap[P]>>
  }, [runtime, address])
  return useObservable(source, IDLE_RESOURCE as ResourceSnapshot<ResourceProtocolMap[P]>)
}

/**
 * Observe whether the paired companion Peer is allowed to invoke a global Remote action.
 * @param action - Canonical `<namespace>/<method>` action string.
 * @returns Boolean grant from `remoteAccess/follow`.
 */
export function useMobileAccess(action: string): boolean {
  const runtime = useMobileRuntime()
  const source = useMemo(() => runtime?.access.global(action) ?? null, [runtime, action])
  return useObservable(source, false)
}

/**
 * Format a domain locale dictionary from `@deepseek-ai/dsh-true-north-client-core` using the active mobile locale.
 * @param enDict - English dictionary object.
 * @param zhDict - Chinese dictionary object.
 * @returns Translator function supporting `{param}` interpolation.
 */
export function useDomainTranslator<K extends string>(
  enDict: Record<K, string>,
  zhDict: Record<K, string>,
): (key: K, params?: Record<string, unknown>) => string {
  const { locale } = useMobileApp()
  return useCallback((key: K, params?: Record<string, unknown>): string => {
    const dict = locale === 'zh' ? zhDict : enDict
    const template = dict[key] ?? enDict[key] ?? key
    if (!params) return template
    return template.replace(/\{(\w+)\}/gu, (_match, name: string) => {
      const value = params[name]
      return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
        ? String(value)
        : ''
    })
  }, [locale, enDict, zhDict])
}
