// @vitest-environment jsdom
/** Native layout cancellation and provider teardown protect exact entity navigation. */
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it, vi } from 'vitest'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { LayoutController } from '@deepseek-ai/dsh-client-ui-layout/src/client/service.ts'
import { createLayoutStore } from '@deepseek-ai/dsh-client-ui-layout/src/client/stores.ts'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { TrueNorthNavigation, parseTrueNorthEntity } from '../src/client/navigation.ts'

const contexts: Context[] = []
afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})
const panelId = 'target-domain' as MainPanelId
function NavigationRoot({ renderSlot }: PropsRenderSlots<'main'>) {
  return renderSlot('main', {}, { entryKey: panelId })
}
async function fixture() {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SlotRegistry)
  ctx.slots.register({ name: 'root', children: { main: { kind: 'keyed', scope: 'root' } } }, NavigationRoot)
  const removePanel = ctx.slots.register({ name: 'main', key: panelId }, () => null)
  const instance = createLayoutStore().create()
  const layout = new LayoutController(
    instance.actions,
    id => ctx.slots.entries('main').some(entry => entry.options.key === id),
    {
      getSnapshot: () => instance.getSnapshot().panelInfo,
      subscribe: listener => instance.subscribe(listener),
    },
  )
  ctx.reflect.provide('layout', layout)
  ctx.effect(
    () => () => {
      layout.dispose()
    },
    'navigation test: native layout',
  )
  await ctx.plugin(TrueNorthNavigation)
  return { ctx, layout, removePanel, navigation: ctx.trueNorthNavigation }
}

it('decodes only canonical entity addresses and rejects path or authority ambiguity', () => {
  expect(parseTrueNorthEntity('tn://travel/purchases/item%20one')).toEqual({
    namespace: 'travel',
    collection: 'purchases',
    id: 'item one',
  })
  for (const uri of [
    'https://travel/trips/a',
    'tn://user@travel/trips/a',
    'tn://travel:80/trips/a',
    'tn://travel/trips/a/extra',
    'tn://travel/trips/a?tab=x',
    'tn://travel/trips/a#x',
    'tn://travel/trips/a%2fb',
    'tn://travel/trips/%00',
    'tn://travel/trips/%ZZ',
  ])
    expect(parseTrueNorthEntity(uri)).toBeUndefined()
})

it('resolves the selected record before committing its domain view and native panel', async () => {
  const f = await fixture(),
    commit = vi.fn()
  const prepare = vi.fn(async () => commit)
  const dispose = f.navigation.register('travel', panelId, prepare)
  expect(await f.navigation.open('tn://travel/purchases/one')).toEqual({ status: 'opened' })
  expect(prepare).toHaveBeenCalledWith(
    { namespace: 'travel', collection: 'purchases', id: 'one' },
    expect.any(AbortSignal),
  )
  expect(commit).toHaveBeenCalledOnce()
  expect(f.layout.panelInfo.getSnapshot().activePanelId).toBe(panelId)
  await dispose()
  expect(await f.navigation.open('tn://travel/purchases/one')).toEqual({ status: 'unavailable' })
})

it('keeps the current panel for missing entities and propagates active read failures', async () => {
  const f = await fixture()
  const prepare = vi.fn(async (): Promise<(() => void) | null> => null)
  f.navigation.register('travel', panelId, prepare)
  expect(await f.navigation.open('tn://travel/trips/missing')).toEqual({ status: 'notFound' })
  expect(f.layout.panelInfo.getSnapshot().activePanelId).toBeNull()
  prepare.mockRejectedValueOnce(new Error('Read failed'))
  await expect(f.navigation.open('tn://travel/trips/one')).rejects.toThrow('Read failed')
  expect(await f.navigation.open('invalid')).toEqual({ status: 'invalid' })
  expect(await f.navigation.open('tn://growth/todos/one')).toEqual({ status: 'unavailable' })
})

it('does not commit an older read after another native navigation supersedes it', async () => {
  const f = await fixture(),
    waiting = Promise.withResolvers<(() => void) | null>(),
    first = vi.fn(),
    second = vi.fn()
  const prepare = vi.fn(async (): Promise<(() => void) | null> => second).mockReturnValueOnce(waiting.promise)
  f.navigation.register('travel', panelId, prepare)
  const old = f.navigation.open('tn://travel/trips/old')
  expect(await f.navigation.open('tn://travel/trips/current')).toEqual({ status: 'opened' })
  waiting.resolve(first)
  expect(await old).toEqual({ status: 'superseded' })
  expect(first).not.toHaveBeenCalled()
  expect(second).toHaveBeenCalledOnce()
})

