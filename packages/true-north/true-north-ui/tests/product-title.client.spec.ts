// @vitest-environment jsdom
/** The product registration shares its locale source with the native title owner. */
import { Context } from '@deepseek-ai/cordis'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { LayoutController } from '@deepseek-ai/dsh-client-ui-layout/src/client/service.ts'
import { createLayoutStore } from '@deepseek-ai/dsh-client-ui-layout/src/client/stores.ts'
import { afterEach, expect, it, vi } from 'vitest'
import { apply, inject } from '../src/client/index.ts'

const contexts: Context[] = []
afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  vi.restoreAllMocks()
})

it('publishes localized titles and releases its source before the product dictionary', async () => {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SlotRegistry).await()
  const locale = new LocaleRuntime(ctx)
  locale.addLanguage({ id: 'ja', label: '日本語', fallback: 'en' })
  locale.setLocale('en')
  ctx.provide('locale', locale)
  const register = vi.fn(() => () => {})
  ctx.provide('resources', { register })
  ctx.provide('remote', { trueNorthAccounts: {} })
  ctx.provide('remote.trueNorthAccounts', {})
  const instance = createLayoutStore().create()
  const layout = new LayoutController(instance.actions, () => false, {
    getSnapshot: () => instance.getSnapshot().panelInfo,
    subscribe: listener => instance.subscribe(listener),
  })
  ctx.provide('layout', layout)
  ctx.provide('sidebarNavigation', { registerPanelOwner: () => () => {} })
  ctx.effect(() => () => { layout.dispose() }, 'product title test: layout')
  const subscribe = locale.subscribe.bind(locale)
  const unsubscribe = vi.fn()
  const callbacks: (() => void)[] = []
  vi.spyOn(locale, 'subscribe').mockImplementation((listener) => {
    callbacks.push(listener)
    const release = subscribe(listener)
    return () => { unsubscribe(); release() }
  })
  const product = ctx.plugin({ inject, apply })
  await product.await()
  expect(layout.productTitle.getSnapshot()).toBe('True North')
  expect(register).toHaveBeenCalledOnce()
  locale.setLocale('zh')
  expect(layout.productTitle.getSnapshot()).toBe('知止')
  locale.setLocale('ja')
  expect(layout.productTitle.getSnapshot()).toBe('True North')
  await product.dispose()
  expect(unsubscribe).toHaveBeenCalledTimes(3)
  expect(layout.productTitle.getSnapshot()).toBeUndefined()
  expect(locale.bind('trueNorth')('name')).toBe('name')
  const replacement = layout.registerProductTitle({ getSnapshot: () => 'Replacement', subscribe: () => () => {} })
  for (const callback of callbacks) callback()
  expect(layout.productTitle.getSnapshot()).toBe('Replacement')
  replacement()
})
