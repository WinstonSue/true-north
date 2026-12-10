/** DOM stage and ephemeral pixels for a main-process WebContentsView. */
import type { DesktopBrowserLeaseId, DesktopBrowserState } from '../../types.ts'
import type { BrowserPresentation } from '../contract/BrowserPresentation.ts'
import type { ElectronBrowserCoordinator } from './ElectronBrowserCoordinator.ts'
import css from './ElectronNativePresentation.module.css'

/** Mounting changes native visibility without transferring page ownership. */
export class ElectronNativePresentation implements BrowserPresentation {
  private host: HTMLElement | undefined
  private image: HTMLImageElement | undefined
  private lease: DesktopBrowserLeaseId | undefined
  private attachment: object | undefined

  /**
   * Keep DOM attachment separate from the native tab lifetime.
   * @param coordinator - window-owned layout.
   * @param mounted - first-navigation attachment notification.
   */
  constructor(private readonly coordinator: ElectronBrowserCoordinator, private readonly mounted: (value: boolean) => void) {}

  /**
   * Attach a stage and discard cleanup calls from retired mounts.
   * @param viewportId - committed DOM stage.
   * @returns hides its native page without releasing the lease.
   */
  mount(viewportId: string): () => void {
    const host = document.getElementById(viewportId)
    if (!host) throw new Error('Native browser presentation: content container is not mounted')
    this.detach()
    this.host = host
    const attachment = {}; this.attachment = attachment
    const image = document.createElement('img')
    image.alt = ''; image.draggable = false; image.hidden = true
    image.className = css.nativePlaceholder as string
    image.setAttribute('aria-hidden', 'true')
    host.append(image); this.image = image
    if (this.lease) this.coordinator.mount(this.lease, host)
    this.mounted(true)
    return () => { if (this.attachment === attachment) { this.detach(); this.mounted(false) } }
  }

  /**
   * Bind an acquired page to the current stage and transient placeholder.
   * @param lease - acquired native page.
   * @param state - first native state.
   * @param callbacks - frame admission and failure handlers.
   */
  bind(lease: DesktopBrowserLeaseId, state: DesktopBrowserState,
    callbacks: { admitted(value: boolean): void; failed(error: unknown): void }): void {
    this.lease = lease
    this.coordinator.register(lease, state, { ...callbacks, image: (value) =>{  this.showImage(value) } })
    this.coordinator.mount(lease, this.host)
  }

  /**
   * Keep placeholder pixels tied to the native document generation.
   * @param lease - owned native page.
   * @param state - main-observed document.
   */
  observe(lease: DesktopBrowserLeaseId, state: DesktopBrowserState): void { this.coordinator.observe(lease, state) }
  /**
   * Update reader selection without requesting native keyboard focus.
   * @param active - current Sidebar foreground selection.
   */
  activate(active: boolean): void { if (this.lease) this.coordinator.activate(this.lease, active) }
  /**
   * Wait for the window presentation before dispatching a reader.
   * @returns after native presentation and reader admission are synchronized.
   */
  flush(): Promise<void> { return this.coordinator.flush() }
  /**
   * Detach DOM and remove the page from layout before the frame releases its lease.
   * @returns after the owned lease is removed from native presentation.
   */
  dispose(): Promise<void> {
    this.detach()
    const lease = this.lease; this.lease = undefined
    return lease ? this.coordinator.remove(lease) : Promise.resolve()
  }

  private detach(): void {
    this.attachment = undefined
    if (this.lease) this.coordinator.mount(this.lease, undefined)
    if (this.host) delete this.host.dataset.sidebarBrowserLease
    this.image?.remove(); this.image = undefined; this.host = undefined
  }
  private showImage(value: string | undefined): void {
    const image = this.image
    if (!image) return
    if (value === undefined) { if (!image.hidden) image.hidden = true; return }
    if (image.getAttribute('src') !== value) image.src = value
    if (image.hidden) image.hidden = false
  }
}
