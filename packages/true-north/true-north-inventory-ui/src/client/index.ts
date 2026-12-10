/** Register native inventory navigation, resource and page contributions. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-true-north-business-ui/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type {} from '@deepseek-ai/dsh-true-north-ui/client'
import type { TrueNorthEntityTarget } from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import { createInventoryStore, inventoryLocation } from './store.ts'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { InventoryIcon, InventoryPage, type InventoryActions } from './InventoryPage.tsx'
import { en, zh, type InventoryLocaleKey } from './locales.ts'
import { inventoryResourceProvider } from './resource.ts'
import { ItemSuggestionEditor, MovementSuggestionEditor } from './SuggestionEditor.tsx'
import { InventoryToolRow } from './InventoryToolRow.tsx'
import { InventoryWorkbenchRecord } from './WorkbenchRecord.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Physical household inventory controls and business decisions. */
    trueNorthInventory: InventoryLocaleKey
  }
}

/** Native browser dependencies for the inventory page. */
export const inject = ['slots', 'locale', 'resources', 'remote', 'remote.trueNorthInventory', 'trueNorthPlugins', 'trueNorthNavigation']

/**
 * Register the inventory page through the native sidebar and main-panel slots.
 * @param ctx - Client plugin owner.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('trueNorthInventory', { en, zh }), 'inventory: dictionaries')
  ctx.effect(() => ctx.resources.register(inventoryResourceProvider(ctx)), 'inventory: resource')
  const t = ctx.locale.bind('trueNorthInventory')
  const panelId = 'true-north-inventory' as MainPanelId
  const store = createInventoryStore()
  ctx.slots.inject('main', function* () {
    yield ctx.slots.register(
      {
        name: 'main',
        key: panelId,
        locale: 'trueNorthInventory',
        store,
        inject: (): InventoryActions => ({
          backToPlugins: () => { ctx.trueNorthPlugins.openDirectory(panelId) },
          execute: (command, id) => ctx.remote.trueNorthInventory.execute(command, id),
        }),
      },
      InventoryPage,
    )
    yield ctx.trueNorthPlugins.register({ panelId, order: 30,
      title: () => t('title'), description: () => t('description') }, InventoryIcon)
    const read = async (target: TrueNorthEntityTarget, signal: AbortSignal) => {
      const result = await ctx.remote.trueNorthInventory.snapshot()
      signal.throwIfAborted()
      if (!result.ok) throw result.error
      const location = inventoryLocation(result.value, target)
      return location ? { location, snapshot: result.value } : null
    }
    yield ctx.trueNorthNavigation.register('inventory', panelId, async (target, signal) => {
      const record = await read(target, signal)
      return record ? () => { ctx.slots.rootActions(store).locate(record.location) } : null
    }, async (target, signal) => {
      const record = await read(target, signal)
      if (!record) return null
      const { location, snapshot } = record
      const row = snapshot[location.collection].find(row => row.id === location.id)
      if (!row) return null
      const facts: { label: string; value: string | number }[] = []
      if (row.note) facts.push({ label: t('note'), value: row.note })
      if ('totalQuantity' in row) {
        facts.push({ label: t('total'), value: `${row.totalQuantity} ${row.unit}` })
        if (row.category) facts.push({ label: t('category'), value: row.category })
        if (row.minStock !== null) facts.push({ label: t('minStock'), value: row.minStock })
        if (row.targetStock !== null) facts.push({ label: t('targetStock'), value: row.targetStock })
        return { title: row.name, facts }
      }
      if ('parentId' in row) {
        const parent = snapshot.locations.find(location => location.id === row.parentId)
        facts.push({ label: t('parent'), value: parent?.name ?? t('noParent') })
        return { title: row.name, facts }
      }
      facts.push({ label: t('movementType'), value: t(row.type) }, { label: t('location'), value: row.locationName },
        { label: t('quantity'), value: row.quantity }, { label: t('before'), value: row.beforeQty },
        { label: t('after'), value: row.afterQty }, { label: t('occurredAt'), value: new Date(row.occurredAt).toLocaleString() })
      return { title: row.itemName, facts }
    })
  })
  ctx.slots.inject('business.suggestion.editor', function* () {
    yield ctx.slots.register(
      { name: 'business.suggestion.editor', key: 'inventory.create-item', locale: 'trueNorthInventory' },
      ItemSuggestionEditor,
    )
    yield ctx.slots.register(
      { name: 'business.suggestion.editor', key: 'inventory.record-movement', locale: 'trueNorthInventory' },
      MovementSuggestionEditor,
    )
  })
  ctx.slots.inject('trueNorth.workbench.recordActions', () => ctx.slots.register({
    name: 'trueNorth.workbench.recordActions', key: 'inventory', locale: 'trueNorthInventory',
    store: createInventoryStore(),
    inject: (): Pick<InventoryActions, 'execute'> => ({
      execute: (command, id) => ctx.remote.trueNorthInventory.execute(command, id),
    }),
  }, InventoryWorkbenchRecord))
  ctx.slots.inject('tool.call.toolview', function* () {
    for (const key of ['read_inventory', 'suggest_item', 'suggest_movement'])
      yield ctx.slots.register({ name: 'tool.call.toolview', key, locale: 'trueNorthInventory' }, InventoryToolRow)
  })
}
