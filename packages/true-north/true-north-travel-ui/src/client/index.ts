/** Native travel navigation, retained drafts, resources and human-confirmation contributions. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-true-north-business-ui/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type {} from '@deepseek-ai/dsh-true-north-ui/client'
import type { TrueNorthEntityTarget } from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { TravelPage, TravelIcon } from './Page.tsx'
import { createTravelStore, findTravelLocation } from './store.ts'
import { travelResourceProvider, travelWorkflowResourceProvider } from './resource.ts'
import { TripSuggestionEditor } from './SuggestionEditor.tsx'
import { TravelToolRow } from './ToolRow.tsx'
import { en, zh, type TravelLocaleKey } from './locales.ts'
import type { TravelActions } from './types.ts'
import { TravelController, type TravelPorts } from './controller.ts'
import { travelWorkbenchRecord } from './workbench.ts'
import { TravelWorkbenchEditor, travelWorkbenchEditor, type TravelWorkbenchActions } from './WorkbenchActions.tsx'
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Localized personal itinerary planning and reviewed travel decisions. */
    trueNorthTravel: TravelLocaleKey
  }
}
export const inject = [
  'slots',
  'locale',
  'resources',
  'remote',
  'remote.trueNorthTravel',
  'remote.trueNorthWorkflow',
  'trueNorthPlugins', 'trueNorthNavigation',
  'uiWorkspace',
]
/**
 * Register lifecycle-owned native travel controls and contributions.
 * @param ctx - Owner of reversible dictionaries, resources and native slots.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('trueNorthTravel', { en, zh }), 'travel: dictionaries')
  ctx.effect(() => ctx.resources.register(travelResourceProvider(ctx)), 'travel: itinerary resource')
  ctx.effect(() => ctx.resources.register(travelWorkflowResourceProvider(ctx)), 'travel: workflow choices')
  const t = ctx.locale.bind('trueNorthTravel'), panelId = 'true-north-travel' as MainPanelId
  const language = {
    getSnapshot: () => ctx.locale.getSnapshot().active,
    subscribe: (listener: () => void) => ctx.locale.subscribe(listener),
  }
  const read = async (target: TrueNorthEntityTarget, signal: AbortSignal) => {
    const current = await ctx.remote.trueNorthTravel.snapshot()
    signal.throwIfAborted()
    if (!current.ok)
      throw current.error
    const location = findTravelLocation(current.value, `tn://travel/${target.collection}/${encodeURIComponent(target.id)}`)
    return location ? { location, snapshot: current.value } : null
  }
  const ports: TravelPorts = {
    execute: (command, id) => ctx.remote.trueNorthTravel.execute(command, id),
    associate: (id, input) => ctx.remote.trueNorthWorkflow.associateReviewed(id, input),
    receipt: (id, input) => ctx.remote.trueNorthWorkflow.associationReceipt(id, input),
  }
  ctx.slots.inject('main', function* () {
    const controller = new TravelController(ctx, { kind: 'main', id: panelId }, createTravelStore(), ports)
    const store = controller.store
    yield ctx.slots.register({ name: 'main', key: panelId, locale: 'trueNorthTravel', store,
      inject: (): TravelActions => ({
        backToPlugins: () => { ctx.trueNorthPlugins.openDirectory(panelId) },
        submit: () => controller.submit(),
        paste: (text) => { ctx.uiWorkspace.startSession(undefined, { prompt: `${t('pasteHelp')}\n\n${text}`, whenDraftExists: 'append' }) },
        navigate: uri => ctx.trueNorthNavigation.open(uri),
        hooks: {
          language,
        },
      }),
    }, TravelPage)
    yield ctx.trueNorthPlugins.register({ panelId, order: 50,
      title: () => t('title'), description: () => t('description') }, TravelIcon)
    const disposeNavigation = ctx.trueNorthNavigation.register('travel', panelId, async (target, signal) => {
      const record = await read(target, signal)
      return record ? () => { ctx.slots.rootActions(store).locate(record.location) } : null
    }, async (target, signal) => {
      const record = await read(target, signal)
      const trip = record?.snapshot.trips.find(row => row.id === record.location.tripId)
      return trip ? travelWorkbenchRecord(trip, target, t) : null
    })
    yield async () => {
      const draining = controller.dispose()
      try { await disposeNavigation() }
      finally { await draining }
    }
  })
  ctx.slots.inject('trueNorth.workbench.recordActions', function* () {
    const controller = new TravelController(ctx, { kind: 'workbench' }, createTravelStore(), ports)
    yield ctx.slots.register({
      name: 'trueNorth.workbench.recordActions', key: 'travel', locale: 'trueNorthTravel', store: controller.store,
      inject: (): TravelWorkbenchActions => ({
        readEditor: async (target, signal) => {
          const record = await read(target, signal)
          const trip = record?.snapshot.trips.find(row => row.id === record.location.tripId)
          return trip ? travelWorkbenchEditor(trip, target) : null
        },
        submit: () => controller.submit(),
      }),
    }, TravelWorkbenchEditor)
    yield () => controller.dispose()
  })
  ctx.slots.inject('business.suggestion.editor', () => ctx.slots.register({
    name: 'business.suggestion.editor',
    key: 'travel.create-trip',
    locale: 'trueNorthTravel',
  }, TripSuggestionEditor))
  ctx.slots.inject('tool.call.toolview', function* () {
    for (const key of [
      'read_travel',
      'suggest_trip',
    ])
      yield ctx.slots.register({
        name: 'tool.call.toolview',
        key,
        locale: 'trueNorthTravel',
      }, TravelToolRow)
  })
}
