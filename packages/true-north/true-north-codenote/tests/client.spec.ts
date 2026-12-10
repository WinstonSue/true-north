/** Protocol guarantees are checked before any write reaches an externally supplied adapter. */
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it, type TestContext } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startHttpMcpFixture } from '../../../mcp/mcp-client/tests/http-fixture.ts'
import CodeNote from '../src/index.ts'
import type * as C from '../src/types.ts'

async function fixture(test: TestContext) {
  const ctx = new Context()
  test.onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(CodeNote, {
    descriptorPath: '',
    requestTimeoutMs: 30000,
    maxDescriptorBytes: 65536,
    maxToolPages: 16,
    maxToolNames: 512,
  })
  return { ctx, service: ctx.trueNorthCodeNote }
}
const input: C.CodeNoteProjectTask = {
  requestId: brandString<C.CodeNoteRequestId>('one'),
  projectId: brandString<C.CodeNoteProjectId>('project'),
  kind: 'implementation',
  task: 'Build the requested feature.',
}
const operation: C.CodeNoteOperation = {
  id: brandString<C.CodeNoteOperationId>('operation'),
  status: 'accepted',
  summary: 'Accepted',
  link: null,
  result: null,
}
function adapter(caps: Partial<C.CodeNoteCapabilities> = {}) {
  const receipts = new Map<string, { input: string; operation: C.CodeNoteOperation }>()
  let submissions = 0
  const provider: C.CodeNoteAdapter = {
    capabilities: async () => ({
      protocolVersion: 1,
      durableRequestIds: true,
      durableCursor: true,
      ready: true,
      blockedReason: null,
      ...caps,
    }),
    submitProjectTask: async (request) => {
      const previous = receipts.get(request.requestId)
      if (previous) {
        if (previous.input !== JSON.stringify(request)) throw new Error('request-id-collision')
        return previous.operation
      }
      submissions++
      receipts.set(request.requestId, { input: JSON.stringify(request), operation })
      return operation
    },
    getOperation: async () => operation,
    async *watchOperations(cursor) {
      if (cursor !== 'one') yield { cursor: brandString<C.CodeNoteCursor>('one'), operation }
    },
    cancelOperation: async () => ({ ...operation, status: 'cancelled' }),
  }
  return { provider, count: () => submissions }
}

it('keeps the unpublished protocol unavailable and does not fabricate a write route', async (test) => {
  const { service } = await fixture(test)
  expect(await service.capabilities('default')).toMatchObject({ ready: false, blockedReason: 'protocol-unavailable' })
  expect(await service.probeTools(null)).toMatchObject({ status: 'unconfigured', protocolReady: false })
  await expect(service.submitProjectTask(input)).rejects.toMatchObject({ code: 'codenote/protocol-unavailable' })
})

it('discovers the private local MCP endpoint and lists tools without starting any operation', async (test) => {
  const http = await startHttpMcpFixture(),
    root = await mkdtemp(join(tmpdir(), 'codenote-probe-'))
  test.onTestFinished(async () => {
    await http.close()
    await rm(root, { recursive: true, force: true })
  })
  const descriptor = join(root, 'mcp-endpoint.json')
  await writeFile(
    descriptor,
    JSON.stringify({ pid: process.pid, port: Number(new URL(http.url).port), token: 'private-desktop-token' }),
    { mode: 0o600 },
  )
  const { service } = await fixture(test)
  const probe = await service.probeTools(descriptor)
  expect(probe).toEqual({
    status: 'connected',
    serverName: 'http-fixture',
    serverVersion: '1.0.0',
    tools: ['ping'],
    protocolReady: false,
  })
  expect(http.calls).toEqual([])
  expect(http.authorization).toContain('Bearer private-desktop-token')
  expect(JSON.stringify(probe)).not.toContain('private-desktop-token')
  await expect(service.submitProjectTask(input)).rejects.toMatchObject({ code: 'codenote/protocol-unavailable' })
})

it('requires persistent request identities and change cursors before submitting', async (test) => {
  const { service } = await fixture(test)
  for (const missing of [{ durableRequestIds: false }, { durableCursor: false }, { protocolVersion: 2 }]) {
    const f = adapter(missing),
      dispose = service.registerAdapter(f.provider)
    expect((await service.capabilities('default')).ready).toBe(false)
    await expect(service.submitProjectTask(input)).rejects.toMatchObject({ code: 'codenote/protocol-unavailable' })
    expect(f.count()).toBe(0)
    await dispose()
  }
})

