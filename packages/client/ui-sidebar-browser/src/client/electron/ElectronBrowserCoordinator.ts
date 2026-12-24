/** Window-owned native browser layout, overlay exclusion and ephemeral screenshot presentation. */
import type {
  DesktopBrowserBridge, DesktopBrowserBounds, DesktopBrowserLeaseId, DesktopBrowserPresentation,
  DesktopBrowserPresentationBatch, DesktopBrowserState,
} from '../../types.ts'

interface Surface {
  readonly lease: DesktopBrowserLeaseId
  readonly admitted: (value: boolean) => void
  readonly failed: (error: unknown) => void
  readonly image: (value: string | undefined) => void
  host: HTMLElement | undefined
  state: DesktopBrowserState
  active: boolean
  activeOrder: number
  obscured: boolean
  captureGeneration: number
  captureWanted: boolean
  pixels: { readonly url: string; readonly epoch: number; readonly dataUrl: string } | undefined
}
const OVERLAYS = '[data-native-overlay], [data-dockkit-float]'
const MOVING = '[data-native-surface-moving], [data-dockkit-pointer]'

function overlaps(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
}
function displayed(window: Window, element: HTMLElement): boolean {
  if (!element.isConnected) return false
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const style = window.getComputedStyle(node)
    if (node.hidden || node.inert || node.getAttribute('aria-hidden') === 'true'
      || style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || style.opacity === '0') return false
  }
  return true
}
function fixedContainingBlock(style: CSSStyleDeclaration): boolean {
  return ['transform', 'translate', 'rotate', 'scale', 'perspective', 'filter', 'backdrop-filter'].some((property) => {
    const value = style.getPropertyValue(property)
    return value !== '' && value !== 'none'
  }) || /\b(?:layout|paint|strict|content)\b/.test(style.contain)
    || /(?:^|,)\s*(?:transform|translate|rotate|scale|perspective|filter|backdrop-filter|contain)\s*(?:,|$)/.test(style.willChange)
}
function contained(window: Window, element: HTMLElement, rect: DOMRect): boolean {
  // Chromium truncates innerWidth/Height at fractional zoom. DOMRect edge sums can also
  // differ from the same edge on an ancestor by less than one Blink layout unit.
  const viewport = window.visualViewport
  const tolerance = 1 / 64
  if (rect.left < 0 || rect.top < 0 || rect.right > (viewport?.width ?? window.innerWidth) + tolerance
    || rect.bottom > (viewport?.height ?? window.innerHeight) + tolerance) return false
  let fixed = window.getComputedStyle(element).position === 'fixed'
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const style = window.getComputedStyle(parent), bounds = parent.getBoundingClientRect()
    // Fixed descendants escape overflow between their box and their containing block.
    if (fixed && !fixedContainingBlock(style)) continue
    fixed = style.position === 'fixed'
    const paint = /\b(?:paint|strict|content)\b/.test(style.contain)
    const clips = (value: string): boolean => paint || value !== '' && value !== 'visible'
    if (clips(style.overflowX)) {
      const left = bounds.left + (Number.parseFloat(style.borderLeftWidth) || 0)
      const right = bounds.right - (Number.parseFloat(style.borderRightWidth) || 0)
      if (rect.left < left - tolerance || rect.right > right + tolerance) return false
    }
    if (clips(style.overflowY)) {
      const top = bounds.top + (Number.parseFloat(style.borderTopWidth) || 0)
      const bottom = bounds.bottom - (Number.parseFloat(style.borderBottomWidth) || 0)
      if (rect.top < top - tolerance || rect.bottom > bottom + tolerance) return false
    }
  }
  return true
}
function layers(window: Window, element: HTMLElement): HTMLElement[] {
  const result: HTMLElement[] = []
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const style = window.getComputedStyle(node)
    if (style.zIndex !== 'auto' && style.zIndex !== '' || style.transform !== '' && style.transform !== 'none'
      || style.opacity !== '' && Number(style.opacity) < 1) result.unshift(node)
  }
  return result
}
function compareLayers(window: Window, a: HTMLElement, b: HTMLElement): number {
  const left = layers(window, a), right = layers(window, b)
  let index = 0
  while (left[index] && left[index] === right[index]) index++
  const l = left[index], r = right[index]
  const z = (element: HTMLElement | undefined): number => element
    ? Number.parseInt(window.getComputedStyle(element).zIndex, 10) || 0 : 0
  const difference = z(l) - z(r)
  if (difference !== 0) return difference
  const first = l ?? a, second = r ?? b, parent = first.parentElement
  if (parent && parent === second.parentElement
    && /^(?:inline-)?(?:grid|flex)$/.test(window.getComputedStyle(parent).display)) {
    const order = (Number.parseInt(window.getComputedStyle(first).order, 10) || 0)
      - (Number.parseInt(window.getComputedStyle(second).order, 10) || 0)
    if (order !== 0) return order
  }
  const relation = first.compareDocumentPosition(second)
  return relation & 4 ? -1 : 1
}

