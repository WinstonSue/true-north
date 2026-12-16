// @vitest-environment jsdom
/** The real product registration opens existing main panels and restores directory focus. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SidebarNavigationController } from '@deepseek-ai/dsh-client-ui-sidebar/src/client/navigation.ts'
import type { ILayout, MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { InjectFace, PropsRenderFactories, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { apply, inject } from '../src/client/index.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { 'plugin-directory-test': 'title' | 'description' }
}

const runtimes: SlotTestRuntime[] = []
const panelId = 'example-business' as MainPanelId
afterEach(async () => { cleanup(); await Promise.all(runtimes.splice(0).map(runtime => runtime.dispose())) })

function Frame({ usePanelInfo, renderSlot }: PropsRuntime<'root'> & PropsRenderSlots<'main' | 'sidebar.panellist' | 'settings.section'>) {
  const panel = usePanelInfo(info => info.activePanelId)
  return <>
    <aside>{renderSlot('sidebar.panellist', { size: 16, active: false })}</aside>
    <main>{panel === 'settings-test'
      ? renderSlot('settings.section', { close: () => {} }, { only: 'true-north-agent-tools' })
      : renderSlot('main', {}, { entryKey: panel ?? 'conversation' })}</main>
  </>
}

function BusinessPage({ renderFactorySlot, back }: PropsRenderFactories & InjectFace<{ back: () => void }>) {
  return <section aria-label="Example business">{renderFactorySlot('trueNorth.plugins.back', { onBack: back })}</section>
}

async function fixture() {
  const runtime = await SlotTestRuntime.create()
  runtimes.push(runtime)
  const locale = new LocaleRuntime(runtime.ctx)
  locale.setLocale('en')
  const layout = {
    panelInfo: runtime.panelInfo,
    productTitle: createSnapshotStore<string | undefined>(undefined),
    registerProductTitle: vi.fn(() => () => {}),
    beginNavigation: () => new AbortController().signal,
    toggleSidebar: vi.fn(),
    selectPanel: vi.fn((id: MainPanelId | null) => { runtime.panelInfo.set({ activePanelId: id }) }),
    openRightbar: vi.fn(), closeRightbar: vi.fn(),
  } satisfies ILayout
  runtime.remote.provideNamespaces({ trueNorthAccounts: {} })
  await runtime.mount({
    inject: ['slots'],
    apply(ctx) {
      ctx.provide('locale', locale)
      ctx.provide('layout', layout)
      ctx.provide('resources', { register: () => () => {} })
      ctx.slots.installLocale(locale)
      const navigation = new SidebarNavigationController(ctx)
      ctx.provide('sidebarNavigation', navigation)
    },
  })
  await runtime.root.declare({ main: { kind: 'keyed', scope: 'root' },
    'sidebar.directory': { kind: 'single', scope: 'root' },
    'sidebar.panellist': { kind: 'list', scope: 'root' }, 'settings.section': { kind: 'list', scope: 'root' } }, Frame)
  const product = await runtime.mount({ inject, apply })
  const owner = await runtime.mount({
    inject: ['slots', 'locale', 'trueNorthPlugins'],
    apply(ctx) {
      ctx.effect(() => ctx.locale.register('plugin-directory-test', {
        en: { title: 'Example', description: 'Example business tools' },
        zh: { title: '示例', description: '示例业务功能' },
      }), 'directory test: domain locale')
      const t = ctx.locale.bind('plugin-directory-test')
      ctx.slots.inject('main', function* () {
        yield ctx.slots.register({ name: 'main', key: panelId,
          inject: () => ({ back: () => { ctx.trueNorthPlugins.openDirectory(panelId) } }) }, BusinessPage)
        yield ctx.trueNorthPlugins.register({ panelId, order: 10,
          title: () => t('title'), description: () => t('description') }, ({ size }) => <svg width={size} />)
      })
    },
  })
  act(() => { layout.selectPanel('plugins' as MainPanelId) })
  runtime.renderRoot()
  return { runtime, locale, layout, product, owner }
}

it('shows localized built-in cards, opens their original main keys and restores keyboard focus on return', async () => {
  const f = await fixture()
  expect(screen.getAllByRole('button').map(button => button.getAttribute('aria-label'))).toEqual(['Example', 'Add to favorites · Example', 'Accounts', 'Add to favorites · Accounts'])
  expect(screen.getAllByRole('listitem')).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: 'Example' }))
  expect(f.layout.panelInfo.getSnapshot().activePanelId).toBe(panelId)
  expect(screen.getByRole('region', { name: 'Example business' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Back to modules' }))
  await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Example' })) })
  act(() => { f.locale.setLocale('zh') })
  expect(screen.getByRole('heading', { name: '功能' })).toBeTruthy()
  expect(screen.getByRole('button', { name: '示例' })).toBeTruthy()
  expect(screen.getByRole('button', { name: '添加到常用 · 示例' })).toBeTruthy()
})

it('removes directory cards and icons with their contributing plugin', async () => {
  const f = await fixture()
  expect(f.runtime.slots.entries('trueNorth.plugins.icon')).toHaveLength(2)
  await act(async () => { await f.owner.dispose() })
  expect(screen.queryByRole('button', { name: 'Example' })).toBeNull()
  expect(f.runtime.slots.entries('trueNorth.plugins.icon')).toHaveLength(1)
  expect(f.runtime.slots.entriesOfSlot('sidebar.panellist').map(entry => entry.options.id)).toEqual(['plugins'])
  await act(async () => { await f.product.dispose() })
  expect(f.runtime.slots.entries('trueNorth.plugins.icon')).toHaveLength(0)
  expect(f.runtime.slots.entriesOfSlot('sidebar.panellist')).toHaveLength(0)
})

it('hosts Shell, Subagent and Web Search settings and releases the original forms with their owners', async () => {
  const f = await fixture()
  const forms = await f.runtime.mount({ inject: ['slots'], apply(ctx) {
    for (const id of ['shell', 'subagent', 'web-search', 'other']) ctx.slots.inject('plugins.item', () => ctx.slots.register({
      name: 'plugins.item', id, label: () => id,
    }, ({ view }: PropsRuntime<'plugins.item'>) => <p>{`${id} ${view}`}</p>))
  } })
  act(() => { f.layout.selectPanel('settings-test' as MainPanelId) })
  expect(screen.getByRole('heading', { name: 'shell' })).toBeTruthy()
  expect(screen.getByText('subagent page')).toBeTruthy()
  expect(screen.getByText('web-search page')).toBeTruthy()
  expect(screen.queryByText('other page')).toBeNull()
  await act(async () => { await forms.dispose() })
  expect(screen.queryByText('shell page')).toBeNull()
  await act(async () => { await f.product.dispose() })
  expect(f.runtime.slots.entries('settings.section')).toHaveLength(0)
})