it('drains admitted reads and prevents a removed provider from committing its old store', async () => {
  const f = await fixture(),
    waiting = Promise.withResolvers<(() => void) | null>(),
    commit = vi.fn()
  const dispose = f.navigation.register('travel', panelId, () => waiting.promise)
  const opened = f.navigation.open('tn://travel/trips/one')
  let drained = false
  const removed = dispose().then(() => {
    drained = true
  })
  await Promise.resolve()
  expect(drained).toBe(false)
  waiting.resolve(commit)
  expect(await opened).toEqual({ status: 'superseded' })
  await removed
  expect(commit).not.toHaveBeenCalled()
  expect(f.layout.panelInfo.getSnapshot().activePanelId).toBeNull()
  expect(() => f.navigation.register('bad/name', panelId, async () => commit)).toThrow(/hostname/)
  f.removePanel()
  expect(() => f.navigation.register('travel', panelId, async () => commit)).toThrow(/registered main panel/)
})

it('retargets the exact domain tab independently of the main page and preserves it when a record is missing', async () => {
  const f = await fixture()
  const tabs = new Map<string, AbortController>()
  const open = vi.fn((namespace: string) => { if (!tabs.has(namespace)) tabs.set(namespace, new AbortController()) })
  f.navigation.registerWorkbench({ open, signal: namespace => tabs.get(namespace)?.signal })
  const prepare = vi.fn(async () => () => {})
  const read = vi.fn<NonNullable<Parameters<TrueNorthNavigation['register']>[3]>>(async target => (
    target.id === 'missing' ? null : { title: target.id, facts: [{ label: 'Current value', value: 'Exact' }] }
  ))
  f.navigation.register('travel', panelId, prepare, read)
  f.navigation.register('library', panelId, prepare, read)
  const before = f.layout.panelInfo.getSnapshot()
  expect(await f.navigation.openInWorkbench('tn://travel/trips/one')).toEqual({ status: 'opened' })
  expect(await f.navigation.openInWorkbench('tn://travel/trips/two')).toEqual({ status: 'opened' })
  expect(await f.navigation.openInWorkbench('tn://library/bookmarks/another')).toEqual({ status: 'opened' })
  expect(await f.navigation.openInWorkbench('tn://travel/trips/missing')).toEqual({ status: 'notFound' })
  expect(f.navigation.records.getSnapshot()).toMatchObject({ travel: { title: 'two' }, library: { title: 'another' } })
  expect(open.mock.calls).toEqual([['travel'], ['travel'], ['library']])
  expect(f.layout.panelInfo.getSnapshot()).toBe(before)
  expect(prepare).not.toHaveBeenCalled()
  const travel = tabs.get('travel')!
  const waiting = Promise.withResolvers<{ title: string; facts: [] }>()
  read.mockReturnValueOnce(waiting.promise)
  const outdated = f.navigation.openInWorkbench('tn://travel/trips/closing')
  travel.abort()
  tabs.delete('travel')
  waiting.resolve({ title: 'closing', facts: [] })
  expect(await outdated).toEqual({ status: 'superseded' })
  expect(f.navigation.records.getSnapshot()).not.toHaveProperty('travel')
  expect(tabs.has('travel')).toBe(false)
})

it('refreshes a committed record without revealing its tab or replacing its selection lifetime', async () => {
  const f = await fixture()
  const tab = new AbortController()
  const open = vi.fn()
  f.navigation.registerWorkbench({ open, signal: () => tab.signal })
  const read = vi.fn<NonNullable<Parameters<TrueNorthNavigation['register']>[3]>>(async target => (
    { title: target.id, facts: [] }
  ))
  f.navigation.register('travel', panelId, async () => () => {}, read)
  await f.navigation.openInWorkbench('tn://travel/trips/one')
  const one = f.navigation.records.getSnapshot().travel!
  read.mockResolvedValueOnce({ title: 'Updated trip', facts: [] })
  await expect(f.navigation.refreshWorkbench(one)).resolves.toEqual({ status: 'opened' })
  expect(f.navigation.records.getSnapshot().travel).toMatchObject({ title: 'Updated trip', signal: one.signal })
  expect(open).toHaveBeenCalledTimes(1)
  await f.navigation.openInWorkbench('tn://travel/trips/two')
  expect(one.signal.aborted).toBe(true)
  await expect(f.navigation.refreshWorkbench(one)).resolves.toEqual({ status: 'superseded' })
  expect(f.navigation.records.getSnapshot().travel?.title).toBe('two')
  const two = f.navigation.records.getSnapshot().travel!
  tab.abort()
  expect(two.signal.aborted).toBe(true)
})
