/** Slot-owned tab information derived from framework-bound store and navigation hooks. */
import type { ShortcutCatalogEntry } from '@deepseek-ai/dsh-client-shortcuts/client'
import { useMemo } from 'react'
import { findTabPane } from '@deepseek-ai/dsh-client-ui-dockkit'
import type { TabId } from '@deepseek-ai/dsh-client-ui-dockkit'
import type { KeyedSnapshotSelectorHook, PropsStore, SlotHookFactory } from '@deepseek-ai/dsh-client-ui-slots'
import type { SidebarRightTabActions, SidebarRightTabNavigation, UseSidebarRightTabInfo } from './contract/slots.ts'
import { WORKBENCH, sidebarContent, type SidebarSurfaceId } from './surface.ts'
import type { createSidebarRightStore } from './stores.ts'

/** Stable dispatch identity and framework hooks; never passed as tab component props. */
export interface TabHookContext {
  readonly surfaceId?: SidebarSurfaceId
  readonly shortcuts: readonly ShortcutCatalogEntry[]
  readonly tabId: TabId
  readonly title: boolean
  readonly fullscreen: boolean
  readonly active: boolean
  readonly signal: AbortSignal
  readonly actions: SidebarRightTabActions
  readonly useStore: PropsStore<ReturnType<typeof createSidebarRightStore>>['useStore']
  readonly useTabNavigation: KeyedSnapshotSelectorHook<SidebarRightTabNavigation>
}

/**
 * Bind a tab occurrence without subscribing or creating records during factory evaluation.
 * @param standard - framework session identity.
 * @param context - stable record lifetime and framework-bound readers.
 * @returns the tab information hook.
 */
export const tabInfoFactory: SlotHookFactory<'sidebar.right.pane.tab', UseSidebarRightTabInfo> = (standard, context) => readTabInfo(context.surfaceId ?? standard.sessionId, context)

function readTabInfo(surfaceId: SidebarSurfaceId, context: TabHookContext): UseSidebarRightTabInfo {
  const { tabId, title, fullscreen, active, signal, actions, useStore, useTabNavigation, shortcuts } = context
  return function useTabInfo() {
    const layout = useStore(state => state.bySession[surfaceId]?.layout)
    const navigation = useTabNavigation(tabId)
    return useMemo(() => {
      const tab = layout?.tabs[tabId]
      if (layout === undefined || tab === undefined || navigation === undefined) {
        throw new Error(`sidebarRight: tab "${tabId}" is not committed in session "${surfaceId}"`)
      }
      const pane = findTabPane(layout, tabId)
      return {
        sidebar: { expanded: layout.expanded, fullscreen },
        panel: { id: pane.id, isFloating: pane.host === 'float' },
        tab: {
          ...tab,
          contentId: sidebarContent(tab.contentId).address,
          visible: active && (pane.host === 'float' || (layout.expanded && (title || pane.activeTabId === tabId))),
          active: active && layout.activePaneId === pane.id && pane.activeTabId === tabId,
          navigation,
          signal,
          actions,
          refreshShortcut: shortcuts.find(row => row.id === 'page.refresh'),
        },
      }
    }, [layout, navigation, tabId, title, fullscreen, active, signal, actions, shortcuts])
  }
}

/**
 * Bind Workbench page information to its application-scoped slot.
 * @param _standard - framework global props.
 * @param context - the committed tab occurrence and its readers.
 * @returns the tab information hook.
 */
export const workbenchTabInfoFactory: SlotHookFactory<'sidebar.right.workbench.tab', UseSidebarRightTabInfo> =
  (_standard, context) => readTabInfo(WORKBENCH, context)

/**
 * Forward the framework-bound tab hook to guide content.
 * @param _standard - the guide's framework standard props.
 * @param useTabInfo - the enclosing tab's framework-bound reader.
 * @returns the same reader for the replacement.
 */
export const guideTabInfoFactory =
  (_standard: unknown, useTabInfo: UseSidebarRightTabInfo): UseSidebarRightTabInfo => useTabInfo
