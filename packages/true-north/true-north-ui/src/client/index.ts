import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { AgentToolsSectionIcon, AgentToolsSettings, type AgentToolSettingsEntry } from './AgentToolsSettings.tsx'
import { DataBackupSectionIcon, DataBackupSettings, type DataBackupSettingsInjected } from './DataBackupSettings.tsx'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import {
  TrueNorthBrandMark, TrueNorthBrandName, TrueNorthHeroBrandMark, TrueNorthHeroBrandTitle, TrueNorthRunningIndicator,
} from './Brand.tsx'
import { en, zh, type TrueNorthLocaleKey } from './locales.ts'
import { AccountsIcon, AccountsPage, type AccountsActions } from './accounts/AccountsPage.tsx'
import { en as accountsEn, zh as accountsZh, type AccountsLocaleKey } from './accounts/locales.ts'
import { accountsResourceProvider } from './accounts/resource.ts'
import { TrueNorthNavigation } from './navigation.ts'
import { registerWorkbenchResources } from './WorkbenchResources.tsx'
import { BuiltinPluginRegistry, createPluginDirectoryStore } from './plugins.ts'
import { Favorites, createFavorites, BackToPlugins, PluginsIcon, PluginsPage, type PluginsPageActions } from './PluginsPage.tsx'
export type { BuiltinPluginEntry, BuiltinPluginRegistration, TrueNorthPlugins } from './plugins.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Product identity for the personal-affairs distribution. */
    trueNorth: TrueNorthLocaleKey
    /** Local account-directory controls and form feedback. */
    trueNorthAccounts: AccountsLocaleKey
  }
}

/** Browser services required by the product identity. */
export const inject = ['slots', 'locale', 'layout', 'sidebarNavigation', 'resources', 'remote', 'remote.trueNorthAccounts']

/** Register the True North identity through the sidebar's extension slots.
 * @param ctx - Browser plugin context.
 */
