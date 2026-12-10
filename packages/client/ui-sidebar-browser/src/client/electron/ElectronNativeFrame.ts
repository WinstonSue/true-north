/** Native browser navigation and reader lifetime driven by ordered main-process state. */
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { BrowserReadInvocation, BrowserReadResult, BrowserReadTarget, DesktopBrowserBridge,
  DesktopBrowserCommand, DesktopBrowserLeaseId, DesktopBrowserState } from '../../types.ts'
import type { BrowserFrame, BrowserFrameState } from '../contract/BrowserFrame.ts'
import type { BrowserAddressResult, BrowserTarget } from '../contract/BrowserAddress.ts'
import type { ElectronNativePresentation } from './ElectronNativePresentation.ts'

/** Browser-owned address policy and persistence for a native page. */
interface ElectronNativeFrameOptions {
  readonly initialState: BrowserFrameState
  readonly initialTarget: BrowserTarget | undefined
  readonly parseAddress: (url: string) => BrowserAddressResult
  readonly persist: (target: BrowserTarget, revision: number) => void
  readonly openRequested: (url: string) => void
  readonly focused: (() => void) | undefined
}

/** A tab owns its native page independently of physical DOM mounting. */
export class ElectronNativeFrame implements BrowserFrame {
  private readonly store: SnapshotStore<BrowserFrameState>
  private readonly lifetime = new AbortController()
  private documentLifetime = new AbortController()
  private readonly reads = new Set<Promise<BrowserReadResult>>()
  private lease: DesktopBrowserLeaseId | undefined
  private native: DesktopBrowserState | undefined
  private pending: BrowserTarget | undefined
  private checkpoint: BrowserTarget | undefined
  private mounted = false
  private active = false
  private admitted = false
  private initializing: Promise<void> | undefined
  private disposal: Promise<void> | undefined
  private revision = 0
  private unsubscribeState: (() => void) | undefined
  private unsubscribeOpen: (() => void) | undefined

  /**
   * Retain one native lease until the owning tab is disposed.
   * @param options - checkpoint and source-tab callbacks.
   * @param bridge - native page transport.
   * @param presentation - DOM stage adapter.
   */
  constructor(private readonly options: ElectronNativeFrameOptions, private readonly bridge: DesktopBrowserBridge,
    private readonly presentation: ElectronNativePresentation) {
    this.store = createSnapshotStore(options.initialState)
    this.checkpoint = options.initialTarget
  }

  /** @returns immutable state consumed by the common toolbar. */
  getSnapshot = (): BrowserFrameState => this.store.getSnapshot()
  /** @param listener - state invalidation callback. @returns unsubscribe callback. */
  subscribe = (listener: () => void): (() => void) => this.store.subscribe(listener)

  /**
   * Delay the first acquisition until a stage can present the requested page.
   * @param mounted - whether a content stage is currently attached.
   */
  attach(mounted: boolean): void {
    this.mounted = mounted
    if (mounted && this.pending) this.initialize()
    if (!mounted) this.setAdmitted(false)
  }
  /** @param target - validated HTTP(S) address. */
  loadUrl(target: BrowserTarget): void {
    if (this.lifetime.signal.aborted) return
    if (this.native && this.store.getSnapshot().address === 'observed' && this.native.url === target.url) { this.reload(); return }
    this.invalidateReads()
    this.pending = target
    this.store.set({ ...this.store.getSnapshot(), target, address: 'requested', loading: true, error: undefined })
    this.persist(target)
    if (this.lease) this.loadPending()
    else this.initialize()
  }
  /** Move backward through native page history. */
  goBack(): void { if (this.store.getSnapshot().canGoBack) this.command('back') }
  /** Move forward through native page history. */
  goForward(): void { if (this.store.getSnapshot().canGoForward) this.command('forward') }
  /** Reload the native document, or retry a failed acquisition. */
  reload(): void {
    if (this.lifetime.signal.aborted) return
    if (this.lease) this.command('reload')
    else {
      this.pending ??= this.store.getSnapshot().target
      if (this.pending) this.initialize()
    }
  }
  /** @param active - selected visible occurrence reported by the Sidebar. */
  setReadActive(active: boolean): void {
    this.active = active
    if (!active) this.invalidateReads()
    this.presentation.activate(active)
    this.publishReadable()
  }

  /**
   * Invoke one fixed reader after presentation admission has committed.
   * @param expected - captured document identity. @param invocation - fixed reader and JSON input.
   * @param caller - user-action cancellation. @returns detached content or explicit cancellation/refusal.
   */
  read(expected: BrowserReadTarget, invocation: BrowserReadInvocation, caller: AbortSignal): Promise<BrowserReadResult> {
    const readers = this.bridge.readers, lease = this.lease
    if (!readers || !lease || !this.active || !this.admitted) return Promise.resolve({ status: 'unavailable', reason: 'inactive' })
    const signal = AbortSignal.any([caller, this.lifetime.signal, this.documentLifetime.signal])
    const cancelled = (): boolean => signal.aborted || this.lease !== lease || !this.admitted
    const operation = (async (): Promise<BrowserReadResult> => {
      await this.presentation.flush()
      if (cancelled()) return { status: 'cancelled' }
      const state = this.store.getSnapshot()
      if (!state.readable || !state.readTarget) return { status: 'unavailable', reason: 'not-ready' }
      let cancel: Promise<void> | undefined
      const interrupted = Promise.withResolvers<BrowserReadResult>()
      const abort = (): void => {
        cancel ??= readers.cancel(invocation.id).catch((error: unknown) => { console.error('Desktop browser read cancellation failed', error) })
        interrupted.resolve({ status: 'cancelled' })
      }
      signal.addEventListener('abort', abort, { once: true })
      try {
        const result = await Promise.race([readers.read({ ...invocation, lease, expected }), interrupted.promise])
        return cancelled() ? { status: 'cancelled' } : result
      } catch (error) {
        if (cancelled()) return { status: 'cancelled' }
        console.error('Desktop browser read transport failed', error)
        return { status: 'failed', code: 'BROWSER_READ_TRANSPORT' }
      } finally { signal.removeEventListener('abort', abort); await cancel }
    })()
    this.reads.add(operation)
    const release = (): void => { this.reads.delete(operation) }
    void operation.then(release, release)
    return operation
  }

