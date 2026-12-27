/** Main-owned native Sidebar pages, presentation, and fixed document readers. */
import { randomUUID } from 'node:crypto'
import type { EventEmitter } from 'node:events'
import { app, session, WebContentsView, type BrowserWindow, type OnResponseStartedListenerDetails, type Session, type WebContents } from 'electron'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { z } from 'zod'
import { assertNever, type JsonValue } from '@deepseek-ai/dsh-util-values'
import type {
  BrowserReadId, BrowserReaderId, BrowserReadResult, BrowserReadSource, BrowserReadTarget,
  DesktopBrowserLeaseId, DesktopBrowserOpenRequest, DesktopBrowserReservation,
  DesktopBrowserCaptureResult, DesktopBrowserCommand, DesktopBrowserState, DesktopBrowserPresentationBatch,
} from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import { DESKTOP_IPC } from './ipc.ts'

interface GuestLease {
  readonly owner: WebContents
  readonly view: WebContentsView
  readonly guest: WebContents
  attached: boolean
  releaseInput?: () => void
  disposeListeners: () => void
  state: DesktopBrowserState
  commandRevision: number
  displayed: boolean
  epoch: number
  ready: boolean
  readLifetime: AbortController
  captureLifetime: AbortController
  readonly mediaRequests: Set<number>
  readonly mediaResponses: Map<string, DesktopBrowserMediaResponse>
}

interface BrowserOwner {
  readonly window: BrowserWindow
  readonly attachInput: (guest: WebContents, lease: DesktopBrowserLeaseId) => () => void
  readonly blocked: () => boolean
  revision: number
  presentation: DesktopBrowserPresentationBatch | undefined
  dispose: () => void
}

const boundsSchema = z.object({
  x: z.number(), y: z.number(), width: z.number().nonnegative(), height: z.number().nonnegative(),
}).strict()
const presentationSchema = z.object({
  revision: z.number().int().nonnegative(), activeLease: z.string().min(1).nullable(),
  views: z.array(z.object({
    lease: z.string().min(1), bounds: boundsSchema.nullable(), visible: z.boolean(), occluded: z.boolean(),
    interactionBlocked: z.boolean(), order: z.number().int(),
  }).strict()),
}).strict()

/** Bounded request metadata observed within one guest document. */
export interface DesktopBrowserMediaResponse {
  readonly url: string
  readonly kind: 'hls' | 'dash' | 'media'
}

/** Main-owned transport inputs for a fixed reader admitting background video acquisition. */
export interface DesktopBrowserMediaScope {
  readonly owner: WebContents
  readonly session: Session
  readonly responses: readonly DesktopBrowserMediaResponse[]
  /** Background captures require the isolated public-only protocol handler. */
  readonly useCaptureProtocol?: boolean
  /** @param url - Candidate observed or derived by the fixed reader. @returns Whether the guest may request it. */
  allows(url: string): boolean
}

/** Trusted fixed readers receive only the captured document and GET resources from its session. */
export interface DesktopBrowserReadScope {
  readonly source: BrowserReadSource
  readonly signal: AbortSignal
  /** Refuse work after guest, owner, active selection, provider or document invalidation. */
  assertCurrent(): void
  /** @returns Authorized document metadata and the Chromium partition retained for an admitted acquisition. */
  media(): DesktopBrowserMediaScope
  /**
   * Evaluate trusted, self-contained extraction code in a private isolated world.
   * @param pageFunction - fixed product-owned function with no closure dependencies.
   * @param arg - JSON-serializable function input.
   * @param maxResultBytes - maximum serialized output before crossing into main.
   * @returns the decoded result after document authorization is rechecked.
   */
  evaluate<T, A>(pageFunction: (arg: A) => T | Promise<T>, arg: A, maxResultBytes: number): Promise<T>
  /**
   * Read HTTP(S) resources through this guest's Chromium session; redirects remain manual.
   * @param url - image URL authorized by the fixed reader; application Host targets are rejected.
   * @param options - Optional credentials mode and per-request abort signal.
   * @returns the same-session response; the reader owns bounded consumption and cancellation.
   */
  fetch(url: string, options?: { credentials?: 'include' | 'omit'; signal?: AbortSignal }): Promise<Response>
}
/**
 * No renderer-supplied function or script reaches a registered reader.
 * @param scope - selected owned document and its cancellable read operations.
 * @param input - reader-specific JSON input, validated by that reader.
 * @returns detached JSON content after all reader-owned cleanup completes.
 */