it('keeps aliases separate and preserves adapter receipts and cursor continuation after transport reattachment', async (test) => {
  const { service } = await fixture(test),
    f = adapter()
  const detach = service.registerAdapter(f.provider, 'work')
  expect(await service.submitProjectTask(input, 'work')).toEqual(operation)
  expect(await service.submitProjectTask(input, 'work')).toEqual(operation)
  expect(f.count()).toBe(1)
  await expect(service.submitProjectTask(input, 'personal')).rejects.toMatchObject({
    code: 'codenote/protocol-unavailable',
  })
  await expect(service.submitProjectTask({ ...input, task: 'Different input' }, 'work')).rejects.toThrow(
    'request-id-collision',
  )
  await detach()
  service.registerAdapter(f.provider, 'work')
  expect(await service.submitProjectTask(input, 'work')).toEqual(operation)
  expect(f.count()).toBe(1)
  const signal = new AbortController().signal
  const initial: C.CodeNoteChange[] = [],
    resumed: C.CodeNoteChange[] = []
  for await (const change of service.watchOperations(null, signal, 'work')) initial.push(change)
  for await (const change of service.watchOperations(brandString<C.CodeNoteCursor>('one'), signal, 'work'))
    resumed.push(change)
  expect(initial).toEqual([{ cursor: 'one', operation }])
  expect(resumed).toEqual([])
  expect(
    await service.cancelOperation(
      { id: operation.id, requestId: brandString<C.CodeNoteRequestId>('cancel'), cancelExecution: false },
      'work',
    ),
  ).toMatchObject({ status: 'cancelled' })
})

it('withdraws an adapter with its registration owner and refuses duplicate aliases', async (test) => {
  const { ctx, service } = await fixture(test),
    f = adapter()
  const owner = await ctx.plugin({
    name: 'codenote-adapter-fixture',
    inject: ['trueNorthCodeNote'],
    apply(context: Context) {
      context.trueNorthCodeNote.registerAdapter(f.provider)
    },
  })
  expect((await service.capabilities('default')).ready).toBe(true)
  expect(() => service.registerAdapter(f.provider)).toThrow('already registered')
  await owner.dispose()
  expect((await service.capabilities('default')).ready).toBe(false)
})

it('aborts and drains an adapter request before its registration is released', async (test) => {
  const { service } = await fixture(test),
    f = adapter(),
    started = Promise.withResolvers<boolean>()
  f.provider.submitProjectTask = async (_input, signal) => {
    started.resolve(true)
    await new Promise<void>((resolve) => {
      if (signal.aborted) resolve()
      else
        signal.addEventListener(
          'abort',
          () => {
            resolve()
          },
          { once: true },
        )
    })
    throw new Error('adapter-retired')
  }
  const dispose = service.registerAdapter(f.provider),
    result = service.submitProjectTask(input)
  const rejected = expect(result).rejects.toThrow('adapter-retired')
  await started.promise
  await dispose()
  await rejected
  expect((await service.capabilities('default')).ready).toBe(false)
})

it('settles an adapter observation before its registration is released', async (test) => {
  const { service } = await fixture(test),
    f = adapter(),
    started = Promise.withResolvers<boolean>()
  f.provider.watchOperations = async function* (_cursor, signal) {
    started.resolve(true)
    await new Promise<void>((resolve) => {
      if (signal.aborted) resolve()
      else
        signal.addEventListener(
          'abort',
          () => {
            resolve()
          },
          { once: true },
        )
    })
  }
  const dispose = service.registerAdapter(f.provider),
    stream = service.watchOperations(null, new AbortController().signal),
    next = stream[Symbol.asyncIterator]().next()
  await started.promise
  await dispose()
  expect(await next).toEqual({ value: undefined, done: true })
})

it('closes an adapter observation while its consumer is paused at a yielded change', async (test) => {
  const { service } = await fixture(test),
    f = adapter()
  let closed = false
  f.provider.watchOperations = async function* () {
    try {
      yield { cursor: brandString<C.CodeNoteCursor>('one'), operation }
    } finally {
      closed = true
    }
  }
  const dispose = service.registerAdapter(f.provider),
    stream = service.watchOperations(null, new AbortController().signal)[Symbol.asyncIterator]()
  expect(await stream.next()).toEqual({ value: { cursor: 'one', operation }, done: false })
  await dispose()
  expect(closed).toBe(true)
  expect(await stream.next()).toEqual({ value: undefined, done: true })
})
