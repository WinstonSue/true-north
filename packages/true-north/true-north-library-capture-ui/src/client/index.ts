/** Native Browser capture action and one root-owned Library review page. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-browser/client'
import type {} from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { CaptureAction } from './CaptureAction.tsx'
import { BookmarkAction, BookmarkNotice, createBookmarkActions } from './BookmarkAction.tsx'
import { CaptureReviewPage } from './ReviewPage.tsx'
import { createCaptureStore } from './store.ts'
import { en, zh, type CaptureLocaleKey } from './locales.ts'
import type { CaptureActions } from './types.ts'
import type { DesktopLibraryVideoBridge } from '../types.ts'
import { VideoCaptureAction, VideoCaptureReviewPage, type VideoActions } from './VideoCapture.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { /** Human review of a frozen native Browser capture. */ trueNorthLibraryCapture: CaptureLocaleKey }
}
export const inject = ['slots', 'locale', 'layout', 'remote', 'remote.trueNorthLibrary', 'trueNorthNavigation']
/**
 * Register root review before its toolbar consumers; teardown releases consumers first.
 * @param ctx - Lifecycle owner of dictionaries and native registrations.
 */
export function apply(ctx: Context): void {
  const store = createCaptureStore(), panel = 'true-north-library-capture' as MainPanelId
  ctx.effect(() => ctx.locale.register('trueNorthLibraryCapture', { en, zh }), 'library capture: dictionaries')
  const inject = (): CaptureActions => ({
    limits: () => ctx.remote.trueNorthLibrary.snapshot({}),
    execute: (command, id) => ctx.remote.trueNorthLibrary.execute(command, id),
    showReview: () => { ctx.layout.selectPanel(panel) },
    openLibrary: () => { ctx.layout.selectPanel('true-north-library' as MainPanelId) },
    openResource: uri => ctx.trueNorthNavigation.open(uri),
  })
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: panel, locale: 'trueNorthLibraryCapture', store, inject,
  }, CaptureReviewPage))
  ctx.slots.inject('sidebar.browser.toolbar.action', () => ctx.slots.register({
    name: 'sidebar.browser.toolbar.action', id: 'library-capture', locale: 'trueNorthLibraryCapture', store, inject,
  }, CaptureAction))
  const bookmark = createBookmarkActions((command, id) => ctx.remote.trueNorthLibrary.execute(command, id))
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'library-bookmark-result', locale: 'trueNorthLibraryCapture', inject: () => bookmark,
  }, BookmarkNotice))
  ctx.slots.inject('sidebar.browser.toolbar.action', () => ctx.slots.register({
    name: 'sidebar.browser.toolbar.action', id: 'library-bookmark', locale: 'trueNorthLibraryCapture',
    inject: () => bookmark,
  }, BookmarkAction))
  const desktop = (globalThis as typeof globalThis & {
    dshDesktop?: { readonly libraryVideo?: DesktopLibraryVideoBridge }
  }).dshDesktop
  if (desktop?.libraryVideo) {
    const bridge = desktop.libraryVideo, videoPanel = 'true-north-library-video-capture' as MainPanelId
    const video = (): VideoActions => ({
      ...inject(), bridge, showVideoReview: () => { ctx.layout.selectPanel(videoPanel) },
    })
    ctx.slots.inject('main', () => ctx.slots.register({
      name: 'main', key: videoPanel, locale: 'trueNorthLibraryCapture', inject: video,
    }, VideoCaptureReviewPage))
    ctx.slots.inject('sidebar.browser.toolbar.action', () => ctx.slots.register({
      name: 'sidebar.browser.toolbar.action', id: 'library-video-capture', locale: 'trueNorthLibraryCapture', inject: video,
    }, VideoCaptureAction))
  }
}