export type DesktopBrowserReader = (scope: DesktopBrowserReadScope, input: JsonValue) => Promise<JsonValue>
interface ReaderEntry {
  readonly read: DesktopBrowserReader
  readonly lifetime: AbortController
  readonly pending: Set<Promise<BrowserReadResult>>
}
interface ReadOperation {
  readonly owner: WebContents
  readonly lease: DesktopBrowserLeaseId
  readonly lifetime: AbortController
  readonly promise: Promise<BrowserReadResult>
}
const readRequest = z.object({
  id: z.string().min(1).max(4096), reader: z.string().min(1).max(4096),
  lease: z.string().min(1).max(4096), input: z.json(),
  expected: z.object({ url: z.url(), epoch: z.number().int().nonnegative() }).strict(),
}).strict()
// A private Electron world keeps page scripts from replacing extraction helpers or document identity.
const READ_WORLD = 1137
const DOCUMENT_TOKEN = '__dsh_owned_read_document__'
function cancelled(): HarnessError {
  const error = new HarnessError('The selected browser document changed', 'BROWSER_READ_CANCELLED')
  error.name = 'AbortError'
  return error
}
async function untilAbort<Value>(operation: Promise<Value>, signal: AbortSignal): Promise<Value> {
  signal.throwIfAborted()
  const interruption = Promise.withResolvers<Value>()
  const abort = (): void => { interruption.reject(cancelled()) }
  signal.addEventListener('abort', abort, { once: true })
  try { return await Promise.race([operation, interruption.promise]) }
  finally { signal.removeEventListener('abort', abort) }
}

/** Owns native pages independently from their layout and shared persistent website Session. */
export class DesktopBrowserGuests {
  private browserSession: Session | undefined
  private disposeSession: (() => void) | undefined
  private readonly owners = new Map<WebContents, BrowserOwner>()
  private readonly leases = new Map<DesktopBrowserLeaseId, GuestLease>()
  private readonly releasing = new Map<DesktopBrowserLeaseId, { owner: WebContents; promise: Promise<void> }>()
  private readonly mediaGuests = new Map<number, GuestLease>()
  private readonly readers = new Map<BrowserReaderId, ReaderEntry>()
  private readonly operations = new Map<BrowserReadId, ReadOperation>()
  private readonly active = new Map<WebContents, DesktopBrowserLeaseId>()
  private disposed = false
  private disposal: Promise<void> | undefined

  /**
   * Keep website pages separate from the authenticated application Host.
   * @param hostUrl - current DSH Host, which website pages cannot request.
   * @param deviceOrigin - paired workspace excluded from its temporary website session.
   */
  constructor(private readonly hostUrl: () => string | undefined, private readonly deviceOrigin?: string) {}

  /**
   * Create a hidden native page in the window's website Session.
   * @param owner - bound application WebContents.
   * @returns the opaque lease and initial navigation observations.
   * @throws If the owner is unavailable or has not been bound to a product window.
   */
  acquire(owner: WebContents): DesktopBrowserReservation {
    const binding = this.owners.get(owner)
    if (this.disposed || !binding || owner.isDestroyed()) throw new HarnessError('Browser owner is unavailable', 'BROWSER_UNAVAILABLE')
    if (![...this.leases.values()].some(lease => lease.owner === owner)) {
      binding.presentation = undefined; binding.revision = -1
    }
    if (!this.browserSession) {
      this.browserSession = session.fromPartition(this.deviceOrigin ? 'device-preview-' + randomUUID() : 'persist:embedded-browser')
      this.configureSession(this.browserSession)
    }
    const view = new WebContentsView({ webPreferences: {
      session: this.browserSession,
      nodeIntegration: false, nodeIntegrationInWorker: false, nodeIntegrationInSubFrames: false,
      contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false,
      webviewTag: false, plugins: false, navigateOnDragDrop: false, disableDialogs: true, devTools: !app.isPackaged,
    } })
    const id = randomUUID() as DesktopBrowserLeaseId
    const lease: GuestLease = {
      owner, view, guest: view.webContents, attached: false, epoch: 0, ready: false,
      readLifetime: new AbortController(), captureLifetime: new AbortController(), displayed: false, commandRevision: 0,
      state: { sequence: 0, epoch: 0, url: '', title: '', loading: false, ready: false, focused: false, canGoBack: false, canGoForward: false, error: null },
      disposeListeners: () => {},
      mediaRequests: new Set(), mediaResponses: new Map(),
    }
    view.setVisible(false)
    this.leases.set(id, lease)
    this.mediaGuests.set(lease.guest.id, lease)
    try {
      this.attachGuest(id, lease)
      lease.releaseInput = binding.attachInput(lease.guest, id)
    } catch (error) {
      void this.release(owner, id).catch((failure: unknown) => { console.error(failure) })
      throw error
    }
    return { lease: id, state: lease.state }
  }

  /**
   * Navigate an owned page to an allowed HTTP(S) address, revoking reads from its previous document.
   * @param owner - authenticated application renderer.
   * @param id - owned page lease.
   * @param url - credential-free HTTP(S) target outside the application Host.
   * @returns after navigation settles or is superseded.
   * @throws If ownership or the address is invalid, or the current navigation fails.
   */
  async navigate(owner: WebContents, id: unknown, url: unknown): Promise<void> {
    const [key, lease] = this.owned(owner, id)
    if (typeof url !== 'string' || !this.allowedNavigation(url)) throw new HarnessError('Browser address is not allowed', 'BROWSER_NAVIGATION_REFUSED')
    const revision = ++lease.commandRevision
    this.invalidateDocument(lease)
    this.observe(key, lease, { loading: true, error: null })
    try { await lease.guest.loadURL(new URL(url).href) }
    catch (error) {
      if (this.leases.get(key) !== lease || revision !== lease.commandRevision || lease.guest.isDestroyed()) return
      if (error instanceof Error && 'code' in error && error.code === 'ERR_ABORTED') return
      this.observe(key, lease, { loading: false,
        error: lease.state.error ?? { code: -2, description: 'Browser navigation failed' } })
      throw new HarnessError('Browser navigation failed', 'BROWSER_NAVIGATION_FAILED', { cause: error })
    }
  }

