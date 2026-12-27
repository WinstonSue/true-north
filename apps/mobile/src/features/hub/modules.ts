/** Shared registry of the 7 True North mobile modules and local pinned-module favorites store. */
import { useSyncExternalStore } from 'react'
import type { MobileLocaleKey } from '../../locales/mobile.ts'

/** Canonical identifiers for the 7 True North personal modules. */
export type MobileModuleId =
  | 'growth'
  | 'expense'
  | 'inventory'
  | 'library'
  | 'travel'
  | 'accounts'
  | 'automation'

/** Visual and navigation metadata for one module entry. */
export interface MobileModuleMeta {
  readonly id: MobileModuleId
  readonly accent: 'pine' | 'gold' | 'violet' | 'blue' | 'teal' | 'slate' | 'indigo'
  readonly titleKey: MobileLocaleKey
  readonly descKey: MobileLocaleKey
}

/** Ordered list matching the True North desktop module directory. */
export const MOBILE_MODULES: readonly MobileModuleMeta[] = [
  { id: 'growth', accent: 'pine', titleKey: 'hubGrowth', descKey: 'hubGrowthDesc' },
  { id: 'expense', accent: 'gold', titleKey: 'hubExpense', descKey: 'hubExpenseDesc' },
  { id: 'inventory', accent: 'violet', titleKey: 'hubInventory', descKey: 'hubInventoryDesc' },
  { id: 'library', accent: 'blue', titleKey: 'hubLibrary', descKey: 'hubLibraryDesc' },
  { id: 'travel', accent: 'teal', titleKey: 'hubTravel', descKey: 'hubTravelDesc' },
  { id: 'accounts', accent: 'slate', titleKey: 'hubAccounts', descKey: 'hubAccountsDesc' },
  { id: 'automation', accent: 'indigo', titleKey: 'hubAutomation', descKey: 'hubAutomationDesc' },
]

const VALID_IDS = new Set<string>(MOBILE_MODULES.map(item => item.id))
const STORAGE_KEY = 'true_north_mobile_pinned_modules_v1'
const DEFAULT_PINNED: readonly MobileModuleId[] = ['growth', 'expense', 'inventory', 'travel']

const listeners = new Set<() => void>()
let cachedPinned: readonly MobileModuleId[] | null = null

function loadPinned(): readonly MobileModuleId[] {
  if (cachedPinned) return cachedPinned
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        const filtered = [...new Set(parsed.filter((v): v is MobileModuleId => typeof v === 'string' && VALID_IDS.has(v)))]
        cachedPinned = filtered
        return cachedPinned
      }
    }
  } catch (_err) {
    // Ignore storage read failures and fall back to defaults.
  }
  cachedPinned = DEFAULT_PINNED
  return cachedPinned
}

function savePinned(next: readonly MobileModuleId[]): void {
  cachedPinned = next
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch (_err) {
    // Ignore storage write failures.
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/**
 * Reset cached pinned modules (used when storage changes externally or between test runs).
 */
export function resetPinnedModulesCache(): void {
  cachedPinned = null
}

/**
 * Subscribe to the user's pinned frequent modules shown on Home and starred in Modules.
 * @returns Current pinned module ids and toggle/reset helpers.
 */
export function usePinnedModules(): {
  readonly pinnedIds: readonly MobileModuleId[]
  readonly isPinned: (id: MobileModuleId) => boolean
  readonly togglePin: (id: MobileModuleId) => void
  readonly resetDefault: () => void
} {
  const pinnedIds = useSyncExternalStore(subscribe, loadPinned, () => DEFAULT_PINNED)
  return {
    pinnedIds,
    isPinned: id => pinnedIds.includes(id),
    togglePin: (id) => {
      const current = loadPinned()
      const next = current.includes(id)
        ? current.filter(item => item !== id)
        : [...current, id]
      savePinned(next)
    },
    resetDefault: () => { savePinned(DEFAULT_PINNED) },
  }
}
