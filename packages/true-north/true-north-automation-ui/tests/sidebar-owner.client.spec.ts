// @vitest-environment jsdom
/** Automation waits for its shared launcher and releases failed or retired observers. */
import { Context } from '@deepseek-ai/cordis'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { LayoutController } from '@deepseek-ai/dsh-client-ui-layout/src/client/service.ts'
import { createLayoutStore } from '@deepseek-ai/dsh-client-ui-layout/src/client/stores.ts'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import { SidebarNavigationController } from '@deepseek-ai/dsh-client-ui-sidebar/src/client/navigation.ts'
import { afterEach, expect, it, vi } from 'vitest'
import { ownAutomationSidebar } from '../src/client/sidebar-owner.ts'

const contexts: Context[] = []
const panelId = 'true-north-automation' as MainPanelId
const launcherId = 'schedules' as MainPanelId
afterEach(async () => { await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose())) })

function Root({ renderSlot }: PropsRenderSlots<'main' | 'sidebar.panellist'>) {
  return [renderSlot('main', {}, { entryKey: panelId }), renderSlot('sidebar.panellist', { size: 16, active: false })]
}

async function fixture() {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SlotRegistry).await()
  ctx.slots.register({ name: 'root', children: {
    main: { kind: 'keyed', scope: 'root' }, 'sidebar.panellist': { kind: 'list', scope: 'root' },
  } }, Root)
  ctx.slots.register({ name: 'main', key: launcherId }, () => null)
  const removePanel = ctx.slots.register({ name: 'main', key: panelId }, () => null)
  const state = createLayoutStore().create()
  const layout = new LayoutController(state.actions, id => ctx.slots.entries('main').some(row => row.options.key === id), {
    getSnapshot: () => state.getSnapshot().panelInfo, subscribe: listener => state.subscribe(listener),
  })
  ctx.provide('layout', layout)
  ctx.effect(() => () => { layout.dispose() })
  const navigation = new SidebarNavigationController(ctx)
  ctx.provide('sidebarNavigation', navigation)
  const register = vi.spyOn(navigation, 'registerPanelOwner')
  const launcher = () => ctx.slots.register({ name: 'sidebar.panellist', id: launcherId }, () => null)
  return { ctx, layout, navigation, register, launcher, removePanel }
}

it('waits for a late launcher, releases missing targets and supports a later owner lifetime', async () => {
  const f = await fixture()
  const dispose = ownAutomationSidebar(f.ctx, panelId)
  await Promise.resolve()
  expect(f.register).not.toHaveBeenCalled()
  const removeLauncher = f.launcher()
  await Promise.resolve()
  expect(f.register).toHaveBeenCalledExactlyOnceWith(panelId, launcherId)
  f.layout.selectPanel(panelId)
  expect(f.navigation.selection.getSnapshot()).toBe(launcherId)
  removeLauncher()
  await Promise.resolve()
  expect(f.navigation.selection.getSnapshot()).toBe(panelId)
  f.launcher()
  await Promise.resolve()
  expect(f.register).toHaveBeenCalledTimes(2)
  f.removePanel()
  await Promise.resolve()
  expect(f.navigation.selection.getSnapshot()).toBe(panelId)
  f.ctx.slots.register({ name: 'main', key: panelId }, () => null)
  await Promise.resolve()
  expect(f.register).toHaveBeenCalledTimes(3)
  await dispose()
  expect(f.navigation.selection.getSnapshot()).toBe(panelId)
  const replacement = ownAutomationSidebar(f.ctx, panelId)
  expect(f.register).toHaveBeenCalledTimes(4)
  expect(f.navigation.selection.getSnapshot()).toBe(launcherId)
  await replacement()
})

it('rolls subscriptions back when ownership setup throws and preserves duplicate-owner rejection', async () => {
  const f = await fixture()
  f.launcher()
  const releaseExisting = f.navigation.registerPanelOwner(panelId, launcherId)
  expect(() => ownAutomationSidebar(f.ctx, panelId)).toThrow('unique and single-level')
  expect(f.register).toHaveBeenCalledTimes(2)
  releaseExisting()
  f.ctx.slots.register({ name: 'main', key: 'unrelated' as MainPanelId }, () => null)
  await Promise.resolve()
  expect(f.register).toHaveBeenCalledTimes(2)
  const dispose = ownAutomationSidebar(f.ctx, panelId)
  expect(f.register).toHaveBeenCalledTimes(3)
  await dispose()
})

it('ignores a queued slot notification after its owner is disposed during the same flush', async () => {
  const f = await fixture()
  let dispose = (): Promise<void> => Promise.resolve()
  const stop = f.ctx.slots.subscribe('sidebar.panellist', () => { void dispose() })
  dispose = ownAutomationSidebar(f.ctx, panelId)
  f.launcher()
  await Promise.resolve()
  expect(f.register).not.toHaveBeenCalled()
  stop()
  const replacement = ownAutomationSidebar(f.ctx, panelId)
  expect(f.register).toHaveBeenCalledExactlyOnceWith(panelId, launcherId)
  await replacement()
})
