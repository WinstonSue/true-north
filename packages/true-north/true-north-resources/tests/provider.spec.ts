/** Complete MCP responses remain bounded while optional service generations drain accepted reads. */
import { expect, it, vi } from 'vitest'
import { z } from 'zod'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { RESOURCE_SERVER, TrueNorthResourceProvider } from '../src/provider.ts'
import type { ResourceAdapter, ResourceRecord } from '../src/types.ts'

const signal = () => new AbortController().signal
function adapter(records: ResourceRecord[]): ResourceAdapter {
  return {
    templates: [
      { uriTemplate: 'tn://library/bookmarks/{id}', name: 'library.bookmarks', mimeType: 'application/json' },
    ],
    read: async () => records,
  }
}
const pageSchema = z.object({
  resources: z.array(z.object({ uri: z.string(), name: z.string() })),
  omitted: z.array(z.object({ index: z.number(), reason: z.literal('outputBudget') })),
  unavailableDomains: z.array(z.string()),
  nextCursor: z.string().optional(),
})

it('pages discovery with complete UTF-8 bounds and explicit oversized-record omissions', async () => {
  const provider = new TrueNorthResourceProvider({ pageSize: 2, maxOutputBytes: 1024 })
  const records = Array.from({ length: 5 }, (_, index) => ({
    uri: `tn://library/bookmarks/${index}`,
    name: index === 1 ? '界'.repeat(1000) : `Saved ${index}`,
    text: '{}',
  }))
  provider.attach('library', adapter(records))
  const seen: string[] = [],
    omissions: number[] = []
  let cursor: string | undefined
  do {
    const value = await provider.request(
      { method: 'resources/list', ...(cursor === undefined ? {} : { cursor }) },
      signal(),
    )
    expect(Buffer.byteLength(`MCP server: ${RESOURCE_SERVER}\n${JSON.stringify(value)}`, 'utf8')).toBeLessThanOrEqual(
      1024,
    )
    const page = pageSchema.parse(value)
    seen.push(...page.resources.map(row => row.uri))
    omissions.push(...page.omitted.map(row => row.index))
    cursor = page.nextCursor
  } while (cursor)
  expect(seen).toEqual([0, 2, 3, 4].map(index => `tn://library/bookmarks/${index}`))
  expect(omissions).toEqual([1])
  await provider.close()
})

it('rejects an oversized resource as a whole and validates the operation encoded in a cursor', async () => {
  const provider = new TrueNorthResourceProvider({ pageSize: 1, maxOutputBytes: 1024 })
  provider.attach(
    'library',
    adapter([
      { uri: 'tn://library/bookmarks/1', name: 'First', text: JSON.stringify({ title: '界'.repeat(1000) }) },
      { uri: 'tn://library/bookmarks/2', name: 'Second', text: '{}' },
    ]),
  )
  await expect(
    provider.request({ method: 'resources/read', uri: 'tn://library/bookmarks/1' }, signal()),
  ).rejects.toMatchObject({ code: 'RESOURCE_OUTPUT_TOO_LARGE' })
  const page = pageSchema.parse(await provider.request({ method: 'resources/list' }, signal()))
  expect(page.nextCursor).toBeDefined()
  await expect(
    provider.request({ method: 'resources/templates/list', cursor: page.nextCursor! }, signal()),
  ).rejects.toMatchObject({ code: 'INVALID_ARGS' })
  for (const cursor of [
    '!',
    Buffer.from('{').toString('base64url'),
    Buffer.from(JSON.stringify({ version: 1, method: 'resources/list', offset: -1 })).toString('base64url'),
  ])
    await expect(provider.request({ method: 'resources/list', cursor }, signal())).rejects.toMatchObject({
      code: 'INVALID_ARGS',
    })
  await provider.close()
})

it('admits an exact complete-response byte limit and rejects the same UTF-8 resource one byte below it', async () => {
  const value = {
    uri: 'tn://library/bookmarks/1',
    name: 'Escaped text',
    text: JSON.stringify({ title: '界"'.repeat(400) }),
  }
  const response = { contents: [{ uri: value.uri, mimeType: 'application/json', text: value.text }] }
  const bytes = Buffer.byteLength(`MCP server: ${RESOURCE_SERVER}\n${JSON.stringify(response)}`, 'utf8')
  for (const budget of [bytes, bytes - 1]) {
    const provider = new TrueNorthResourceProvider({ pageSize: 1, maxOutputBytes: budget })
    provider.attach('library', adapter([value]))
    const read = provider.request({ method: 'resources/read', uri: value.uri }, signal())
    if (budget === bytes) expect(await read).toEqual(response)
    else await expect(read).rejects.toMatchObject({ code: 'RESOURCE_OUTPUT_TOO_LARGE' })
    await provider.close()
  }
})

