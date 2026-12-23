/** Native global inbox contributions and lifecycle-owned command admission. */
import type { Context } from '@deepseek-ai/cordis'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import { RemoteSectionIcon, RemoteSettings } from './RemoteSettings.tsx'
import { PhoneSectionIcon, PhoneSettings, type PhoneActions } from './PhoneSettings.tsx'
import { en, zh, type NotificationLocaleKey } from './locales.ts'
import { inboxResource } from './resource.ts'
import { createInboxStore, type InboxRequest } from './store.ts'
import { InboxPage, InboxIcon, type InboxActions } from './Inbox.tsx'
import { openInboxTarget } from './navigation.ts'
import { TrueNorthNotificationPresentation } from './presentation.ts'
export type { NotificationPresentation, TrueNorthNotificationPresentation } from './presentation.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { /** Global business inbox controls and feedback. */ trueNorthNotifications: NotificationLocaleKey }
}
export const inject = ['slots', 'locale', 'resources', 'remote', 'remote.trueNorthNotifications', 'layout', 'trueNorthNavigation']

/**
 * Register the shared inbox without adding a model-write capability.
 * @param ctx - Owner of Client services and root store contributions.
 */
export function apply(ctx: Context): void {
  const presentation = new TrueNorthNotificationPresentation()
  ctx.effect(() => ctx.reflect.provide('trueNorthNotificationPresentation', presentation), 'Inbox source presentations')
  ctx.effect(() => ctx.locale.register('trueNorthNotifications', { en, zh }), 'Inbox dictionaries')
  ctx.effect(() => ctx.resources.register(inboxResource(ctx)), 'Inbox resources')
  const store = createInboxStore(), panelId = 'true-north-notifications' as MainPanelId, t = ctx.locale.bind('trueNorthNotifications')
  let stopping = false, pending: InboxRequest | null = null, running: Promise<void> | null = null
  const send: InboxActions['send'] = (request) => {
    if (stopping || pending && (request.id !== pending.id || JSON.stringify(request.command) !== JSON.stringify(pending.command)))
      return Promise.resolve()
    if (running) return running
    pending ??= structuredClone(request)
    const frozen = pending, actions = ctx.slots.rootActions(store)
    actions.begin(frozen)
    running = (async () => {
      try {
        const command = frozen.command, remote = ctx.remote.trueNorthNotifications
        const result = command.kind === 'markRead' ? await remote.markRead(command.id, frozen.id) : command.kind === 'markAllRead' ? await remote.markAllRead(frozen.id) : command.kind === 'ignore' ? await remote.ignore(command.id, frozen.id) : await remote.mute(command.source, command.muteKey, frozen.id)
        if (!result.ok) { actions.uncertain(); return }
        pending = null; actions.settled()
      } catch (_error) { actions.uncertain() }
      finally { running = null }
    })()
    return running
  }
  const device = typeof document !== 'undefined' && !!document.querySelector('meta[name="tn-device"]')
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section', id: 'true-north-remote', order: 52, locale: 'trueNorthNotifications',
    label: () => t('remote'), inject: () => ({ device }),
  }, RemoteSettings))
  ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
    name: 'settings.section.icon', id: 'true-north-remote',
  }, RemoteSectionIcon))
  if (!device) {
    ctx.slots.inject('settings.section', () => ctx.slots.register({
      name: 'settings.section', id: 'true-north-phone', order: 51, locale: 'trueNorthNotifications',
      label: () => t('phone'), inject: (): PhoneActions => ({
        request: async (action) => {
          const result = await ctx.remote.trueNorthNotifications.phoneSettings(action)
          return result.ok ? result.value : null
        },
      }),
    }, PhoneSettings))
    ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
      name: 'settings.section.icon', id: 'true-north-phone',
    }, PhoneSectionIcon))
  }
  ctx.slots.inject('main', function* () {
    yield ctx.slots.register({ name: 'main', key: panelId, locale: 'trueNorthNotifications', store, inject: (): InboxActions => ({ send, openTarget: target => openInboxTarget(ctx, target), describe: row => presentation.describe(row) }) }, InboxPage)
    yield async () => { stopping = true; await running }
  })
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: panelId, order: 15, locale: 'trueNorthNotifications', label: () => t('title') }, InboxIcon))
}