/** One instance is owned by the Browser plugin in each application window. */
export class ElectronBrowserCoordinator {
  private readonly surfaces = new Map<DesktopBrowserLeaseId, Surface>()
  private readonly captures = new Set<Promise<void>>()
  private readonly observed = new Set<Element>()
  private readonly motions = new Map<Element, Set<string>>()
  private readonly mutations: MutationObserver
  private readonly resize: ResizeObserver
  private frame: number | undefined
  private revision = 0
  private activation = 0
  private signature = ''
  private tail: Promise<void> = Promise.resolve()
  private started = false
  private disposed = false
  private disposal: Promise<void> | undefined

  /**
   * Observe one renderer window without transferring ownership of its native pages.
   * @param bridge - window-authorized native operations.
   * @param window - owning renderer window.
   */
  constructor(private readonly bridge: DesktopBrowserBridge, private readonly window: Window) {
    this.mutations = new MutationObserver(() => { this.schedule() })
    this.resize = new ResizeObserver(() => { this.schedule() })
  }

  /**
   * Retain presentation callbacks for one main-owned page.
   * @param lease - native lease.
   * @param state - initial native observation.
   * @param callbacks - read admission, failure and placeholder consumers.
   */
  register(lease: DesktopBrowserLeaseId, state: DesktopBrowserState,
    callbacks: Pick<Surface, 'admitted' | 'failed' | 'image'>): void {
    this.surfaces.set(lease, { lease, state, ...callbacks, host: undefined, active: false, activeOrder: 0,
      obscured: false, captureGeneration: 0, captureWanted: false, pixels: undefined })
    this.start()
    this.schedule()
  }

  /**
   * Reattach a stage or hide its retained native page after physical unmount.
   * @param lease - owned page.
   * @param host - current DOM stage, or absence after physical unmount.
   */
  mount(lease: DesktopBrowserLeaseId, host: HTMLElement | undefined): void {
    const surface = this.surfaces.get(lease)
    if (!surface) return
    if (surface.host && surface.host !== host) {
      this.resize.unobserve(surface.host); delete surface.host.dataset.sidebarBrowserLease
    }
    surface.host = host
    if (host) { this.resize.observe(host); host.dataset.sidebarBrowserLease = lease }
    if (!host) surface.admitted(false)
    void this.flush()
  }

  /**
   * Invalidate placeholder pixels when the native document changes.
   * @param lease - owned page.
   * @param state - ordered authoritative document state.
   */
  observe(lease: DesktopBrowserLeaseId, state: DesktopBrowserState): void {
    const surface = this.surfaces.get(lease)
    if (!surface) return
    if (state.url !== surface.state.url || state.epoch !== surface.state.epoch) {
      surface.captureGeneration++
      surface.pixels = undefined
      surface.captureWanted = surface.obscured
      surface.image(undefined)
    }
    surface.state = state
    this.schedule()
  }

  /**
   * Select the reader candidate without moving native keyboard focus.
   * @param lease - owned page.
   * @param active - selected visible occurrence reported by the Sidebar.
   */
  activate(lease: DesktopBrowserLeaseId, active: boolean): void {
    const surface = this.surfaces.get(lease)
    if (!surface) return
    surface.active = active
    if (active) surface.activeOrder = ++this.activation
    else surface.admitted(false)
    this.schedule()
  }

