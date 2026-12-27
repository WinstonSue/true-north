/** Independent mobile tab + stack navigation and `tn://` deep-link resolver. */
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { parseTrueNorthEntity } from '@deepseek-ai/dsh-true-north-client-core/navigation'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** The 5 navigation tabs of True North Mobile Companion: Home · Modules · Sessions · Notifications · Settings. */
export type MobileTabId = 'home' | 'hub' | 'chat' | 'inbox' | 'settings'

/** Sub-tab inside Growth. */
export type GrowthSubTab = 'todos' | 'tasks' | 'goals' | 'habits' | 'agenda' | 'times' | 'settings'

/** Sub-tab inside Automation & Workflows. */
export type AutomationSubTab = 'schedules' | 'rules' | 'operations' | 'workflows'

/** Stack routes pushed above the root tab bar. */
export type MobileStackRoute =
  | { readonly kind: 'chat-detail'; readonly sessionId: SessionId }
  | {
    readonly kind: 'growth'
    readonly subTab?: GrowthSubTab
    readonly focusId?: string
    readonly autoCreate?: 'todo'
    readonly autoFocus?: boolean
  }
  | {
    readonly kind: 'expense'
    readonly focusId?: string
    readonly subTab?: 'ledger' | 'budgets' | 'assets'
    readonly autoCreate?: boolean
  }
  | { readonly kind: 'inventory'; readonly focusId?: string }
  | { readonly kind: 'library'; readonly focusId?: string }
  | { readonly kind: 'travel'; readonly focusId?: string }
  | { readonly kind: 'accounts'; readonly focusId?: string }
  | { readonly kind: 'automation'; readonly subTab?: AutomationSubTab; readonly focusId?: string }

export interface MobileNavigationState {
  readonly activeTab: MobileTabId
  readonly growthTab: GrowthSubTab
  readonly growthFocusId: string | undefined
  readonly stack: readonly MobileStackRoute[]
  readonly showAddHost: boolean
}

export interface MobileNavigationApi extends MobileNavigationState {
  readonly selectTab: (tab: MobileTabId) => void
  readonly setGrowthTab: (subTab: GrowthSubTab, focusId?: string) => void
  readonly push: (route: MobileStackRoute) => void
  readonly openDetail: (route: MobileStackRoute) => void
  readonly pop: () => void
  readonly resetStack: () => void
  readonly openAddHost: (open: boolean) => void
  /**
   * Resolve a durable `tn://<domain>/<collection>/<id>` URI or session target into a mobile screen.
   * @param uri - True North entity URI.
   * @returns `true` when the URI mapped to a supported mobile destination.
   */
  readonly openEntityUri: (uri: string) => boolean
  /**
   * Create a fresh AbortSignal aborted whenever navigation changes.
   * Used by `BusinessConfirmationController` to admit post-confirm navigation safely.
   */
  readonly beginNavigation: () => AbortSignal
}

const MobileNavigationContext = createContext<MobileNavigationApi | null>(null)

/**
 * Provider owning the mobile 5-tab navigation state and push stack.
 * @param props - Child tree.
 * @returns Context provider element.
 */