  /**
   * Dispatch a fixed navigation command or focus a visible, unblocked page.
   * @param owner - authenticated application renderer.
   * @param id - owned page lease.
   * @param input - back, forward, reload, or focus; unavailable history leaves the page unchanged.
   * @throws If the page is unavailable or the command is invalid.
   */
  command(owner: WebContents, id: unknown, input: unknown): void {
    const [key, lease] = this.owned(owner, id)
    const parsed = z.enum(['back', 'forward', 'reload', 'focus']).safeParse(input)
    if (!parsed.success) throw new HarnessError('Browser command is invalid', 'BROWSER_COMMAND_INVALID', { cause: parsed.error })
    const command: DesktopBrowserCommand = parsed.data
    if (command === 'focus') {
      const binding = this.owners.get(owner)
      if (lease.displayed && binding && !binding.blocked() && binding.window.isFocused() && binding.window.isEnabled()) lease.guest.focus()
      return
    }
    if (command === 'back' && !lease.guest.navigationHistory.canGoBack()
      || command === 'forward' && !lease.guest.navigationHistory.canGoForward()) return
    lease.commandRevision++
    this.invalidateDocument(lease)
    this.observe(key, lease, { loading: true, error: null })
    switch (command) {
      case 'back': lease.guest.navigationHistory.goBack(); break
      case 'forward': lease.guest.navigationHistory.goForward(); break
      case 'reload': lease.guest.reload(); break
      default: assertNever(command)
    }
  }

  /**
   * Apply a newer window layout; only fully contained, unoccluded pages become visible and eligible for reads.
   * @param owner - authenticated application renderer.
   * @param input - complete CSS-pixel presentation for this window, including its active lease.
   * @throws If presentation fields or page ownership are invalid.
   */
  present(owner: WebContents, input: unknown): void {
    const binding = this.owners.get(owner)
    if (!binding || this.disposed) throw new HarnessError('Browser owner is unavailable', 'BROWSER_UNAVAILABLE')
    const decoded = presentationSchema.safeParse(input)
    if (!decoded.success) throw new HarnessError('Browser presentation is invalid', 'BROWSER_PRESENTATION_INVALID', { cause: decoded.error })
    const parsed = decoded.data
    if (parsed.views.length === 0 && ![...this.leases.values()].some(lease => lease.owner === owner)) {
      binding.presentation = undefined; binding.revision = -1
      return
    }
    if (parsed.revision <= binding.revision) return
    const ids = new Set<string>()
    const views = parsed.views.map((row) => {
      const [lease] = this.owned(owner, row.lease)
      if (ids.has(row.lease)) throw new HarnessError('Browser presentation repeats a page', 'BROWSER_PRESENTATION_INVALID')
      ids.add(row.lease)
      return { ...row, lease }
    })
    if (parsed.activeLease !== null && !ids.has(parsed.activeLease)) throw new HarnessError('Active Browser page is not presented', 'BROWSER_PRESENTATION_INVALID')
    binding.presentation = { revision: parsed.revision, views,
      activeLease: parsed.activeLease === null ? null : this.owned(owner, parsed.activeLease)[0] }
    binding.revision = parsed.revision
    this.refreshPresentation(owner)
  }

  /**
   * Reapply the accepted geometry after native window or overlay changes without destroying hidden pages.
   * @param owner - primary application renderer whose hidden pages lose read admission.
   */
  refreshPresentation(owner: WebContents): void {
    const binding = this.owners.get(owner)
    if (!binding || binding.window.isDestroyed() || owner.isDestroyed()) return
    const { window, presentation } = binding
    const blocked = binding.blocked() || !window.isVisible() || window.isMinimized()
    const rows = presentation?.views ?? []
    const zoom = owner.getZoomFactor()
    const content = window.getContentBounds()
    let active: DesktopBrowserLeaseId | undefined
    for (const [id, lease] of this.leases) {
      if (lease.owner !== owner) continue
      const row = rows.find(value => value.lease === id)
      const box = row?.bounds
      const left = box ? Math.ceil(box.x * zoom) : 0
      const top = box ? Math.ceil(box.y * zoom) : 0
      const right = box ? Math.floor((box.x + box.width) * zoom) : 0
      const bottom = box ? Math.floor((box.y + box.height) * zoom) : 0
      const contained = left >= 0 && top >= 0 && right <= content.width && bottom <= content.height
      const validBounds = !!box && contained && right > left && bottom > top && !lease.guest.isDestroyed()
      const visible = !blocked && !!row?.visible && !row.occluded && !row.interactionBlocked
        && validBounds
      const wasDisplayed = lease.displayed
      lease.displayed = visible
      if (validBounds) lease.view.setBounds({ x: Math.max(0, left), y: Math.max(0, top), width: right - left, height: bottom - top })
      if (visible) {
        if (!lease.attached) { window.contentView.addChildView(lease.view, 0); lease.attached = true }
        if (presentation?.activeLease === id) active = id
      }
      lease.view.setVisible(visible)
      if (wasDisplayed && !visible && lease.guest.isFocused()) owner.focus()
      if (lease.state.focused !== (visible && lease.guest.isFocused())) this.observe(id, lease)
    }
    // Browser pages remain below Platform and shell overlays, even when their tab order changes.
    for (const row of [...rows].sort((a, b) => b.order - a.order)) {
      const lease = this.leases.get(row.lease)
      if (lease?.owner === owner && lease.displayed) window.contentView.addChildView(lease.view, 0)
    }
    const previous = this.active.get(owner)
    if (previous !== undefined && previous !== active) this.setReadActive(owner, previous, false)
    if (active !== undefined) this.setReadActive(owner, active, true)
  }

