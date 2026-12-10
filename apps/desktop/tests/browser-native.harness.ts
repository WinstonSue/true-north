/** Native page doubles retain real event and document-generation behavior without an Electron process. */
import { EventEmitter } from 'node:events'
import { createContext, runInContext } from 'node:vm'
import type { BrowserWindow, NativeImage, WebContents, WebFrameMain } from 'electron'
import { vi, type Mock } from 'vitest'

interface BrowserSession extends EventEmitter {
  setUserAgent: Mock<(value: string) => void>
  setPermissionRequestHandler: Mock
  setPermissionCheckHandler: Mock
  setDevicePermissionHandler: Mock
  setDisplayMediaRequestHandler: Mock
  webRequest: { onBeforeRequest: Mock; onResponseStarted: Mock }
  fetch: Mock<(url: string, options?: RequestInit) => Promise<Response>>
}

interface NativeBrowserView {
  webContents: BrowserContents
  setVisible: Mock<(value: boolean) => void>
  setBounds: Mock<(bounds: { x: number; y: number; width: number; height: number }) => void>
}

interface NativeBrowserWindow extends EventEmitter, Pick<BrowserWindow,
  'isDestroyed' | 'isVisible' | 'isMinimized' | 'getContentBounds' | 'hide' | 'show' | 'minimize' | 'restore' | 'destroy'> {
  webContents: BrowserContents
  contentView: {
    children: object[]
    addChildView: Mock<(view: object, index?: number) => void>
    removeChildView: Mock<(view: object) => void>
  }
  isFocused: Mock<() => boolean>
  isEnabled: Mock<() => boolean>
}

interface NativeBrowserFixture {
  session: BrowserSession
  contents: BrowserContents
  window: NativeBrowserWindow
  views: NativeBrowserView[]
  owner: WebContents
  nativeWindow: BrowserWindow
  create(): NativeBrowserView
}

/** @returns a private Session double for one registry fixture. */
export function browserSession(): BrowserSession {
  return Object.assign(new EventEmitter(), {
    setUserAgent: vi.fn<(value: string) => void>(),
    setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn(), setDevicePermissionHandler: vi.fn(),
    setDisplayMediaRequestHandler: vi.fn(),
    webRequest: { onBeforeRequest: vi.fn(), onResponseStarted: vi.fn() },
    fetch: vi.fn<(url: string, options?: RequestInit) => Promise<Response>>(),
  })
}

/** Event-driven native contents whose close emits the terminal destruction event. */
export class BrowserContents extends EventEmitter {
  url = 'about:blank'
  title = 'Selected article'
  loading = false
  destroyed = false
  zoom = 1
  readonly mainFrame = {} as WebFrameMain
  world = createContext({ location: { href: this.url }, TextEncoder })
  readonly navigationHistory: { canGoBack: Mock<() => boolean>; canGoForward: Mock<() => boolean>; goBack: Mock; goForward: Mock }
    = { canGoBack: vi.fn(() => false), canGoForward: vi.fn(() => false), goBack: vi.fn(), goForward: vi.fn() }
  readonly close = vi.fn(() => { this.destroyed = true; this.emit('destroyed') })
  readonly loadURL = vi.fn(async (url: string) => { this.navigate(url) })
  readonly reload = vi.fn(() => { this.navigate(this.url) })
  readonly focus: Mock = vi.fn()
  readonly isFocused = vi.fn(() => false)
  readonly capturePage = vi.fn<(_rect?: unknown, _options?: unknown) => Promise<Pick<NativeImage, 'isEmpty' | 'toDataURL'>>>(async () => ({
    isEmpty: () => false, toDataURL: () => 'data:image/png;base64,cGl4ZWxz',
  }))
  readonly executeJavaScriptInIsolatedWorld = vi.fn(async (_id: number, scripts: { code: string }[]): Promise<unknown> => {
    const result: unknown = runInContext(scripts[0]!.code, this.world)
    return result
  })
  readonly setWindowOpenHandler = vi.fn<(handler: Parameters<WebContents['setWindowOpenHandler']>[0]) => void>()
  readonly send: Mock = vi.fn()
  constructor(readonly session: ReturnType<typeof browserSession>, readonly id: number) { super() }
  isDestroyed(): boolean { return this.destroyed }
  getURL(): string { return this.url }
  getTitle(): string { return this.title }
  isLoading(): boolean { return this.loading }
  getZoomFactor(): number { return this.zoom }
  navigate(url: string): void {
    this.loading = true
    this.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url }, url, false, true)
    this.url = url
    this.world = createContext({ location: { href: url }, TextEncoder })
    this.loading = false
    this.emit('dom-ready'); this.emit('did-navigate', {}, url); this.emit('did-stop-loading')
  }
}

/** @param value - implemented owner methods. @returns the native owner supplied to the real registry. */
export function nativeBrowserContents(value: Pick<WebContents, 'getURL' | 'getTitle' | 'isDestroyed'>): WebContents {
  return value as WebContents
}

/** @returns private native page creation, owner lifecycle, and geometry observations. */
export function nativeBrowserFixture(): NativeBrowserFixture {
  const session = browserSession(), contents = new BrowserContents(session, 0)
  const views: NativeBrowserView[] = []
  let visible = true, minimized = false, destroyed = false
  const children: object[] = []
  const window = Object.assign(new EventEmitter(), {
    webContents: contents,
    contentView: {
      children,
      addChildView: vi.fn((view: object, index?: number) => {
        const previous = children.indexOf(view)
        if (previous !== -1) children.splice(previous, 1)
        children.splice(index ?? children.length, 0, view)
      }),
      removeChildView: vi.fn((view: object) => { const index = children.indexOf(view); if (index !== -1) children.splice(index, 1) }),
    },
    isDestroyed: () => destroyed, isVisible: () => visible, isMinimized: () => minimized,
    isFocused: vi.fn(() => true), isEnabled: vi.fn(() => true),
    getContentBounds: () => ({ x: 50, y: 40, width: 900, height: 650 }),
    hide: () => { visible = false; window.emit('hide') }, show: () => { visible = true; window.emit('show') },
    minimize: () => { minimized = true; window.emit('minimize') }, restore: () => { minimized = false; window.emit('restore') },
    destroy: () => { destroyed = true; contents.destroyed = true; contents.emit('destroyed'); window.emit('closed') },
  })
  const nativeWindow: Pick<BrowserWindow, 'isDestroyed' | 'getContentBounds'> = window
  return {
    session, contents, window, views,
    // These doubles implement the Electron members the real registry exercises.
    owner: nativeBrowserContents(contents), nativeWindow: nativeWindow as BrowserWindow,
    create: () => {
      const view = { webContents: new BrowserContents(session, views.length + 1),
        setVisible: vi.fn<(value: boolean) => void>(),
        setBounds: vi.fn<(bounds: { x: number; y: number; width: number; height: number }) => void>() }
      views.push(view)
      return view
    },
  }
}
