/** Workbench layout, tab ownership and occurrence lifetimes. */
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it, vi } from 'vitest'
import { dockPaneIds } from '@deepseek-ai/dsh-client-ui-dockkit'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { createSidebarRightController } from '../src/client/service.ts'
import { createSidebarRightStore } from '../src/client/stores.ts'
import { SidebarRightTabRegistry } from '../src/client/tab-registry.ts'
import { WORKBENCH } from '../src/client/surface.ts'

const FIRST = 'first' as SessionId
const SECOND = 'second' as SessionId
const contexts: Context[] = []
afterEach(async () => { await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose())) })

function workbench() {
  const ctx = new Context()
  contexts.push(ctx)
  const tabs = new SidebarRightTabRegistry(ctx)
  const retainOwner = vi.fn()
  const { controller, adopt, show } = createSidebarRightController(tabs, vi.fn(), {
    autoFullscreen: () => false,
    openWithFocus: (_id, open) => { open() },
    closeWithFocus: (_id, _pane, close) => { close() },
    retainOwner,
  }, true)
  for (const [kind, workbench, workbenchSingleton] of [
    ['guide', true, false], ['browser', true, false], ['growth', true, true], ['files', false, false],
  ] as const) tabs.register({ id: kind, kind, workbench, workbenchSingleton, title: () => kind })
  tabs.register({ id: 'proposal', kind: 'proposal', patterns: ['dsh-resource://proposal/**'], title: () => 'Proposal' })
  const instance = createSidebarRightStore(() => ({ kind: 'guide', title: 'Start' })).create()
  adopt(WORKBENCH, instance)
  instance.actions.open(WORKBENCH)
  return { controller, show, retainOwner, layout: () => instance.getSnapshot().bySession[WORKBENCH]!.layout }
}

it('opens before a Session exists and preserves the active page through collapse and Session changes', () => {
  const { controller, show, layout } = workbench()
  controller.toggleExpanded()
  expect(controller.active()?.kind).toBe('guide')
  controller.openWorkbenchTab('browser')
  const browser = controller.active()!
  const signal = controller.workbenchTabSignal('browser')
  show(FIRST)
  show(SECOND)
  show(undefined)
  controller.toggleExpanded()
  expect(layout().expanded).toBe(false)
  controller.toggleExpanded()
  expect(controller.active()).toEqual(browser)
  expect(signal?.aborted).toBe(false)
  controller.close(browser.id)
  expect(signal?.aborted).toBe(true)
  expect(layout().expanded).toBe(true)
})

it('keeps a separate tab and operation lifetime for the same Session-owned kind', () => {
  const { controller, retainOwner, show } = workbench()
  controller.openTabIn(FIRST, 'files')
  controller.openTabIn(SECOND, 'files')
  const first = controller.tabsIn(FIRST)[0]!
  const second = controller.tabsIn(SECOND)[0]!
  expect(first.contentId).toBe(second.contentId)
  expect(first.id).not.toBe(second.id)
  expect(retainOwner.mock.calls.map(([sessionId]) => sessionId)).toEqual([FIRST, SECOND])
  show(SECOND)
  const held = controller.tabDomain.occurrence(FIRST, first)
  held.tabActions.openResource('dsh-resource://proposal/one')
  expect(controller.tabsIn(FIRST).map(tab => tab.kind)).toEqual(['files', 'proposal'])
  expect(controller.tabsIn(SECOND).map(tab => tab.kind)).toEqual(['files'])
  controller.closeIn(SECOND, first.id)
  expect(held.signal.aborted).toBe(false)
  controller.closeIn(FIRST, first.id)
  expect(held.signal.aborted).toBe(true)
  expect(controller.tabsIn(SECOND)).toEqual([second])
})

it('focuses the same resource occurrence from another dock pane', () => {
  const { controller, layout } = workbench()
  controller.openWorkbenchTab('growth')
  const growth = controller.active()!
  const signal = controller.workbenchTabSignal('growth')
  const pane = controller.split()
  expect(dockPaneIds(layout())).toHaveLength(2)
  controller.openWorkbenchTab('growth', { paneId: pane!, revealIfOpened: false })
  expect(controller.active()).toEqual(growth)
  expect(Object.values(layout().tabs).filter(tab => tab.kind === 'growth')).toEqual([growth])
  expect(controller.workbenchTabSignal('growth')).toBe(signal)
  expect(controller.tabDomain.occurrence(WORKBENCH, growth).navigation.getSnapshot().revision).toBe(2)
})