  /**
   * Capture presentation pixels without changing page visibility; document or lease replacement cancels the result.
   * @param owner - authenticated application renderer.
   * @param id - owned ready page lease, including an occluded or hidden page.
   * @returns captured PNG pixels or a typed unavailable, cancelled, or failed outcome.
   */
  async capture(owner: WebContents, id: unknown): Promise<DesktopBrowserCaptureResult> {
    if (typeof id !== 'string') return { status: 'unavailable' }
    const key = id as DesktopBrowserLeaseId, lease = this.leases.get(key)
    if (!lease || lease.owner !== owner || !lease.ready || lease.guest.isDestroyed() || !this.allowedNavigation(lease.guest.getURL())) return { status: 'unavailable' }
    const { guest, epoch } = lease, url = guest.getURL(), frame = guest.mainFrame, signal = lease.captureLifetime.signal
    const current = (): boolean => !signal.aborted && this.leases.get(key) === lease && !owner.isDestroyed()
      && !guest.isDestroyed() && lease.epoch === epoch && guest.mainFrame === frame && guest.getURL() === url
    try {
      const pixels = await untilAbort(guest.capturePage(undefined, { stayHidden: true }), signal)
      if (!current()) return { status: 'cancelled' }
      if (pixels.isEmpty()) return { status: 'failed', code: 'BROWSER_CAPTURE_EMPTY' }
      return { status: 'captured', lease: key, url, epoch, dataUrl: pixels.toDataURL() }
    } catch (error) {
      if (!current()) return { status: 'cancelled' }
      console.error('Desktop browser capture failed', error)
      return { status: 'failed', code: 'BROWSER_CAPTURE_FAILED' }
    }
  }

  /**
   * Revoke an owned page and wait for its readers and native destruction; the persistent website Session is retained.
   * @param owner - authenticated IPC sender.
   * @param id - lease received over IPC.
   * @returns after admitted reads finish cleanup and the native page is destroyed.
   * @throws If the lease is invalid or belongs to another application window.
   */
  async release(owner: WebContents, id: unknown): Promise<void> {
    if (typeof id !== 'string') throw new Error('desktop browser: invalid guest lease')
    const key = id as DesktopBrowserLeaseId
    const lease = this.leases.get(key)
    if (lease === undefined) {
      const releasing = this.releasing.get(key)
      if (releasing && releasing.owner !== owner) throw new Error('desktop browser: guest belongs to another window')
      return releasing?.promise
    }
    if (lease.owner !== owner) throw new Error('desktop browser: guest belongs to another window')
    lease.readLifetime.abort()
    lease.captureLifetime.abort()
    if (this.active.get(owner) === key) this.active.delete(owner)
    lease.releaseInput?.()
    lease.disposeListeners()
    this.leases.delete(key)
    this.mediaGuests.delete(lease.guest.id)
    const binding = this.owners.get(owner)
    if (!lease.guest.isDestroyed()) lease.view.setVisible(false)
    if (lease.attached && binding && !binding.window.isDestroyed()) binding.window.contentView.removeChildView(lease.view)
    if (binding && ![...this.leases.values()].some(value => value.owner === owner)) {
      binding.revision = -1
      binding.presentation = undefined
    }
    const promise = (async () => {
      const reads = [...this.operations.values()].filter(operation => operation.lease === key)
      await Promise.allSettled(reads.map(operation => operation.promise))
      if (!lease.guest.isDestroyed()) {
        const destroyed = new Promise<void>((resolve) => { lease.guest.once('destroyed', resolve) })
        lease.guest.close({ waitForBeforeUnload: false })
        await destroyed
      }
    })()
    this.releasing.set(key, { owner, promise })
    try { await promise } finally { this.releasing.delete(key) }
  }

  /**
   * Stop native page admission and release page, window, and Session observers while retaining website data.
   * @returns after native pages and admitted readers have stopped; repeated calls share the same completion.
   */
  dispose(): Promise<void> {
    this.disposed = true
    return this.disposal ??= (async () => {
      await Promise.all([...this.leases].map(([id, lease]) => this.release(lease.owner, id)))
      await Promise.all([...this.releasing.values()].map(value => value.promise))
      for (const binding of this.owners.values()) binding.dispose()
      this.owners.clear()
      this.disposeSession?.()
    })()
  }

