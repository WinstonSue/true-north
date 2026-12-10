/** Domain-owned resource queries preserve identity, bounds and provider lifetime. */
import { expect, it, onTestFinished, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { WorkflowRegistry } from '../src/registry.ts'
import type * as W from '../src/types.ts'

const id = (value: string): W.WorkflowOwnerResourceId => brandString<W.WorkflowOwnerResourceId>(value)
const kind = brandString<W.WorkflowResourceKindId>('test.item')
const owner: W.WorkflowResourceOwner = { namespace: 'test', kind: 'item', id: id('one') }
const record: W.WorkflowResourceRecord = { id: owner.id, title: 'First resource', detail: 'Current business details' }
const signal = (): AbortSignal => new AbortController().signal

function provider(overrides: Partial<W.WorkflowResourceHandler> = {}): W.WorkflowProvider {
  return {
    namespace: 'test',
    resources: {
      item: {
        nameKey: 'test.items',
        search: async () => ({ items: [record], nextOffset: null }),
        resolve: async () => record,
        ...overrides,
      },
    },
  }
}

it('detaches resource metadata and query results without exposing executable callbacks', async (test) => {
  const registry = new WorkflowRegistry(vi.fn()),
    contribution = provider()
  const dispose = registry.register(contribution)
  test.onTestFinished(dispose)
  contribution.resources!.item!.nameKey = 'Mutated metadata'
  expect(registry.snapshot().resources).toEqual({ 'test.item': { nameKey: 'test.items' } })
  const page = await registry.searchResources(kind, { text: '', offset: 0, limit: 2 }, signal())
  expect(page).toEqual({ items: [{ owner, title: record.title, detail: record.detail }], nextOffset: null })
  page.items[0]!.title = 'Edited client result'
  expect((await registry.resolveResource(owner, signal()))?.title).toBe(record.title)
})

it.each([
  { name: 'oversized', limit: 1, items: [record, { ...record, id: id('two') }], nextOffset: null },
  { name: 'duplicate identities', limit: 2, items: [record, record], nextOffset: null },
  { name: 'non-progressing', limit: 2, items: [record], nextOffset: 0 },
])('refuses a $name resource page', async (value) => {
  const registry = new WorkflowRegistry(vi.fn())
  const dispose = registry.register(
    provider({ search: async () => ({ items: value.items, nextOffset: value.nextOffset }) }),
  )
  onTestFinished(dispose)
  await expect(
    registry.searchResources(kind, { text: '', offset: 0, limit: value.limit }, signal()),
  ).rejects.toMatchObject({ code: 'business-workflow/resource-read' })
})

it('distinguishes missing records, unavailable kinds and failed provider reads', async (test) => {
  const registry = new WorkflowRegistry(vi.fn())
  const dispose = registry.register(
    provider({
      resolve: async () => null,
      search: async () => {
        throw new Error('Provider read failed')
      },
    }),
  )
  test.onTestFinished(dispose)
  expect(await registry.resolveResource(owner, signal())).toBeNull()
  await expect(registry.resolveResource({ ...owner, kind: 'constructor' }, signal())).rejects.toMatchObject({
    code: 'business-workflow/resource-unavailable',
  })
  await expect(registry.searchResources(kind, { text: '', offset: 0, limit: 1 }, signal())).rejects.toMatchObject({
    code: 'business-workflow/resource-read',
  })
})

it('refuses a resolved name for a different requested identity', async (test) => {
  const registry = new WorkflowRegistry(vi.fn())
  const dispose = registry.register(provider({ resolve: async () => ({ ...record, id: id('other') }) }))
  test.onTestFinished(dispose)
  await expect(registry.resolveResource(owner, signal())).rejects.toMatchObject({
    code: 'business-workflow/resource-read',
  })
})

it('aborts and drains an admitted resource read before removing its provider', async (test) => {
  const registry = new WorkflowRegistry(vi.fn())
  const entered = Promise.withResolvers<undefined>(),
    release = Promise.withResolvers<undefined>()
  let readSignal: AbortSignal | undefined
  const dispose = registry.register(
    provider({
      search: async (_query, lifetime) => {
        readSignal = lifetime
        entered.resolve(undefined)
        await release.promise
        return { items: [record], nextOffset: null }
      },
    }),
  )
  test.onTestFinished(async () => {
    release.resolve(undefined)
    await dispose()
  })
  const query = registry.searchResources(kind, { text: '', offset: 0, limit: 1 }, signal())
  const rejected = expect(query).rejects.toMatchObject({ code: 'business-workflow/resource-unavailable' })
  await entered.promise
  const removed = dispose()
  expect(readSignal?.aborted).toBe(true)
  release.resolve(undefined)
  await Promise.all([removed, rejected])
  expect(registry.snapshot().resources).toEqual({})
  await expect(registry.searchResources(kind, { text: '', offset: 0, limit: 1 }, signal())).rejects.toMatchObject({
    code: 'business-workflow/resource-unavailable',
  })
})

it('drains an external workspace reader before releasing its provider and discards its late result', async (test) => {
  const registry = new WorkflowRegistry(vi.fn())
  const entered = Promise.withResolvers<undefined>(),
    release = Promise.withResolvers<undefined>()
  let reading: AbortSignal | undefined
  const dispose = registry.register({
    namespace: 'source',
    workspaceSources: {
      review: {
        async resolve(_id, lifetime) {
          reading = lifetime
          entered.resolve(undefined)
          await release.promise
          return {
            title: 'Existing suggestion',
            kind: 'test.suggest',
            revision: 1,
            phase: 'draft',
            input: {},
            receipt: null,
          }
        },
      },
    },
  })
  test.onTestFinished(async () => {
    release.resolve(undefined)
    await dispose()
  })
  const query = registry.resolveWorkspace(
    {
      source: brandString<W.WorkflowWorkspaceSourceId>('source.review'),
      id: brandString<W.WorkflowSourceWorkspaceId>('existing'),
    },
    signal(),
  )
  const rejected = expect(query).rejects.toMatchObject({ code: 'business-workflow/resource-unavailable' })
  await entered.promise
  const removed = dispose()
  expect(reading?.aborted).toBe(true)
  release.resolve(undefined)
  await Promise.all([removed, rejected])
})
