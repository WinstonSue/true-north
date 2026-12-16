/** Product-owned directory registrations and exact navigation to existing business panels. */
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore, defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { PropsRuntime, SlotComponent } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'

/** Native plugin-directory card text resolved by the contributing domain. */
export interface BuiltinPluginRegistration {
  panelId: MainPanelId
  order: number
  title: () => string
  description: () => string
}

/** Current localized directory entry; its icon is rendered through the keyed slot. */
export interface BuiltinPluginEntry {
  panelId: MainPanelId
  order: number
  title: string
  description: string
}

/** Domain contributions remain owned by the registering Client plugin. */
export interface TrueNorthPlugins {
  /**
   * Add a directory entry, its icon and its sidebar selection ownership.
   * @param entry - Existing main-panel identity and locale-owned presentation.
   * @param icon - Pure glyph component registered through the directory icon slot.
   * @returns idempotent disposer releasing all three registrations.
   * @throws when the panel is missing, duplicated or cannot acquire its launcher ownership.
   */
  register(entry: BuiltinPluginRegistration, icon: SlotComponent<PropsRuntime<'trueNorth.plugins.icon'>>): () => void
  /**
   * Return to the directory and focus the contributing domain's card.
   * @param panelId - Registered domain whose return button was activated.
   */
  openDirectory(panelId: MainPanelId): void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Built-in business directory; supplied only while its main page and launcher exist. */
    trueNorthPlugins: TrueNorthPlugins
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    /** Register the sidebar shortcut glyph under the module panel key. */
    'trueNorth.favorites.icon': { kind: 'keyed'; scope: 'root'; owner: { size: number; active: boolean } }
    /** Register the directory card glyph under the module panel key. */
    'trueNorth.plugins.icon': { kind: 'keyed'; scope: 'root'; owner: { size: number; active: boolean } }
  }
  interface SlotFactoryMap {
    /** Shared localized return control for business-page headers. */
    'trueNorth.plugins.back': { scope: 'root'; props: { onBack: () => void }; locale: 'trueNorth' }
  }
}

interface DirectoryState { focusPanelId: MainPanelId | null }
type DirectoryStore = EngineStoreHandle<DirectoryState, {
  focusEntry: (state: DirectoryState, panelId: MainPanelId) => void
}>

/**
 * Declare remount-surviving directory focus without storing business records.
 * @returns renderer-owned root store declaration for return focus.
 */
export function createPluginDirectoryStore(): DirectoryStore {
  return defineStore({
    init: (): { focusPanelId: MainPanelId | null } => ({ focusPanelId: null }),
    actions: {
      focusEntry: (state, panelId: MainPanelId) => { state.focusPanelId = panelId },
    },
  })
}

/** Registers domain-owned presentation through slots without changing business services. */
export class BuiltinPluginRegistry implements TrueNorthPlugins {
  private readonly registrations = new Map<MainPanelId, { entry: BuiltinPluginRegistration; release: () => void }>()
  private disposed = false
  /** Stable observable directory projection, including locale changes. */
  readonly entries = createSnapshotStore<readonly BuiltinPluginEntry[]>([])

  /**
   * @param ctx - Product UI context owning layout, slots and locale.
   * @param focusEntry - Mutation of the directory's renderer-owned focus store.
   */
  constructor(private readonly ctx: Context, private readonly focusEntry: (id: MainPanelId) => void) {
    ctx.effect(() => ctx.locale.subscribe(this.publish), 'plugins: localized directory entries')
    ctx.effect(() => () => {
      this.disposed = true
      for (const { release } of [...this.registrations.values()]) release()
    }, 'plugins: release directory contributions')
  }

  register(entry: BuiltinPluginRegistration, icon: SlotComponent<PropsRuntime<'trueNorth.plugins.icon'>>): () => void {
    if (this.disposed) throw new Error('Built-in plugin directory is disposed')
    if (this.registrations.has(entry.panelId)) throw new Error(`Built-in plugin already registered: ${entry.panelId}`)
    const releaseOwner = this.ctx.sidebarNavigation.registerPanelOwner(entry.panelId, 'plugins' as MainPanelId)
    let releaseIcon: () => void
    try {
      const remove = this.ctx.slots.register({ name: 'trueNorth.plugins.icon', key: entry.panelId }, icon)
      try {
        const favorite = this.ctx.slots.inject('trueNorth.favorites.icon', () => this.ctx.slots.register({ name: 'trueNorth.favorites.icon', key: entry.panelId }, icon))
        releaseIcon = () => { favorite(); remove() }
      } catch (error) {
        remove()
        throw error
      }
    } catch (error) {
      releaseOwner()
      throw error
    }
    let active = true
    const release = (): void => {
      if (!active) return
      active = false
      this.registrations.delete(entry.panelId)
      this.publish()
      releaseIcon()
      releaseOwner()
    }
    this.registrations.set(entry.panelId, { entry, release })
    this.publish()
    return release
  }

  /**
   * Open a registered domain without executing a business command.
   * @param panelId - Directory card selected by the user.
   */
  open(panelId: MainPanelId): void {
    this.requireEntry(panelId)
    this.focusEntry(panelId)
    this.ctx.layout.selectPanel(panelId)
  }

  openDirectory(panelId: MainPanelId): void {
    this.requireEntry(panelId)
    this.focusEntry(panelId)
    this.ctx.layout.selectPanel('plugins' as MainPanelId)
  }

  private requireEntry(panelId: MainPanelId): void {
    if (this.disposed || !this.registrations.has(panelId)) throw new Error(`Built-in plugin is unavailable: ${panelId}`)
  }

  private readonly publish = (): void => {
    this.entries.set([...this.registrations.values()]
      .map(({ entry }) => ({ panelId: entry.panelId, order: entry.order,
        title: entry.title(), description: entry.description() }))
      .sort((a, b) => a.order - b.order))
  }
}