  /**
   * Register a trusted fixed reader; removal stops admission, aborts and drains its reads.
   * @param id - product-owned fixed reader identity.
   * @param read - trusted implementation that validates its JSON input.
   * @returns an idempotent disposer that waits for admitted readers to finish cleanup.
   */
  registerReader(id: BrowserReaderId, read: DesktopBrowserReader): () => Promise<void> {
    if (this.readers.has(id)) throw new Error(`Desktop browser reader is already registered: ${id}`)
    const entry: ReaderEntry = { read, lifetime: new AbortController(), pending: new Set() }
    this.readers.set(id, entry)
    return async () => {
      if (this.readers.get(id) === entry) this.readers.delete(id)
      entry.lifetime.abort()
      await Promise.allSettled([...entry.pending])
    }
  }

  /**
   * Describe only the primary owner's attached, ready document; no page JavaScript executes.
   * @param owner - authenticated primary renderer.
   * @param id - main-issued guest lease received over IPC.
   * @returns the ready document identity, or null when not authorized or ready.
   */
  describeReadTarget(owner: WebContents, id: unknown): BrowserReadTarget | null {
    if (typeof id !== 'string') return null
    const lease = this.leases.get(id as DesktopBrowserLeaseId), guest = lease?.guest
    if (!lease || lease.owner !== owner || !lease.attached || !lease.ready || !guest || guest.isDestroyed()
      || owner.isDestroyed() || !this.allowedNavigation(guest.getURL())) return null
    return { url: guest.getURL(), epoch: lease.epoch }
  }

  /**
   * Set the primary application's foreground visible lease; another selection aborts old reads.
   * @param owner - authenticated primary renderer.
   * @param id - owned guest lease received over IPC.
   * @param active - whether that occurrence is selected and visible.
   */
  setReadActive(owner: WebContents, id: unknown, active: unknown): void {
    if (typeof id !== 'string' || typeof active !== 'boolean') throw new Error('desktop browser: invalid read selection')
    const key = id as DesktopBrowserLeaseId, lease = this.leases.get(key)
    if (!lease || lease.owner !== owner) throw new Error('desktop browser: read selection belongs to another owner')
    if (active) {
      const previous = this.active.get(owner)
      if (previous !== undefined && previous !== key) {
        const old = this.leases.get(previous)
        old?.readLifetime.abort()
        if (old) {
          old.epoch++; old.readLifetime = new AbortController()
          old.captureLifetime.abort(); old.captureLifetime = new AbortController()
          this.observe(previous, old)
        }
      }
      this.active.set(owner, key)
    } else if (this.active.get(owner) === key) {
      this.active.delete(owner)
      lease.epoch++
      lease.readLifetime.abort()
      lease.readLifetime = new AbortController()
      lease.captureLifetime.abort(); lease.captureLifetime = new AbortController()
      this.observe(key, lease)
    }
  }

  /**
   * Cancel one read issued by this primary application owner and drain its handler.
   * @param owner - authenticated primary renderer.
   * @param id - read identity received over IPC.
   * @returns after admitted reader cleanup; absent reads have already ended.
   */
  async cancelRead(owner: WebContents, id: unknown): Promise<void> {
    if (typeof id !== 'string') throw new Error('desktop browser: invalid read identity')
    const operation = this.operations.get(id as BrowserReadId)
    if (!operation) return
    if (operation.owner !== owner) throw new Error('desktop browser: read belongs to another owner')
    operation.lifetime.abort()
    await operation.promise
  }

