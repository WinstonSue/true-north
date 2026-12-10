/** Register the Browser tab and assemble its carrier. */
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { DesktopBrowserBridge } from '../types.ts'
import { BrowserBody, type BrowserBodyProps } from './browser/BrowserBody.tsx'
import { BrowserTitle } from './browser/BrowserTitle.tsx'
import { createBrowserControllers, type BrowserInjected } from './browser/BrowserController.ts'
import { browserAddressCheckpoint, currentBrowserTarget } from './browser/BrowserPersistence.ts'
import { emptyBrowserFrame } from './browser/emptyBrowserFrame.ts'
import { createBrowserStore } from './browser/store.ts'
import { parseBrowserAddress } from './browser/url.ts'
import type { BrowserPage, BrowserPageFactory, BrowserPageOptions } from './contract/BrowserPage.ts'
import { BROWSER_ID, browserDefinition } from './definition.tsx'
import { ElectronBrowserCoordinator } from './electron/ElectronBrowserCoordinator.ts'
import { ElectronNativeFrame } from './electron/ElectronNativeFrame.ts'
import { ElectronNativePresentation } from './electron/ElectronNativePresentation.ts'
import { IframeImpl } from './iframe/IframeImpl.ts'
import { IframePresentation } from './iframe/IframePresentation.ts'
import { en, ja, es, fr, de, ru, pt, zh } from './locales.ts'

/** Required Browser services. */
export const inject = ['slots', 'locale', 'sidebarRight', 'sidebarRightTabs']

/** Register the Browser type, localized guide entry, body, and title. */
export function apply(ctx: Context): void {
  const namespace = 'sidebarBrowser'
  const t = ctx.locale.bind(namespace)
  ctx.inject(['shortcuts'], (ctx) => {
    ctx.effect(() => ctx.shortcuts.register({
      id: 'browser.new' as ShortcutCommandId, label: () => t('guide.title'), aliases: ['browser', 'new browser tab'],
      defaults: {
        'desktop:macos': { code: 'KeyT', modifiers: ['primary'] },
        'desktop:windows': { code: 'KeyT', modifiers: ['primary'] },
        'desktop:linux': { code: 'KeyT', modifiers: ['primary'] },
        'web:macos': { code: 'KeyT', modifiers: ['primary', 'alt'] },
        'web:windows': { code: 'KeyT', modifiers: ['primary', 'alt'] },
      },
      // Each tab plugin owns its command's availability, localized refusal, and tab kind.
      /* jscpd:ignore-start */
      regions: ['page', 'editable', 'terminal'], modals: [],
      resolve: ({ target: element }) => {
        const target = ctx.sidebarRight.commandTarget(element)
        if (target === undefined) return { status: 'blocked', reason: t('shortcut.noSession') }
        return { status: 'handled', run: () => { ctx.sidebarRight.openTabFromTarget('browser', target) } }
      },
      /* jscpd:ignore-end */
    }), 'ui-sidebar-browser: shortcut')
  })
  const workbench = ctx.sidebarRight.workbench
  const store = createBrowserStore(!workbench)
  const openTabs = ctx.sidebarRight.openTabs
  const carrier = (globalThis as typeof globalThis & {
    dshDesktop?: { readonly protocolVersion: number; readonly browser?: DesktopBrowserBridge }
  }).dshDesktop
  const desktop = carrier?.protocolVersion === 1 ? carrier.browser : undefined
  ctx.effect(() => ctx.locale.register(namespace, { zh, en, ja, es, fr, de, ru, pt }), 'ui-sidebar-browser.copy')
  ctx.effect(() => ctx.sidebarRightTabs.register({ ...browserDefinition(t), workbench: true, keepMounted: workbench || desktop !== undefined }), 'ui-sidebar-browser.type')
  const factory: BrowserPageFactory = desktop === undefined ? createIframePage : (() => {
    const coordinator = new ElectronBrowserCoordinator(desktop, window)
    ctx.effect(() => () => coordinator.dispose(), 'ui-sidebar-browser.native-presentation')
    return options => createElectronPage(options, desktop, coordinator)
  })()
  const controllers = new Map<BrowserBodyProps['sessionId'] | undefined, BrowserInjected>()
  ctx.effect(() => async () => {
    const pending = [...controllers.values()].map(controller => controller.dispose())
    controllers.clear()
    await Promise.all(pending)
  }, 'ui-sidebar-browser.frames')
  const injectBrowser = (sessionId: BrowserBodyProps['sessionId'] | undefined, actions: Parameters<BrowserInjected['rebind']>[0]): BrowserInjected => {
    const existing = controllers.get(sessionId)
    if (existing !== undefined) {
      existing.rebind(actions)
      return existing
    }
    const current = () => workbench || ctx.sidebarRight.mounted.getSnapshot() === sessionId
    const controller = createBrowserControllers(actions, factory, tabId => workbench ? ctx.sidebarRight.hasWorkbenchTab(tabId)
      : openTabs.getSnapshot().some(tab => tab.sessionId === sessionId && tab.tabId === tabId),
    tabId => current() && ctx.sidebarRight.active()?.id === tabId,
    (tabId) => { if (current()) ctx.sidebarRight.focus(tabId) })
    controllers.set(sessionId, controller)
    return controller
  }
  const children = { 'sidebar.browser.toolbar.action': { kind: 'list', scope: 'root' } } as const
  if (workbench) {
    ctx.effect(() => ctx.slots.inject('sidebar.right.workbench.tab', () => ctx.slots.register({
      name: 'sidebar.right.workbench.tab', key: BROWSER_ID, locale: namespace, store, children,
      inject: actions => injectBrowser(undefined, actions),
    }, BrowserBody)), 'ui-sidebar-browser.workbench body')
    ctx.effect(() => ctx.slots.inject('sidebar.right.workbench.tab.title', () => ctx.slots.register({
      name: 'sidebar.right.workbench.tab.title', key: BROWSER_ID, store,
    }, BrowserTitle)), 'ui-sidebar-browser.workbench title')
    return
  }
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab', key: BROWSER_ID, locale: namespace, store, children, inject: injectBrowser,
  }, BrowserBody)), 'ui-sidebar-browser.body')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab.title', key: BROWSER_ID, store,
  }, BrowserTitle)), 'ui-sidebar-browser.title')
}

