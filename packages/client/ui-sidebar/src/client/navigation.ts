/** Sidebar selection ownership preserves the actual main-panel navigation. */
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'

/** Navigation contributions affect the sidebar highlight without selecting another main panel. */
export interface SidebarNavigation {
  /**
   * Associate a registered main panel with its registered sidebar launcher.
   * @param panelId - Main panel represented by the launcher.
   * @param launcherId - Main panel and sidebar entry used to open the containing page.
   * @returns idempotent disposer that restores direct selection for the panel.
   * @throws when either registration is missing, ownership is duplicated, or ownership would nest.
   */
  registerPanelOwner(panelId: MainPanelId, launcherId: MainPanelId): () => void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Instance-owned selection groups for global sidebar launchers. */
    sidebarNavigation: SidebarNavigation
  }
}

/** Projects the current main panel onto an optional sidebar launcher until its owner unloads. */
export class SidebarNavigationController implements SidebarNavigation {
  private readonly owners = new Map<MainPanelId, MainPanelId>()
  private disposed = false
  /** Private sidebar projection; layout continues to expose the actual selected panel. */
  readonly selection = createSnapshotStore<MainPanelId | null>(null)

  /** @param ctx - Sidebar plugin context owning layout and registration subscriptions. */
  constructor(private readonly ctx: Context) {
    ctx.effect(() => () => {
      this.disposed = true
      this.owners.clear()
      this.selection.set(null)
    }, 'sidebar: release panel ownership')
    ctx.effect(() => ctx.layout.panelInfo.subscribe(this.publish), 'sidebar: observe panel selection')
    ctx.effect(() => ctx.slots.subscribe('main', this.publish), 'sidebar: observe main panels')
    ctx.effect(() => ctx.slots.subscribe('sidebar.panellist', this.publish), 'sidebar: observe launchers')
    this.publish()
  }

  registerPanelOwner(panelId: MainPanelId, launcherId: MainPanelId): () => void {
    if (this.disposed) throw new Error('Sidebar navigation is disposed')
    if (!this.hasPanel(panelId) || !this.hasPanel(launcherId) || !this.hasLauncher(launcherId))
      throw new Error('Sidebar panel ownership requires registered main panels and a launcher')
    if (panelId === launcherId || this.owners.has(panelId) || this.owners.has(launcherId)
      || [...this.owners.values()].includes(panelId))
      throw new Error('Sidebar panel ownership must be unique and single-level')
    this.owners.set(panelId, launcherId)
    this.publish()
    let active = true
    return () => {
      if (!active) return
      active = false
      this.owners.delete(panelId)
      this.publish()
    }
  }

  private hasPanel(id: MainPanelId): boolean {
    return this.ctx.slots.entries('main').some(entry => entry.options.key === id)
  }

  private hasLauncher(id: MainPanelId): boolean {
    return this.ctx.slots.entriesOfSlot('sidebar.panellist').some(entry => entry.options.id === id)
  }

  private readonly publish = (): void => {
    if (this.disposed) return
    const active = this.ctx.layout.panelInfo.getSnapshot().activePanelId
    const owner = active === null ? undefined : this.owners.get(active)
    this.selection.set(owner !== undefined && this.hasPanel(owner) && this.hasLauncher(owner) ? owner : active)
  }
}