  /**
   * Admit a fixed JSON read only against this owner's attached, active and ready guest.
   * @param owner - authenticated primary renderer.
   * @param input - fixed reader request received over IPC.
   * @returns detached JSON, cancellation, or an explicit refusal after reader cleanup.
   */
  read(owner: WebContents, input: unknown): Promise<BrowserReadResult> {
    const parsed = readRequest.safeParse(input)
    if (!parsed.success) return Promise.resolve({ status: 'failed', code: 'BROWSER_READ_INVALID_REQUEST' })
    const request = parsed.data, id = request.id as BrowserReadId, key = request.lease as DesktopBrowserLeaseId
    if (this.operations.has(id)) return Promise.resolve({ status: 'failed', code: 'BROWSER_READ_BUSY' })
    const entry = this.readers.get(request.reader as BrowserReaderId)
    if (!entry) return Promise.resolve({ status: 'unavailable', reason: 'reader' })
    const lease = this.leases.get(key), guest = lease?.guest
    if (!lease || lease.owner !== owner || !lease.attached || !guest || owner.isDestroyed() || guest.isDestroyed()) {
      return Promise.resolve({ status: 'unavailable', reason: 'guest' })
    }
    if (this.active.get(owner) !== key) return Promise.resolve({ status: 'unavailable', reason: 'inactive' })
    if (!lease.ready || !this.allowedNavigation(guest.getURL())) return Promise.resolve({ status: 'unavailable', reason: 'not-ready' })
    if (lease.epoch !== request.expected.epoch || guest.getURL() !== request.expected.url) return Promise.resolve({ status: 'cancelled' })
    const lifetime = new AbortController(), epoch = lease.epoch, frame = guest.mainFrame
    const signal = AbortSignal.any([lifetime.signal, lease.readLifetime.signal, entry.lifetime.signal])
    const source: BrowserReadSource = { url: guest.getURL(), title: guest.getTitle(), epoch, capturedAt: new Date().toISOString() }
    const current = (): boolean => !signal.aborted && !owner.isDestroyed() && !guest.isDestroyed()
      && this.leases.get(key) === lease && lease.guest === guest && lease.epoch === epoch && lease.ready
      && guest.mainFrame === frame && guest.getURL() === source.url && this.active.get(owner) === key
      && this.readers.get(request.reader as BrowserReaderId) === entry
    const assertCurrent = (): void => { if (!current()) throw cancelled() }
    let documentToken: string | undefined
    const scope: DesktopBrowserReadScope = {
      source, signal, assertCurrent,
      media: () => {
        assertCurrent()
        return {
          owner, session: guest.session, responses: [...lease.mediaResponses.values()],
          allows: url => this.allowedNavigation(url),
        }
      },
      evaluate: async <T, A>(pageFunction: (arg: A) => T | Promise<T>, arg: A, maxResultBytes: number): Promise<T> => {
        assertCurrent()
        if (documentToken === undefined) {
          const token: unknown = await untilAbort(guest.executeJavaScriptInIsolatedWorld(READ_WORLD, [{
            code: `(()=>{const key=${JSON.stringify(DOCUMENT_TOKEN)};globalThis[key]??=${JSON.stringify(randomUUID())};return globalThis[key]})()`,
          }]), signal)
          assertCurrent()
          if (typeof token !== 'string') throw new Error('Desktop browser read document token is invalid')
          documentToken = token
        }
        const result: unknown = await untilAbort(guest.executeJavaScriptInIsolatedWorld(READ_WORLD, [{
          code: `(async()=>{const current=()=>globalThis[${JSON.stringify(DOCUMENT_TOKEN)}]===${JSON.stringify(documentToken)}&&location.href===${JSON.stringify(source.url)};if(!current())throw new Error('Document changed');const value=await (${pageFunction.toString()})(${JSON.stringify(arg)});if(!current())throw new Error('Document changed');return new TextEncoder().encode(JSON.stringify(value)).byteLength>${maxResultBytes}?{limited:true}:{limited:false,value}})()`,
        }]), signal)
        assertCurrent()
        const envelope = z.discriminatedUnion('limited', [
          z.object({ limited: z.literal(true) }).strict(), z.object({ limited: z.literal(false), value: z.json() }).strict(),
        ]).parse(result)
        if (envelope.limited) throw new HarnessError('Browser extraction exceeds its response byte budget', 'BROWSER_READ_RESULT_LIMIT')
        // The fixed reader decodes these foreign JSON fields before publishing its result.
        return envelope.value as T
      },
      fetch: async (url, options) => {
        assertCurrent()
        if (!this.allowedNavigation(url)) throw new HarnessError('Browser resource URL is not allowed', 'BROWSER_READ_RESOURCE_REFUSED')
        const fetchSignal = options?.signal ? AbortSignal.any([signal, options.signal]) : signal
        const response = await untilAbort(guest.session.fetch(url, {
          method: 'GET', credentials: options?.credentials ?? 'include', redirect: 'manual', referrer: source.url, signal: fetchSignal,
        }), fetchSignal)
        assertCurrent()
        return response
      },
    }
    const promise: Promise<BrowserReadResult> = Promise.resolve().then(async () => {
      try {
        assertCurrent()
        const value = await entry.read(scope, request.input)
        assertCurrent()
        return { status: 'read', source, value: z.json().parse(value) }
      } catch (error) {
        if (!current()) return { status: 'cancelled' }
        console.error('Desktop browser read failed', error)
        return { status: 'failed', code: error instanceof HarnessError ? error.code : 'BROWSER_READ_FAILED' }
      }
    })
    this.operations.set(id, { owner, lease: key, lifetime, promise })
    entry.pending.add(promise)
    const release = (): void => { this.operations.delete(id); entry.pending.delete(promise) }
    void promise.then(release, release)
    return promise
  }

  /**
   * Bind native pages and presentation to one application window.
   * @param window - primary application window.
   * @param attachInput - installs lease-scoped native input and returns its disposer.
   * @param blocked - whether a native Platform or update overlay owns the window.
   */
  bind(window: BrowserWindow, attachInput: (guest: WebContents, name: DesktopBrowserLeaseId) => () => void,
    blocked: () => boolean = () => false): void {
    const owner = window.webContents
    const events: Pick<EventEmitter, 'on' | 'off'> = window
    if (this.owners.has(owner)) throw new Error('Desktop browser owner is already bound')
    const binding: BrowserOwner = { window, attachInput, blocked, revision: -1, presentation: undefined, dispose: () => {} }
    this.owners.set(owner, binding)
    const refresh = (): void => { this.refreshPresentation(owner) }
    const releaseAll = (): void => {
      binding.presentation = undefined; binding.revision = -1
      for (const [id, lease] of this.leases) {
        if (lease.owner === owner) void this.release(owner, id).catch((error: unknown) => { console.error(error) })
      }
    }
    const navigateOwner = (event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>): void => {
      if (event.isMainFrame && !event.isSameDocument) releaseAll()
    }
    const destroyed = (): void => { releaseAll(); binding.dispose(); this.owners.delete(owner) }
    window.on('resize', refresh); window.on('show', refresh); window.on('hide', refresh)
    window.on('minimize', refresh); window.on('restore', refresh)
    owner.on('zoom-changed', refresh)
    events.on('dsh-native-occlusion-changed', refresh)
    owner.on('did-start-navigation', navigateOwner)
    owner.on('render-process-gone', releaseAll)
    owner.once('destroyed', destroyed)
    window.once('closed', destroyed)
    binding.dispose = () => {
      window.off('resize', refresh); window.off('show', refresh); window.off('hide', refresh)
      window.off('minimize', refresh); window.off('restore', refresh)
      owner.off('zoom-changed', refresh)
      events.off('dsh-native-occlusion-changed', refresh)
      owner.off('did-start-navigation', navigateOwner)
      owner.off('render-process-gone', releaseAll)
      owner.off('destroyed', destroyed)
      window.off('closed', destroyed)
    }
  }