/**
 * Assemble an idle iframe provider and its DOM presentation.
 * @param options - saved navigation and callbacks.
 * @returns the Web page's navigation and presentation objects.
 */
export function createIframePage(options: BrowserPageOptions): BrowserPage {
  const presentation = new IframePresentation({
    loaded: (revision) => { frame.handleLoaded(revision) },
    failed: (revision) => { frame.handleLoadFailed(revision) },
    remounted: () => { frame.reload() },
  })
  const frame = new IframeImpl(options, presentation, emptyBrowserFrame())
  return { frame, presentation }
}

/**
 * Create an idle native page; acquisition waits for a mounted stage and explicit navigation.
 * @param options - checkpoint and source-tab callbacks.
 * @param bridge - desktop transport.
 * @param coordinator - shared window presentation owner.
 * @returns separate frame and presentation faces.
 */
export function createElectronPage(options: BrowserPageOptions, bridge: DesktopBrowserBridge,
  coordinator: ElectronBrowserCoordinator): BrowserPage {
  const presentation = new ElectronNativePresentation(coordinator, (mounted) => { frame.attach(mounted) })
  const frame = new ElectronNativeFrame({
    initialState: emptyBrowserFrame(),
    initialTarget: currentBrowserTarget(options.initial),
    parseAddress: parseBrowserAddress,
    persist: (target, revision) => { options.persist(browserAddressCheckpoint(target, revision)) },
    openRequested: options.openRequested,
    focused: options.focused,
  }, bridge, presentation)
  return { frame, presentation }
}