  /**
   * Remove a page from presentation before its lease is released.
   * @param lease - released page.
   * @returns after main has received its hidden presentation.
   */
  remove(lease: DesktopBrowserLeaseId): Promise<void> {
    const surface = this.surfaces.get(lease)
    if (surface) {
      surface.admitted(false)
      surface.captureGeneration++
      if (surface.host) {
        this.resize.unobserve(surface.host)
        delete surface.host.dataset.sidebarBrowserLease
      }
      this.surfaces.delete(lease)
    }
    return this.flush()
  }

  /**
   * Commit a complete window presentation before admitting a reader.
   * @returns after the latest measured presentation and read admission have been committed.
   */
  flush(): Promise<void> {
    if (this.disposed) return this.tail
    const overlays = [...this.window.document.querySelectorAll<HTMLElement>(OVERLAYS)].filter(element => displayed(this.window, element))
    const moving = this.window.document.querySelector(MOVING) !== null
    const ordered = [...this.surfaces.values()].sort((a, b) => a.host && b.host ? compareLayers(this.window, a.host, b.host) : 0)
    const views: DesktopBrowserPresentation[] = ordered.map((surface, order) => {
      const host = surface.host, rect = host?.getBoundingClientRect()
      const paintable = Boolean(host && rect && displayed(this.window, host) && rect.width > 0 && rect.height > 0)
      const visible = Boolean(paintable && host && rect && contained(this.window, host, rect))
      const interactionBlocked = moving || Boolean(host && [...this.motions.keys()].some(target => target.contains(host)))
      const occluded = paintable && !visible || Boolean(visible && host && rect && overlays.some((overlay) => {
        if (overlay.contains(host) || host.contains(overlay) || !overlaps(rect, overlay.getBoundingClientRect())) return false
        return compareLayers(this.window, overlay, host) >= 0
      }))
      const obscured = paintable && (occluded || interactionBlocked)
      if (obscured !== surface.obscured) {
        surface.captureGeneration++
        surface.captureWanted = obscured
      }
      surface.obscured = obscured
      surface.image(obscured ? surface.pixels?.dataUrl : undefined)
      const bounds: DesktopBrowserBounds | null = visible && rect
        ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null
      return { lease: surface.lease, bounds, visible, occluded, interactionBlocked, order }
    })
    const selected = ordered.filter(surface => surface.active && views.some(view => view.lease === surface.lease
      && view.visible && !view.occluded && !view.interactionBlocked)).sort((a, b) => b.activeOrder - a.activeOrder)[0]
    const activeLease = selected?.lease ?? null
    for (const surface of ordered) if (surface.lease !== activeLease) surface.admitted(false)
    this.observeOverlays(overlays)
    const signature = JSON.stringify({ activeLease, views })
    if (signature === this.signature) return this.tail.then(() => {
      if (this.disposed || signature !== this.signature) return
      for (const surface of this.surfaces.values()) {
        surface.admitted(surface.lease === activeLease)
        if (surface.obscured && surface.captureWanted && surface.state.ready) this.capture(surface)
      }
    })
    this.signature = signature
    const batch: DesktopBrowserPresentationBatch = { revision: ++this.revision, activeLease, views }
    const operation = this.tail.then(() => this.bridge.present(batch)).then(() => {
      if (this.disposed || batch.revision !== this.revision) return
      for (const surface of this.surfaces.values()) {
        surface.admitted(surface.lease === activeLease)
        if (surface.obscured && surface.captureWanted && surface.state.ready) this.capture(surface)
      }
    }).catch((error: unknown) => {
      this.signature = ''
      for (const surface of this.surfaces.values()) { surface.admitted(false); surface.failed(error) }
      console.error('Desktop browser presentation failed', error)
      const hidden = { revision: ++this.revision, activeLease: null,
        views: views.map(view => ({ ...view, visible: false, interactionBlocked: true })) }
      return this.bridge.present(hidden).catch((hideError: unknown) => {
        console.error('Desktop browser presentation could not be hidden', hideError)
      })
    })
    this.tail = operation
    return operation
  }

