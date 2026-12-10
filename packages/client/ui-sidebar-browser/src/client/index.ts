/** Register the HTTP(S) Browser tab type in the right Sidebar. */
import type { TooltipPlacement } from '@deepseek-ai/dsh-client-ui-primitives'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { BrowserReadInvocation, BrowserReadResult } from '../types.ts'

export { apply, inject } from './apply.ts'
export type { BrowserBodyProps } from './browser/BrowserBody.tsx'
export type { BrowserControllerState, BrowserInjected, BrowserMountRequest } from './browser/BrowserController.ts'
export type { BrowserFrame, BrowserFrameState, BrowserLoadError, BrowserSandboxControl } from './contract/BrowserFrame.ts'
export type { BrowserPage, BrowserPageFactory, BrowserPageOptions } from './contract/BrowserPage.ts'
export type { BrowserPresentation } from './contract/BrowserPresentation.ts'
export type { BrowserFailure, BrowserHistoryEntry, BrowserNavigationStatus, BrowserTabState } from './contract/BrowserPersistence.ts'
export type { SidebarBrowserKey } from './locales.ts'
export type { BrowserState } from './browser/store.ts'
export type { BrowserAddressFailure, BrowserAddressResult, BrowserTarget } from './contract/BrowserAddress.ts'
export type { BrowserReadInvocation, BrowserReadResult } from '../types.ts'

/** Observed page address and display title from the currently loaded Browser document. */
export interface BrowserToolbarPage {
  readonly url: string
  readonly title: string
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    /** Explicit actions bound to the current visible Browser document. */
    'sidebar.browser.toolbar.action': {
      kind: 'list'
      scope: 'root'
      owner: {
        readonly readable: boolean
        readonly active: boolean
        readonly url: string | null
        /** The loaded visible document's observed URL and title, or null while unavailable. */
        readonly page: BrowserToolbarPage | null
        /** @param placement - Fitting toolbar tooltip. @returns Whether it stays above the Browser stage and avoids other stages. */
        allowToolbarTooltip(this: void, placement: TooltipPlacement): boolean
        /**
         * Invoke a fixed reader; the owner cancels and discards stale replies.
         * @param invocation - registered reader and JSON input.
         * @param signal - explicit user cancellation.
         * @returns detached content or an explicit refusal after cleanup.
         */
        read(this: void, invocation: BrowserReadInvocation, signal: AbortSignal): Promise<BrowserReadResult>
      }
    }
  }
}

declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightTabParamsMap {
    /** Optional initial Browser URL. */
    browser: { readonly url?: string }
  }
}