  private owned(owner: WebContents, input: unknown): [DesktopBrowserLeaseId, GuestLease] {
    if (typeof input !== 'string') throw new HarnessError('Browser lease is invalid', 'BROWSER_LEASE_INVALID')
    const id = input as DesktopBrowserLeaseId, lease = this.leases.get(id)
    if (this.disposed || !lease || lease.owner !== owner || owner.isDestroyed() || lease.guest.isDestroyed())
      throw new HarnessError('Browser page is unavailable', 'BROWSER_UNAVAILABLE')
    return [id, lease]
  }

  private invalidateDocument(lease: GuestLease): void {
    lease.epoch++; lease.ready = false
    lease.mediaRequests.clear(); lease.mediaResponses.clear()
    lease.readLifetime.abort(); lease.readLifetime = new AbortController()
    lease.captureLifetime.abort(); lease.captureLifetime = new AbortController()
  }

  private observe(id: DesktopBrowserLeaseId, lease: GuestLease,
    patch: Partial<Pick<DesktopBrowserState, 'loading' | 'error'>> = {}): void {
    const guest = lease.guest
    if (this.leases.get(id) !== lease || guest.isDestroyed() || lease.owner.isDestroyed()) return
    const url = guest.getURL()
    lease.state = {
      sequence: lease.state.sequence + 1, epoch: lease.epoch,
      url: this.allowedNavigation(url) ? url : '', title: guest.getTitle(), loading: guest.isLoading(),
      ready: lease.ready && this.allowedNavigation(url),
      focused: lease.displayed && guest.isFocused(),
      canGoBack: guest.navigationHistory.canGoBack(), canGoForward: guest.navigationHistory.canGoForward(),
      error: lease.state.error, ...patch,
    }
    lease.owner.send(DESKTOP_IPC.browserStateChanged, { lease: id, state: lease.state })
  }

  private attachGuest(id: DesktopBrowserLeaseId, lease: GuestLease): void {
    const { guest, owner } = lease
    const navigation = (event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>): void => {
      if (!event.isMainFrame) return
      this.invalidateDocument(lease)
      this.observe(id, lease, { loading: true, error: null })
    }
    const ready = (): void => { lease.ready = true; this.observe(id, lease) }
    const inPage = (_event: Electron.Event, _url: string, mainFrame: boolean): void => { if (mainFrame) ready() }
    const observe = (): void => { this.observe(id, lease) }
    const failed = (_event: Electron.Event, code: number, description: string, _url: string, mainFrame: boolean): void => {
      if (!mainFrame || code === -3) return
      lease.ready = false
      this.observe(id, lease, { loading: false, error: { code, description } })
    }
    const crashed = (): void => {
      this.invalidateDocument(lease)
      this.observe(id, lease, { loading: false, error: { code: -2, description: 'Browser page stopped' } })
    }
    const frameNavigation = (event: Electron.Event<Electron.WebContentsWillFrameNavigateEventParams>): void => {
      if (event.isMainFrame && !this.allowedNavigation(event.url)) event.preventDefault()
    }
    const redirect = (event: Electron.Event<Electron.WebContentsWillRedirectEventParams>): void => {
      if (event.isMainFrame && !this.allowedNavigation(event.url)) event.preventDefault()
    }
    const denyWebview = (event: Electron.Event): void => { event.preventDefault() }
    const denyLogin = (event: Electron.Event, _details: Electron.AuthenticationResponseDetails, _authInfo: Electron.AuthInfo,
      callback: (username?: string, password?: string) => void): void => { event.preventDefault(); callback() }
    const destroyed = (): void => { void this.release(owner, id).catch((error: unknown) => { console.error(error) }) }
    guest.setWindowOpenHandler(({ url, postBody }) => {
      if (this.leases.get(id) === lease && !owner.isDestroyed() && postBody === undefined && this.allowedNavigation(url)) {
        const request: DesktopBrowserOpenRequest = { lease: id, url: new URL(url).href }
        owner.send(DESKTOP_IPC.browserOpenRequested, request)
      }
      return { action: 'deny' }
    })
    guest.on('did-start-navigation', navigation)
    guest.on('dom-ready', ready); guest.on('did-navigate-in-page', inPage)
    guest.on('did-navigate', observe); guest.on('page-title-updated', observe)
    guest.on('did-start-loading', observe); guest.on('did-stop-loading', observe)
    guest.on('focus', observe); guest.on('blur', observe)
    guest.on('did-fail-load', failed); guest.on('render-process-gone', crashed)
    guest.on('will-frame-navigate', frameNavigation); guest.on('will-redirect', redirect)
    guest.on('will-attach-webview', denyWebview); guest.on('login', denyLogin)
    guest.once('destroyed', destroyed)
    lease.disposeListeners = () => {
      guest.off('did-start-navigation', navigation)
      guest.off('dom-ready', ready); guest.off('did-navigate-in-page', inPage)
      guest.off('did-navigate', observe); guest.off('page-title-updated', observe)
      guest.off('did-start-loading', observe); guest.off('did-stop-loading', observe)
      guest.off('focus', observe); guest.off('blur', observe)
      guest.off('did-fail-load', failed); guest.off('render-process-gone', crashed)
      guest.off('will-frame-navigate', frameNavigation); guest.off('will-redirect', redirect)
      guest.off('will-attach-webview', denyWebview); guest.off('login', denyLogin)
      guest.off('destroyed', destroyed)
    }
  }