it('distinguishes a deleted record, an absent domain and an invalid original collection', async () => {
  const provider = new TrueNorthResourceProvider({ pageSize: 10, maxOutputBytes: 1024 })
  const detach = provider.attach('library', adapter([]))
  await expect(
    provider.request({ method: 'resources/read', uri: 'tn://library/bookmarks/gone' }, signal()),
  ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' })
  await expect(
    provider.request({ method: 'resources/read', uri: 'tn://library/trips/gone' }, signal()),
  ).rejects.toMatchObject({ code: 'INVALID_ARGS' })
  await expect(
    provider.request({ method: 'resources/read', uri: 'tn://accounts/accounts/gone' }, signal()),
  ).rejects.toMatchObject({ code: 'INVALID_ARGS' })
  await detach()
  await expect(
    provider.request({ method: 'resources/read', uri: 'tn://library/bookmarks/gone' }, signal()),
  ).rejects.toMatchObject({ code: 'RESOURCE_PROVIDER_UNAVAILABLE' })
  expect(await provider.request({ method: 'resources/list' }, signal())).toMatchObject({
    resources: [],
    unavailableDomains: ['growth', 'expense', 'inventory', 'library', 'travel'],
  })
  await provider.close()
})

it.each(['domain', 'server', 'caller'] as const)(
  'aborts a %s lifetime and drains the accepted read before release',
  async (kind) => {
    const entered = Promise.withResolvers<AbortSignal>(),
      release = Promise.withResolvers<ResourceRecord[]>()
    const provider = new TrueNorthResourceProvider({ pageSize: 10, maxOutputBytes: 1024 })
    const detach = provider.attach('library', {
      ...adapter([]),
      read: async (activeSignal) => {
        entered.resolve(activeSignal)
        return release.promise
      },
    })
    const caller = new AbortController(),
      pending = provider.request({ method: 'resources/read', uri: 'tn://library/bookmarks/1' }, caller.signal)
    const rejected = expect(pending).rejects.toMatchObject(
      kind === 'caller' ? { name: 'AbortError' } : { code: 'RESOURCE_PROVIDER_UNAVAILABLE' },
    )
    const activeSignal = await entered.promise
    let drained = false
    if (kind === 'caller') caller.abort()
    const closing = kind === 'domain' ? detach() : kind === 'server' ? provider.close() : Promise.resolve()
    const settling = closing.then(() => {
      drained = true
    })
    expect(activeSignal.aborted).toBe(true)
    if (kind !== 'caller') {
      await Promise.resolve()
      expect(drained).toBe(false)
    }
    release.resolve([{ uri: 'tn://library/bookmarks/1', name: 'Old generation', text: '{}' }])
    await rejected
    await settling
    if (kind === 'domain') {
      provider.attach('library', adapter([{ uri: 'tn://library/bookmarks/1', name: 'Replacement', text: '{}' }]))
      expect(await provider.request({ method: 'resources/list' }, signal())).toMatchObject({
        resources: [{ name: 'Replacement' }],
      })
    }
    await provider.close()
  },
)

it('preserves active domain errors and converts unexpected failures without returning empty success', async () => {
  const provider = new TrueNorthResourceProvider({ pageSize: 10, maxOutputBytes: 1024 })
  const failure = new HarnessError('Domain unavailable', 'DOMAIN_STORAGE')
  const read = vi
    .fn<ResourceAdapter['read']>()
    .mockRejectedValueOnce(failure)
    .mockRejectedValueOnce(new Error('Disk failed'))
    .mockImplementationOnce(() => {
      throw new Error('Synchronous reader failure')
    })
  provider.attach('library', { ...adapter([]), read })
  await expect(provider.request({ method: 'resources/list' }, signal())).rejects.toBe(failure)
  await expect(provider.request({ method: 'resources/list' }, signal())).rejects.toMatchObject({
    code: 'RESOURCE_READ_FAILED',
    cause: { message: 'Disk failed' },
  })
  await expect(provider.request({ method: 'resources/list' }, signal())).rejects.toMatchObject({
    code: 'RESOURCE_READ_FAILED',
    cause: { message: 'Synchronous reader failure' },
  })
  await provider.close()
})