  /** @returns after acquisition, reads, presentation and the native lease have been released. */
  dispose(): Promise<void> {
    if (this.disposal) return this.disposal
    this.lifetime.abort(); this.documentLifetime.abort()
    this.unsubscribeState?.(); this.unsubscribeOpen?.()
    this.disposal = (async () => {
      await this.initializing
      await this.presentation.dispose()
      await Promise.all(this.reads)
      const lease = this.lease; this.lease = undefined
      if (lease) await this.release(lease)
    })()
    return this.disposal
  }

  private initialize(): void {
    if (!this.mounted || !this.pending || this.initializing || this.lease || this.lifetime.signal.aborted) return
    this.store.set({ ...this.store.getSnapshot(), loading: true, error: undefined })
    const operation = this.bridge.acquire().then(async (reservation) => {
      if (this.lifetime.signal.aborted) { await this.release(reservation.lease); return }
      this.lease = reservation.lease
      this.presentation.bind(reservation.lease, reservation.state, {
        admitted: (value) =>{  this.setAdmitted(value) }, failed: (error) =>{  this.failed(error) },
      })
      this.unsubscribeState = this.bridge.onStateChanged(reservation.lease, (state) =>{  this.observe(reservation.lease, state) })
      this.unsubscribeOpen = this.bridge.onOpenRequested(reservation.lease, (url) => {
        if (!this.lifetime.signal.aborted) this.options.openRequested(url)
      })
      this.observe(reservation.lease, reservation.state)
      this.presentation.activate(this.active)
      this.loadPending()
    }).catch((error: unknown) => { if (!this.lifetime.signal.aborted) this.failed(error) }).finally(() => {
      this.initializing = undefined
    })
    this.initializing = operation
  }
  private loadPending(): void {
    const lease = this.lease, target = this.pending
    if (!lease || !target || this.lifetime.signal.aborted) return
    this.pending = undefined
    const revision = ++this.revision
    void this.bridge.navigate(lease, target.url).catch((error: unknown) => {
      if (this.lifetime.signal.aborted || revision !== this.revision || this.lease !== lease) return
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ERR_ABORTED') return
      this.failed(error)
    })
  }
  private command(command: DesktopBrowserCommand): void {
    const lease = this.lease
    if (!lease || this.lifetime.signal.aborted) return
    this.invalidateReads()
    const revision = ++this.revision
    this.store.set({ ...this.store.getSnapshot(), loading: true, error: undefined })
    void this.bridge.command(lease, command).catch((error: unknown) => {
      if (!this.lifetime.signal.aborted && revision === this.revision && this.lease === lease) this.failed(error)
    })
  }
  private observe(lease: DesktopBrowserLeaseId, state: DesktopBrowserState): void {
    if (this.lifetime.signal.aborted || this.native && state.sequence <= this.native.sequence) return
    if (state.epoch !== this.native?.epoch || state.loading && !this.native.loading || state.error) this.invalidateReads()
    const focused = state.focused && !this.native?.focused
    this.native = state
    if (focused && this.mounted) this.options.focused?.()
    const current = this.store.getSnapshot(), parsed = this.options.parseAddress(state.url)
    const target = parsed.ok && (state.ready || !state.loading)
      ? { ...parsed.target, title: state.title || parsed.target.title } : current.target
    const observed = parsed.ok && (state.ready || !state.loading)
    this.store.set({ ...current, target, address: observed ? 'observed' : current.address,
      loading: state.loading, canGoBack: state.canGoBack, canGoForward: state.canGoForward,
      error: state.error ? { code: state.error.code, description: state.error.description } : undefined })
    this.presentation.observe(lease, state)
    this.publishReadable()
    if (observed && target) this.persist(target)
  }
  private setAdmitted(value: boolean): void {
    if (this.admitted === value) return
    this.admitted = value
    if (!value) this.invalidateReads()
    this.publishReadable()
  }
  private publishReadable(): void {
    const state = this.store.getSnapshot(), native = this.native
    const readable = Boolean(this.bridge.readers && this.active && this.admitted && native?.ready
      && !native.loading && !native.error && state.address === 'observed')
    this.store.set({ ...state, ...(this.bridge.readers ? { readable,
      readTarget: readable && native ? { url: native.url, epoch: native.epoch } : undefined } : {}) })
  }
  private invalidateReads(): void {
    this.documentLifetime.abort(); this.documentLifetime = new AbortController()
    if (this.bridge.readers) this.store.set({ ...this.store.getSnapshot(), readable: false, readTarget: undefined })
  }
  private persist(target: BrowserTarget): void {
    if (target.url === this.checkpoint?.url && target.title === this.checkpoint.title) return
    this.checkpoint = target
    this.options.persist(target, this.revision)
  }
  private failed(error: unknown): void {
    console.error('Desktop browser operation failed', error)
    this.invalidateReads()
    this.store.set({ ...this.store.getSnapshot(), loading: false, error: { code: undefined, description: undefined } })
  }
  private release(lease: DesktopBrowserLeaseId): Promise<void> {
    return this.bridge.release(lease).catch((error: unknown) => { console.error('Desktop browser guest release failed', error) })
  }
}