export function apply(ctx: Context): void {
  ctx.plugin(TrueNorthNavigation)
  ctx.effect(() => ctx.locale.register('trueNorth', { en, zh }), 'true-north: dictionaries')
  ctx.inject(['trueNorthNavigation', 'sidebarRight', 'sidebarRightTabs', 'chatLocalLinks'], registerWorkbenchResources)
  const productTitle = ctx.locale.bind('trueNorth')
  const device = typeof document !== 'undefined' && !!document.querySelector('meta[name="tn-device"]')
  const toolSettings = createSnapshotStore<readonly AgentToolSettingsEntry[]>([])
  if (!device) {
    ctx.slots.inject('settings.section', () => ctx.slots.register({
      name: 'settings.section', id: 'true-north-agent-tools', order: 45,
      label: () => productTitle('settings.agentTools'),
      children: { 'plugins.item': { kind: 'list', scope: 'root' } },
      inject: () => ({ hooks: { items: toolSettings } }),
    }, AgentToolsSettings))
    ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
      name: 'settings.section.icon', id: 'true-north-agent-tools',
    }, AgentToolsSectionIcon))
  }
  ctx.inject(['remote.trueNorthBusiness'], (scope) => {
    if (device) return
    scope.slots.inject('settings.section', () => scope.slots.register({
      name: 'settings.section', id: 'true-north-data-backup', order: 50,
      locale: 'trueNorth',
      label: () => productTitle('settings.dataBackup'),
      inject: (): DataBackupSettingsInjected => ({
        loadOverview: () => scope.remote.trueNorthBusiness.maintenanceOverview(),
        createBackup: () => scope.remote.trueNorthBusiness.createLocalBackup(),
        pruneStorage: () => scope.remote.trueNorthBusiness.pruneStorage(),
      }),
    }, DataBackupSettings))
    scope.slots.inject('settings.section.icon', () => scope.slots.register({
      name: 'settings.section.icon', id: 'true-north-data-backup',
    }, DataBackupSectionIcon))
  })
  ctx.effect(() => {
    let active = true
    const refresh = (): void => {
      if (!active) return
      toolSettings.set(ctx.slots.entries('plugins.item').flatMap((entry) => {
        const id = entry.options.id
        return id === 'shell' || id === 'subagent' || id === 'web-search'
          ? [{ id, label: resolveSlotLabel(entry.options.label) ?? '' }] : []
      }))
    }
    const stops = [ctx.slots.subscribe('plugins.item', refresh), ctx.locale.subscribe(refresh)]
    refresh()
    return () => { active = false; for (const stop of stops) stop() }
  }, 'true-north: tool settings contributions')
  ctx.effect(() => ctx.layout.registerProductTitle({
    getSnapshot: () => productTitle('name'),
    subscribe: listener => ctx.locale.subscribe(listener),
  }), 'true-north: product title')
  ctx.slots.inject('sidebar.brand.mark', () =>
    ctx.slots.register({ name: 'sidebar.brand.mark' }, TrueNorthBrandMark))
  ctx.slots.inject('sidebar.brand.name', () =>
    ctx.slots.register({ name: 'sidebar.brand.name', locale: 'trueNorth' }, TrueNorthBrandName))
  ctx.slots.inject('conversation.hero.brand.mark', () =>
    ctx.slots.register({ name: 'conversation.hero.brand.mark' }, TrueNorthHeroBrandMark))
  ctx.slots.inject('conversation.hero.brand.title', () =>
    ctx.slots.register({ name: 'conversation.hero.brand.title', locale: 'trueNorth' }, TrueNorthHeroBrandTitle))
  ctx.slots.inject('conversation.chat.running.indicator', () =>
    ctx.slots.register({ name: 'conversation.chat.running.indicator', locale: 'trueNorth' }, TrueNorthRunningIndicator))

  const favorites = createFavorites()
  ctx.effect(() => {
    document.documentElement.dataset.personalNavigation = ''
    return () => { delete document.documentElement.dataset.personalNavigation }
  }, 'personal navigation')
  const directoryStore = createPluginDirectoryStore()
  const directory = new BuiltinPluginRegistry(ctx, (id) => { ctx.slots.rootActions(directoryStore).focusEntry(id) })
  ctx.effect(() => ctx.slots.registerFactory({ name: 'trueNorth.plugins.back', scope: 'root', locale: 'trueNorth' }, BackToPlugins),
    'true-north: return to plugin directory')
  ctx.slots.inject('main', function* () {
    yield ctx.slots.inject('sidebar.directory', () => ctx.slots.register({
      name: 'sidebar.directory', locale: 'trueNorth',
      children: { 'trueNorth.favorites.icon': { kind: 'keyed', scope: 'root' } },
      inject: () => ({ favorites, open: (id: MainPanelId) =>{  directory.open(id) },
        all: () =>{  ctx.layout.selectPanel('plugins' as MainPanelId) }, hooks: { entries: directory.entries } }),
    }, Favorites))
    yield ctx.slots.register({
      name: 'main', key: 'plugins' as MainPanelId, locale: 'trueNorth', store: directoryStore,
      children: { 'trueNorth.plugins.icon': { kind: 'keyed', scope: 'root' } },
      inject: (): PluginsPageActions => ({ favorites, open: (id) => { directory.open(id) }, hooks: { entries: directory.entries } }),
    }, PluginsPage)
    yield ctx.slots.inject('sidebar.panellist', function* () {
      yield ctx.slots.register({ name: 'sidebar.panellist', id: 'plugins', order: 10,
        locale: 'trueNorth', label: () => productTitle('plugins.title') }, PluginsIcon)
      yield ctx.reflect.provide('trueNorthPlugins', directory)
    })
  })

  ctx.effect(() => ctx.locale.register('trueNorthAccounts', { en: accountsEn, zh: accountsZh }), 'true-north: account dictionaries')
  ctx.effect(() => ctx.resources.register(accountsResourceProvider(ctx)), 'true-north: account resources')
  const accountsLabel = ctx.locale.bind('trueNorthAccounts')
  const panelId = 'true-north-accounts' as MainPanelId
  ctx.inject(['trueNorthPlugins', 'trueNorthNavigation'], (scope) => {
    scope.slots.inject('main', function* () {
      yield scope.slots.register({
        name: 'main', key: panelId, locale: 'trueNorthAccounts',
        inject: (): AccountsActions => ({
          backToPlugins: () => { scope.trueNorthPlugins.openDirectory(panelId) },
          openBrowser: url => scope.trueNorthNavigation.openBrowser(url),
          create: input => scope.remote.trueNorthAccounts.create(input),
          update: (id, input) => scope.remote.trueNorthAccounts.update(id, input),
          detail: id => scope.remote.trueNorthAccounts.detail(id),
          remove: id => scope.remote.trueNorthAccounts.delete(id),
        }),
      }, AccountsPage)
      yield scope.trueNorthPlugins.register({ panelId, order: 60,
        title: () => accountsLabel('title'), description: () => accountsLabel('description') }, AccountsIcon)
    })
  })
}
