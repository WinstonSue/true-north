/** A failed discovery request retains ownership of every domain read it already admitted. */
import { setImmediate as nextEventLoopTurn } from 'node:timers/promises'
import { expect, it } from 'vitest'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { TrueNorthResourceProvider } from '../src/provider.ts'
import type { ResourceRecord } from '../src/types.ts'

it.each(['failure', 'cancellation'] as const)('drains the other domain before returning an early %s', async (kind) => {
  const firstEntered = Promise.withResolvers<undefined>(),
    secondEntered = Promise.withResolvers<undefined>()
  const first = Promise.withResolvers<ResourceRecord[]>(),
    second = Promise.withResolvers<ResourceRecord[]>()
  const provider = new TrueNorthResourceProvider({ pageSize: 10, maxOutputBytes: 1024 }),
    caller = new AbortController()
  provider.attach('library', {
    templates: [],
    read: async () => {
      firstEntered.resolve(undefined)
      return first.promise
    },
  })
  provider.attach('expense', {
    templates: [],
    read: async () => {
      secondEntered.resolve(undefined)
      return second.promise
    },
  })
  let settled = false
  const pending = provider.request({ method: 'resources/list' }, caller.signal).finally(() => {
    settled = true
  })
  const failure = expect(pending).rejects.toMatchObject(
    kind === 'failure' ? { code: 'DOMAIN_READ_FAILED' } : { name: 'AbortError' },
  )
  try {
    await Promise.all([firstEntered.promise, secondEntered.promise])
    if (kind === 'failure') first.reject(new HarnessError('First domain failed', 'DOMAIN_READ_FAILED'))
    else {
      caller.abort()
      first.resolve([])
    }
    await nextEventLoopTurn()
    expect(settled).toBe(false)
    second.resolve([])
    await failure
  } finally {
    first.resolve([])
    second.resolve([])
    await Promise.allSettled([pending, failure])
    await provider.close()
  }
})
