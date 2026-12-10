// @vitest-environment jsdom
/** Sidebar ownership changes highlighting while native main selection remains authoritative. */
import { Context } from '@deepseek-ai/cordis'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { LayoutController } from '@deepseek-ai/dsh-client-ui-layout/src/client/service.ts'
import { createLayoutStore } from '@deepseek-ai/dsh-client-ui-layout/src/client/stores.ts'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import { afterEach, expect, it, vi } from 'vitest'
import { SidebarNavigationController } from '../src/client/navigation.ts'

const contexts: Context[] = []
const child = 'domain' as MainPanelId, launcher = 'plugins' as MainPanelId, other = 'inbox' as MainPanelId
afterEach(async () => { await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose())) })

function Root({ renderSlot }: PropsRenderSlots<'main' | 'sidebar.panellist'>) {
  return [renderSlot('main', {}, { entryKey: child }), renderSlot('sidebar.panellist', { size: 16, active: false })]
}

async function fixture() {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SlotRegistry).await()
  ctx.slots.register({ name: 'root', children: {
    main: { kind: 'keyed', scope: 'root' }, 'sidebar.panellist': { kind: 'list', scope: 'root' },
  } }, Root)
  for (const id of [child, launcher, other]) ctx.slots.register({ name: 'main', key: id }, () => null)
  const removeLauncher = ctx.slots.register({ name: 'sidebar.panellist', id: launcher }, () => null)
  const state = createLayoutStore().create()
  const layout = new LayoutController(state.actions, id => ctx.slots.entries('main').some(e => e.options.key === id), {
    getSnapshot: () => state.getSnapshot().panelInfo, subscribe: listener => state.subscribe(listener),
  })
  ctx.reflect.provide('layout', layout)
  ctx.effect(() => () => { layout.dispose() }, 'sidebar ownership test: layout')
  const navigation = new SidebarNavigationController(ctx)
  return { ctx, layout, navigation, removeLauncher }
}

it('highlights the containing launcher without redirecting domain or conversation navigation', async () => {
  const f = await fixture()
  f.navigation.registerPanelOwner(child, launcher)
  f.layout.selectPanel(child)
  expect(f.navigation.selection.getSnapshot()).toBe(launcher)
  expect(f.layout.panelInfo.getSnapshot().activePanelId).toBe(child)
  f.layout.selectPanel(other)
  expect(f.navigation.selection.getSnapshot()).toBe(other)
  f.layout.selectPanel(null)
  expect(f.navigation.selection.getSnapshot()).toBeNull()
})

it('removes a contribution on fiber disposal and permits a later replacement', async () => {
  const f = await fixture(), listener = vi.fn()
  f.navigation.selection.subscribe(listener)
  f.layout.selectPanel(child)
  const owner = f.ctx.plugin((ctx) => { ctx.effect(() => f.navigation.registerPanelOwner(child, launcher)) })
  await owner.await()
  expect(f.navigation.selection.getSnapshot()).toBe(launcher)
  await owner.dispose()
  expect(f.navigation.selection.getSnapshot()).toBe(child)
  const release = f.navigation.registerPanelOwner(child, launcher)
  release(); release()
  expect(f.navigation.selection.getSnapshot()).toBe(child)
  expect(listener).toHaveBeenCalled()
})

it('rejects missing targets, duplicate owners, self ownership and nested launchers', async () => {
  const f = await fixture()
  expect(() => f.navigation.registerPanelOwner('missing' as MainPanelId, launcher)).toThrow('registered')
  expect(() => f.navigation.registerPanelOwner(child, other)).toThrow('registered')
  expect(() => f.navigation.registerPanelOwner(launcher, launcher)).toThrow('unique')
  f.navigation.registerPanelOwner(child, launcher)
  expect(() => f.navigation.registerPanelOwner(child, launcher)).toThrow('unique')
  f.ctx.slots.register({ name: 'sidebar.panellist', id: child }, () => null)
  expect(() => f.navigation.registerPanelOwner(other, child)).toThrow('single-level')
  f.ctx.slots.register({ name: 'sidebar.panellist', id: other }, () => null)
  expect(() => f.navigation.registerPanelOwner(launcher, other)).toThrow('single-level')
})

it('drops the highlight when its launcher disappears and isolates separate sidebar instances', async () => {
  const a = await fixture(), b = await fixture()
  a.navigation.registerPanelOwner(child, launcher)
  a.layout.selectPanel(child); b.layout.selectPanel(child)
  expect(a.navigation.selection.getSnapshot()).toBe(launcher)
  expect(b.navigation.selection.getSnapshot()).toBe(child)
  a.removeLauncher()
  await expect.poll(() => a.navigation.selection.getSnapshot()).toBe(child)
  await a.ctx.fiber.dispose()
  expect(a.navigation.selection.getSnapshot()).toBeNull()
  expect(() => a.navigation.registerPanelOwner(child, launcher)).toThrow('disposed')
})
