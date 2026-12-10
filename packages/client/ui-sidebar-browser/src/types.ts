/** Type-only Electron bridge declarations shared by the desktop shell and browser provider. */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'

/** Identity of a trusted main-process read implementation. */
export type BrowserReaderId = Branded<'BrowserReaderId'>
/** Identity of one cancellable read; it never authorizes a domain write. */
export type BrowserReadId = Branded<'BrowserReadId'>
/** Fixed reader and JSON input selected by an explicit user action. */
export interface BrowserReadInvocation { readonly id: BrowserReadId; readonly reader: BrowserReaderId; readonly input: JsonValue }
/** The exact document observed by a main-process read. */
export interface BrowserReadSource { readonly url: string; readonly title: string; readonly epoch: number; readonly capturedAt: string }
/** Main-owned read generation; navigation and foreground selection changes revoke old gestures. */
export interface BrowserReadTarget { readonly url: string; readonly epoch: number }
/** Cancelled and unavailable reads never carry page content. */
export type BrowserReadResult =
  | { readonly status: 'read'; readonly source: BrowserReadSource; readonly value: JsonValue }
  | { readonly status: 'cancelled' }
  | { readonly status: 'unavailable'; readonly reason: 'guest' | 'reader' | 'not-ready' | 'inactive' }
  | { readonly status: 'failed'; readonly code: string }
/** Main authorizes the lease independently of the reader's JSON input. */
export interface DesktopBrowserReadRequest extends BrowserReadInvocation {
  readonly lease: DesktopBrowserLeaseId
  readonly expected: BrowserReadTarget
}
/** Fixed operations only; scripts and arbitrary native target identifiers are not accepted. */
export interface DesktopBrowserReaderBridge {
  /**
   * Describe the current document without reading its DOM.
   * @param lease - owned guest.
   * @returns its ready document identity, or null before readiness or after lease loss.
   */
  describe(lease: DesktopBrowserLeaseId): Promise<BrowserReadTarget | null>
  /**
   * Read the lease's current document through a registered implementation.
   * @param request - explicit fixed-reader invocation and expected document identity.
   * @returns detached content, cancellation, or an explicit refusal.
   */
  read(request: DesktopBrowserReadRequest): Promise<BrowserReadResult>
  /**
   * Cancel only this owner's read.
   * @param id - previously admitted read identity.
   * @returns after cancellation and reader cleanup; absent reads are already finished.
   */
  cancel(id: BrowserReadId): Promise<void>
}

/** Main-issued identity of one guest reservation. */
export type DesktopBrowserLeaseId = Branded<'DesktopBrowserLeaseId'>

/** Main-observed navigation state, ordered independently from document generations. */
export interface DesktopBrowserState {
  readonly sequence: number
  readonly epoch: number
  readonly url: string
  readonly title: string
  readonly loading: boolean
  readonly ready: boolean
  readonly focused: boolean
  readonly canGoBack: boolean
  readonly canGoForward: boolean
  readonly error: { readonly code: number; readonly description: string } | null
}

/** One hidden native page; its storage partition remains private to main. */
export interface DesktopBrowserReservation {
  readonly lease: DesktopBrowserLeaseId
  readonly state: DesktopBrowserState
}

/** Renderer layout-viewport coordinates in CSS pixels, converted to native DIPs by main. */
export interface DesktopBrowserBounds { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** Complete presentation facts for one owned native page. */
export interface DesktopBrowserPresentation {
  readonly lease: DesktopBrowserLeaseId
  readonly bounds: DesktopBrowserBounds | null
  readonly visible: boolean
  readonly occluded: boolean
  readonly interactionBlocked: boolean
  readonly order: number
}

/** One ordered window-layout update; only a displayed, unblocked page may be active. */
export interface DesktopBrowserPresentationBatch {
  readonly revision: number
  readonly activeLease: DesktopBrowserLeaseId | null
  readonly views: readonly DesktopBrowserPresentation[]
}

/** Presentation-only pixels; snapshots are never persisted or submitted to native readers. */
export type DesktopBrowserCaptureResult =
  | { readonly status: 'captured'; readonly lease: DesktopBrowserLeaseId; readonly url: string; readonly epoch: number; readonly dataUrl: string }
  | { readonly status: 'cancelled' | 'unavailable' }
  | { readonly status: 'failed'; readonly code: string }

/** Fixed native navigation and explicit focus operations. */
export type DesktopBrowserCommand = 'back' | 'forward' | 'reload' | 'focus'

/** Main-approved request to open an HTTP(S) page from an existing guest. */
export interface DesktopBrowserOpenRequest {
  readonly lease: DesktopBrowserLeaseId
  readonly url: string
}

/** Origin-scoped operations; no Electron objects or arbitrary IPC cross this interface. */
export interface DesktopBrowserBridge {
  /** Absent on desktop versions without the native read capability. */
  readonly readers?: DesktopBrowserReaderBridge
  /**
   * Reserve a hidden page in the shared persistent website session.
   * @returns the owner-scoped lease and initial observations.
   */
  acquire(): Promise<DesktopBrowserReservation>
  /**
   * Navigate an owned page to an allowed website.
   * @param lease - owned page.
   * @param url - HTTP(S) address.
   * @returns after navigation settles or is superseded.
   */
  navigate(lease: DesktopBrowserLeaseId, url: string): Promise<void>
  /**
   * Dispatch a fixed navigation or focus operation.
   * @param lease - owned page.
   * @param command - fixed operation.
   * @returns after dispatch.
   */
  command(lease: DesktopBrowserLeaseId, command: DesktopBrowserCommand): Promise<void>
  /**
   * Commit geometry, visibility and reader selection in one ordered update.
   * @param batch - measured window presentation.
   * @returns after native visibility and read admission are updated.
   */
  present(batch: DesktopBrowserPresentationBatch): Promise<void>
  /**
   * Capture presentation pixels without exposing the page to input.
   * @param lease - owned page, including an occluded page.
   * @returns current pixels or an explicit non-image outcome.
   */
  capture(lease: DesktopBrowserLeaseId): Promise<DesktopBrowserCaptureResult>
  /**
   * Destroy a page while retaining website cookies and storage.
   * @param lease - the caller's reservation.
   * @returns after its guest has been destroyed.
   */
  release(lease: DesktopBrowserLeaseId): Promise<void>
  /**
   * Subscribe before the page's first navigation to receive native observations.
   * @param lease - owned page.
   * @param listener - ordered native observations.
   * @returns unsubscribe callback.
   */
  onStateChanged(lease: DesktopBrowserLeaseId, listener: (state: DesktopBrowserState) => void): () => void
  /**
   * Observe approved popup links without granting native window creation.
   * @param lease - originating guest.
   * @param listener - approved URL consumer.
   * @returns unsubscribe callback.
   */
  onOpenRequested(lease: DesktopBrowserLeaseId, listener: (url: string) => void): () => void
}
