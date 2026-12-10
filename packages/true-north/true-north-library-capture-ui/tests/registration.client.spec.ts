// @vitest-environment jsdom
/** Browser declaration and Library capture admission use the real native Slot registry. */
import { Context } from '@deepseek-ai/cordis'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import { apply as browserApply, inject as browserInject } from '@deepseek-ai/dsh-client-ui-sidebar-browser/client'
import { SidebarRightTabRegistry } from '@deepseek-ai/dsh-client-ui-sidebar-right/src/client/tab-registry.ts'
import { tabInfoFactory } from '@deepseek-ai/dsh-client-ui-sidebar-right/src/client/tab-info.ts'
import { expect, it, onTestFinished, vi } from 'vitest'
import { apply, inject } from '../src/client/index.ts'
import { CaptureAction } from '../src/client/CaptureAction.tsx'
import { BookmarkAction } from '../src/client/BookmarkAction.tsx'

function RegistrationRoot(_props: PropsRenderSlots<'main' | 'sidebar.right.pane.tab' | 'sidebar.right.pane.tab.title'>): null {
  return null
}

it('registers both Library toolbar actions and releases them with the Browser declaration', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SlotRegistry).await()
  const slots = ctx.get('slots')
  if (!slots) throw new Error('Slot registry is unavailable')
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  ctx.provide('sidebarRightTabs', new SidebarRightTabRegistry(ctx))
  ctx.provide('sidebarRight', { openTabs: createSnapshotStore([]) })
  ctx.provide('layout', { selectPanel: vi.fn() })
  ctx.provide('remote', { trueNorthLibrary: {} })
  ctx.provide('remote.trueNorthLibrary', {})
  ctx.provide('trueNorthNavigation', { open: vi.fn() })
  const releaseRoot = slots.register({ name: 'root', children: {
    main: { kind: 'keyed', scope: 'root' },
    'sidebar.right.pane.tab': { kind: 'keyed', scope: 'session', inject: { hooks: { tabInfo: tabInfoFactory } } },
    'sidebar.right.pane.tab.title': { kind: 'keyed', scope: 'session', inject: { hooks: { tabInfo: tabInfoFactory } } },
  } }, RegistrationRoot)
  onTestFinished(releaseRoot)
  const browser = ctx.plugin({ inject: browserInject, apply: browserApply })
  await browser.await()
  expect(slots.spec('sidebar.browser.toolbar.action')).toEqual({ kind: 'list', scope: 'root' })
  const capture = ctx.plugin({ inject, apply })
  await capture.await()
  const action = slots.entries('sidebar.browser.toolbar.action')[0]
  expect(action?.component).toBe(CaptureAction)
  expect(action?.options.id).toBe('library-capture')
  expect(action?.store).toBe(slots.entries('main')[0]?.store)
  expect(slots.entries('sidebar.browser.toolbar.action')[1]?.component).toBe(BookmarkAction)
  const releaseOther = slots.register({ name: 'sidebar.browser.toolbar.action', id: 'another-reader' }, () => null)
  expect(slots.entries('sidebar.browser.toolbar.action').map(entry => entry.options.id))
    .toEqual(['library-capture', 'library-bookmark', 'another-reader'])
  releaseOther()
  await browser.dispose()
  expect(slots.spec('sidebar.browser.toolbar.action')).toBeUndefined()
  expect(slots.entries('sidebar.browser.toolbar.action')).toEqual([])
  expect(slots.entries('main')).toHaveLength(1)
  await capture.dispose()
  expect(slots.entries('main')).toEqual([])
})