  private configureSession(browserSession: Session): void {
    const userAgent = app.userAgentFallback.replace(/ \S+\/\S+(?= Chrome\/)| Electron\/\S+/gu, '')
    browserSession.setUserAgent(userAgent)
    browserSession.setPermissionRequestHandler((_contents, _permission, callback) => { callback(false) })
    browserSession.setPermissionCheckHandler(() => false)
    browserSession.setDevicePermissionHandler(() => false)
    browserSession.setDisplayMediaRequestHandler((_request, callback) => { callback({}) })
    const denyDownload = (event: Electron.Event): void => { event.preventDefault() }
    browserSession.on('will-download', denyDownload)
    browserSession.webRequest.onBeforeRequest((details, callback) => {
      const url = new URL(details.url)
      const network = ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol)
      const cancel = network
        ? url.username !== '' || url.password !== '' || this.isApplicationHost(url)
        : !['about:', 'data:', 'blob:'].includes(url.protocol)
      if (!cancel && (url.protocol === 'http:' || url.protocol === 'https:') && details.method === 'GET'
        && ['media', 'xhr', 'other'].includes(details.resourceType) && details.webContentsId !== undefined) {
        const lease = this.mediaGuests.get(details.webContentsId)
        if (lease?.guest && details.frame === lease.guest.mainFrame) {
          if (lease.mediaRequests.size >= 256) {
            const oldest = lease.mediaRequests.values().next().value
            if (oldest !== undefined) lease.mediaRequests.delete(oldest)
          }
          lease.mediaRequests.add(details.id)
        }
      }
      callback({ cancel })
    })
    browserSession.webRequest.onResponseStarted((details) => { this.observeMedia(details) })
    this.disposeSession = () => {
      browserSession.removeListener('will-download', denyDownload)
      browserSession.webRequest.onBeforeRequest(null); browserSession.webRequest.onResponseStarted(null)
      browserSession.setPermissionRequestHandler(null); browserSession.setPermissionCheckHandler(null)
      browserSession.setDevicePermissionHandler(null); browserSession.setDisplayMediaRequestHandler(null)
    }
  }

  private observeMedia(details: OnResponseStartedListenerDetails): void {
    if (details.webContentsId === undefined) return
    const lease = this.mediaGuests.get(details.webContentsId)
    if (!lease?.guest || !lease.mediaRequests.delete(details.id) || details.frame !== lease.guest.mainFrame
      || details.statusCode < 200 || details.statusCode >= 300 || details.url.length > 8192) return
    const path = new URL(details.url).pathname.toLowerCase()
    const mime = Object.entries(details.responseHeaders ?? {}).find(([name]) => name.toLowerCase() === 'content-type')
      ?.[1][0]?.split(';')[0]?.trim().toLowerCase()
    let kind: DesktopBrowserMediaResponse['kind']
    if (path.endsWith('.m3u8') || mime === 'application/vnd.apple.mpegurl' || mime === 'application/x-mpegurl') kind = 'hls'
    else if (path.endsWith('.mpd') || mime === 'application/dash+xml') kind = 'dash'
    else if (details.resourceType === 'media' || mime?.startsWith('video/') || mime?.startsWith('audio/')
      || /\.(?:m4s|mp4|m4a|ts|mpegts|aac)$/u.test(path)) kind = 'media'
    else return
    const key = details.url
    lease.mediaResponses.delete(key)
    const limit = kind === 'media' ? 128 : 32
    const matching = [...lease.mediaResponses].filter(([, value]) => (value.kind === 'media') === (kind === 'media'))
    if (matching.length >= limit) {
      const oldest = matching[0]
      if (oldest !== undefined) lease.mediaResponses.delete(oldest[0])
    }
    lease.mediaResponses.set(key, { url: key, kind })
  }

  private allowedNavigation(value: string): boolean {
    if (!URL.canParse(value)) return false
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && url.username === '' && url.password === ''
      && !this.isApplicationHost(url)
  }

  private isApplicationHost(url: URL): boolean {
    if (this.deviceOrigin && url.host === new URL(this.deviceOrigin).host) return true
    const value = this.hostUrl()
    if (value === undefined) return false
    const host = new URL(value)
    return url.port === host.port
      && (url.hostname === host.hostname || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  }
}
