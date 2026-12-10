/**
 * LayoutController: the cross-plugin panel-action face behind ctx.layout.
 * Panel geometry and main-panel selection live in the root layout store;
 * the current-session selection lives with the runtime sessions service, and
 * the per-session active view dissolved into ui-conversation's session store
 * (its only consumer). What remains here is the contract other plugins'
 * apply worlds reach for panel transitions (main-panel selection and sidebar toggle,
 * right-panel show/hide from ui-sidebar-right). A single observable product
 * title feeds the frame's document-title owner without changing geometry.
 */
import type { BoundActions, HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type { Branded } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { createLayoutStore } from './stores.ts'

/** Identity shared by a sidebar panel entry and its main-slot occupant. */
export type MainPanelId = Branded<'MainPanelId'>

/** Root-scoped navigation state exposed to panel-aware components. */
export interface PanelInfo {
  /** Selected global panel; null displays the current Conversation. */
  readonly activePanelId: MainPanelId | null
}

/** The layout store's bound action set (framework-baked, draft params peeled). */
export type PanelActions = BoundActions<ReturnType<typeof createLayoutStore>>

/** Panel navigation, geometry and product-title registration exposed through ctx.layout. */
export interface ILayout {
  /** Selected central panel from the same root store used by `usePanelInfo`. */
  readonly panelInfo: HostObservable<PanelInfo>
  /** Registered product title; undefined uses the build-configured or localized shell title. */
  readonly productTitle: HostObservable<string | undefined>
  /**
   * Register the sole product-title source without writing the document directly.
   * @param source - Stable observable whose snapshots include locale changes.
   * @returns an idempotent disposer that releases the subscription and restores the shell fallback.
   * @throws if a provider is already registered, the layout is disposed, or source subscription or reading fails.
   */
  registerProductTitle(source: HostObservable<string>): () => void
  /**
   * Select a global central panel without changing the current Session.
   * @param panelId - registered main key, or null to show the Conversation.
   * @throws if the selected main key is not registered; preserves the current selection.
   */
  selectPanel(panelId: MainPanelId | null): void
  /**
   * Start an asynchronous navigation, superseding any earlier pending navigation.
   * @returns a signal aborted by the next navigation or layout disposal; check it before committing UI state.
   */
  beginNavigation(): AbortSignal
  /** Toggle the sidebar panel (closed ⟷ contract default width). */
  toggleSidebar(): void
  /**
   * Report the right panel's presentation without changing its expanded state.
   * @param track - whether the normal panel width reserves a grid track,
   *   including beneath a fullscreen overlay.
   * @param fullscreen - whether the panel covers the frame and hides its outer
   *   resize handle; independent of the underlying grid track.
   */
  openRightbar(track: boolean, fullscreen: boolean): void
  /** Report the right panel as hidden: no track, no handle. */
  closeRightbar(): void
}

/** Cross-plugin panel-action face (ctx.layout). */
export class LayoutController implements ILayout {
  private navigation = new AbortController()
  private readonly titleState = createSnapshotStore<string | undefined>(undefined)
  private releaseTitle: (() => void) | undefined
  private disposed = false
  readonly productTitle: HostObservable<string | undefined> = this.titleState

  /**
   * @param panels - actions of the instance shared with the root entry.
   * @param hasMainPanel - checks the live main-slot registry for a panel id.
   * @param panelInfo - root store's shared central-panel selection source.
   */
  constructor(
    private readonly panels: PanelActions,
    private readonly hasMainPanel: (id: MainPanelId) => boolean,
    readonly panelInfo: HostObservable<PanelInfo>,
  ) {}

  /** Register one observable title until its provider or this layout is released. */
  registerProductTitle(source: HostObservable<string>): () => void {
    if (this.disposed) throw new Error('layout.registerProductTitle: layout is disposed')
    if (this.releaseTitle) throw new Error('layout.registerProductTitle: a product title is already registered')
    let active = true
    let unsubscribe: (() => void) | undefined
    const release = (): void => {
      if (!active) return
      active = false
      try { unsubscribe?.() } finally {
        this.titleState.set(undefined)
        this.releaseTitle = undefined
      }
    }
    this.releaseTitle = release
    const publish = (): void => {
      if (active && !this.disposed) this.titleState.set(source.getSnapshot())
    }
    try {
      unsubscribe = source.subscribe(publish)
      if (this.releaseTitle === release) publish()
      else unsubscribe()
    } catch (error) {
      release()
      throw error
    }
    return release
  }

  /** Select a global panel or return to the Conversation. */
  selectPanel(panelId: MainPanelId | null): void {
    if (panelId !== null && !this.hasMainPanel(panelId)) {
      throw new Error(`layout.selectPanel: main panel "${panelId}" is not registered`)
    }
    this.navigation.abort()
    this.panels.selectPanel(panelId)
  }

  /** @returns the new pending navigation's cancellation signal. */
  beginNavigation(): AbortSignal {
    this.navigation.abort()
    this.navigation = new AbortController()
    return this.navigation.signal
  }

  /** Invalidate pending navigation and release the product-title subscription on unload. */
  dispose(): void {
    this.disposed = true
    this.navigation.abort()
    this.releaseTitle?.()
  }

  /** Toggle the sidebar panel (closed ⟷ contract default width). */
  toggleSidebar(): void {
    this.panels.toggleSidebar()
  }

  /** Report the right panel's track and fullscreen presentation. */
  openRightbar(track: boolean, fullscreen: boolean): void {
    this.panels.openRightbar(track, fullscreen)
  }

  /** Report the right panel as hidden: no track, no handle. */
  closeRightbar(): void {
    this.panels.closeRightbar()
  }
}