export function MobileNavigationProvider({ children }: { readonly children: ReactNode }) {
  const [activeTab, setActiveTab] = useState<MobileTabId>('home')
  const [growthTab, setGrowthTabState] = useState<GrowthSubTab>('todos')
  const [growthFocusId, setGrowthFocusId] = useState<string | undefined>(undefined)
  const [stack, setStack] = useState<readonly MobileStackRoute[]>([])
  const [showAddHost, setShowAddHost] = useState(false)
  const navAbortRef = useRef<AbortController | null>(null)

  const invalidatePendingNav = useCallback(() => {
    navAbortRef.current?.abort()
    navAbortRef.current = null
  }, [])

  const selectTab = useCallback((tab: MobileTabId) => {
    invalidatePendingNav()
    setActiveTab(tab)
    setStack([])
  }, [invalidatePendingNav])

  const setGrowthTab = useCallback((subTab: GrowthSubTab, focusId?: string) => {
    setGrowthTabState(subTab)
    setGrowthFocusId(focusId)
  }, [])

  const push = useCallback((route: MobileStackRoute) => {
    invalidatePendingNav()
    setStack(prev => [...prev, route])
  }, [invalidatePendingNav])

  const openDetail = useCallback((route: MobileStackRoute) => {
    invalidatePendingNav()
    setStack([route])
  }, [invalidatePendingNav])

  const pop = useCallback(() => {
    invalidatePendingNav()
    setStack(prev => prev.slice(0, -1))
  }, [invalidatePendingNav])

  const resetStack = useCallback(() => {
    invalidatePendingNav()
    setStack([])
  }, [invalidatePendingNav])

  const openEntityUri = useCallback((uri: string): boolean => {
    const parsed = parseTrueNorthEntity(uri)
    if (!parsed) return false
    invalidatePendingNav()
    switch (parsed.namespace) {
      case 'growth': {
        const sub: GrowthSubTab = parsed.collection === 'times'?'times':parsed.collection === 'tasks'
          ? 'tasks'
          : parsed.collection === 'goals'
            ? 'goals'
            : parsed.collection === 'habits'
              ? 'habits'
              : 'todos'
        setActiveTab('hub')
        setGrowthTabState(sub)
        setGrowthFocusId(parsed.id)
        setStack([{ kind: 'growth', subTab: sub, focusId: parsed.id }])
        return true
      }
      case 'expense':
        setActiveTab('hub')
        setStack([{ kind: 'expense', focusId: parsed.id }])
        return true
      case 'inventory':
        setActiveTab('hub')
        setStack([{ kind: 'inventory', focusId: parsed.id }])
        return true
      case 'library':
        setActiveTab('hub')
        setStack([{ kind: 'library', focusId: parsed.id }])
        return true
      case 'travel':
        setActiveTab('hub')
        setStack([{ kind: 'travel', focusId: parsed.id }])
        return true
      case 'accounts':
        setActiveTab('hub')
        setStack([{ kind: 'accounts', focusId: parsed.id }])
        return true
      case 'automation':
        setActiveTab('hub')
        setStack([{
          kind: 'automation',
          subTab: parsed.collection === 'rules' ? 'rules' : 'operations',
          focusId: parsed.id,
        }])
        return true
      case 'workflow':
        setActiveTab('hub')
        setStack([{ kind: 'automation', subTab: 'workflows', focusId: parsed.id }])
        return true
      default:
        return false
    }
  }, [invalidatePendingNav])

  const beginNavigation = useCallback((): AbortSignal => {
    navAbortRef.current?.abort()
    const controller = new AbortController()
    navAbortRef.current = controller
    return controller.signal
  }, [])

  const value = useMemo<MobileNavigationApi>(() => ({
    activeTab,
    growthTab,
    growthFocusId,
    stack,
    showAddHost,
    selectTab,
    setGrowthTab,
    openDetail,
    push,
    pop,
    resetStack,
    openAddHost: setShowAddHost,
    openEntityUri,
    beginNavigation,
  }), [
    activeTab,
    growthTab,
    growthFocusId,
    stack,
    showAddHost,
    selectTab,
    setGrowthTab,
    openDetail,
    push,
    pop,
    resetStack,
    openEntityUri,
    beginNavigation,
  ])

  return (
    <MobileNavigationContext.Provider value={value}>
      {children}
    </MobileNavigationContext.Provider>
  )
}

/**
 * Consume mobile navigation controls from any mobile screen.
 * @returns Active navigation state and actions.
 */
export function useMobileNavigation(): MobileNavigationApi {
  const ctx = useContext(MobileNavigationContext)
  if (!ctx) throw new Error('useMobileNavigation must be used inside MobileNavigationProvider')
  return ctx
}