  /**
   * Stop layout observation and hide all native pages without releasing their leases.
   * @returns after observers, native presentation and in-flight captures have been released.
   */
  dispose(): Promise<void> {
    if (this.disposal) return this.disposal
    this.disposed = true
    if (this.frame !== undefined) this.window.cancelAnimationFrame(this.frame)
    this.mutations.disconnect(); this.resize.disconnect()
    this.window.removeEventListener('resize', this.schedule)
    this.window.removeEventListener('scroll', this.schedule, true)
    for (const name of ['transitionrun', 'transitionend', 'transitioncancel', 'animationstart', 'animationend', 'animationcancel']) {
      this.window.document.removeEventListener(name, this.motion, true)
    }
    this.motions.clear(); this.observed.clear()
    for (const surface of this.surfaces.values()) { surface.admitted(false); surface.captureGeneration++ }
    this.surfaces.clear()
    this.disposal = this.tail.then(() => this.bridge.present({ revision: ++this.revision, activeLease: null, views: [] }))
      .then(() => Promise.all(this.captures)).then(() => {})
    return this.disposal
  }

  private capture(surface: Surface): void {
    const generation = surface.captureGeneration, expected = surface.state
    surface.captureWanted = false
    const operation = this.bridge.capture(surface.lease).then((result) => {
      if (surface.captureGeneration !== generation
        || result.status !== 'captured' || result.lease !== surface.lease
        || result.url !== expected.url || result.epoch !== expected.epoch) return
      surface.pixels = { url: result.url, epoch: result.epoch, dataUrl: result.dataUrl }
      surface.image(result.dataUrl)
    }).catch((error: unknown) => { console.error('Desktop browser placeholder capture failed', error) }).finally(() => {
      this.captures.delete(operation)
    })
    this.captures.add(operation)
  }

  private start(): void {
    if (this.started || this.disposed) return
    this.started = true
    this.mutations.observe(this.window.document.documentElement, { subtree: true, childList: true, attributes: true,
      attributeFilter: ['style', 'class', 'hidden', 'inert', 'aria-hidden', 'data-native-overlay',
        'data-native-surface-moving', 'data-dockkit-pointer', 'data-dockkit-float'] })
    this.window.addEventListener('resize', this.schedule)
    this.window.addEventListener('scroll', this.schedule, true)
    for (const name of ['transitionrun', 'transitionend', 'transitioncancel', 'animationstart', 'animationend', 'animationcancel']) {
      this.window.document.addEventListener(name, this.motion, true)
    }
  }
  private readonly schedule = (): void => {
    if (this.disposed || this.frame !== undefined) return
    this.frame = this.window.requestAnimationFrame(() => {
      this.frame = undefined
      void this.flush()
      for (const target of this.motions.keys()) if (!target.isConnected) this.motions.delete(target)
      if (this.motions.size || this.window.document.querySelector(MOVING)) this.schedule()
    })
  }
  private readonly motion = (event: Event): void => {
    if (!(event.target instanceof Element)) return
    const target = event.target
    if (!target.closest(OVERLAYS + ', ' + MOVING) && !target.querySelector(OVERLAYS + ', ' + MOVING)
      && ![...this.surfaces.values()].some(surface => surface.host && target.contains(surface.host))) return
    const key = event.type.startsWith('transition') ? `t:${(event as TransitionEvent).propertyName}` : `a:${(event as AnimationEvent).animationName}`
    if (event.type === 'transitionrun' || event.type === 'animationstart') {
      const keys = this.motions.get(target) ?? new Set<string>(); keys.add(key); this.motions.set(target, keys)
    } else {
      const keys = this.motions.get(target); keys?.delete(key); if (!keys?.size) this.motions.delete(target)
    }
    this.schedule()
  }
  private observeOverlays(overlays: readonly HTMLElement[]): void {
    const next = new Set<Element>(overlays)
    for (const target of next) if (!this.observed.has(target)) this.resize.observe(target)
    for (const target of this.observed) if (!next.has(target)) this.resize.unobserve(target)
    this.observed.clear(); for (const target of next) this.observed.add(target)
  }
}
