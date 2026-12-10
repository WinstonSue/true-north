/** Each local HTTP server owns an ephemeral port and verifies actual public-provider request and receipt fields. */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { text as requestText } from 'node:stream/consumers'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { expect, it } from 'vitest'
import { MemoryCredentials } from '../../../credentials/credentials/tests/memory.ts'
import Delivery from '../src/index.ts'
import type * as D from '../src/types.ts'

function createFixtureServer(handle: (request: IncomingMessage, response: ServerResponse) => Promise<void>) {
  return createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      response.destroy(error instanceof Error ? error : new Error('HTTP fixture failed.'))
    })
  })
}

it('captures private webhook URLs, validates provider receipts and edits confirmed Discord and Feishu messages', async (test) => {
  const requests: { url: string; method: string; body: string; authorization: string | undefined }[] = []
  const server = createFixtureServer(async (request, response) => {
    const body = await requestText(request)
    requests.push({ url: request.url!, method: request.method!, body, authorization: request.headers.authorization })
    response.setHeader('content-type', 'application/json')
    if (request.url!.startsWith('/slack')) response.end('ok')
    else if (request.url!.startsWith('/discord')) response.end(JSON.stringify({ id: 'discord-message' }))
    else if (request.url!.startsWith('/open-apis'))
      response.end(JSON.stringify({ code: 0, data: { message_id: 'feishu-message' } }))
    else if (request.url!.startsWith('/invalid')) response.end(JSON.stringify({ errcode: '0' }))
    else response.end(JSON.stringify({ errcode: 0 }))
  })
  test.onTestFinished(
    () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => {
          if (error) reject(error)
          else resolve()
        }),
      ),
  )
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (typeof address !== 'object' || !address) throw new Error('Missing fixture address')
  const origin = `http://127.0.0.1:${String(address.port)}`,
    root = await mkdtemp(join(tmpdir(), 'delivery-http-')),
    ctx = new Context()
  test.onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await ctx.plugin(MemoryCredentials, {})
  await ctx.plugin(Delivery, {
    databasePath: join(root, 'delivery.sqlite'),
    maxHistoryItems: 100,
    maxInputBytes: 65536,
    maxResponseBytes: 65536,
    pollIntervalMs: 3600000,
    retryDelayMs: 30000,
    maxAttempts: 5,
    requestTimeoutMs: 30000,
    allowLoopbackHttp: true,
  })
  const service = ctx.trueNorthNotificationDelivery
  for (const provider of ['slack', 'dingtalk', 'wecom', 'discord'] as const) {
    const configured = await service.configureChannel({
      id: provider,
      provider,
      endpoint: `${origin}/${provider}?secret=private`,
      credentialRef: '',
      destination: '',
      enabled: true,
    })
    expect(configured.endpoint).toBe('')
    expect(JSON.stringify(await service.snapshot())).not.toContain('secret=private')
    await service.enqueue({
      requestId: brandString<D.DeliveryRequestId>(provider),
      channelId: provider,
      subjectKey: 'subject',
      title: 'Title',
      body: 'Body',
    })
  }
  await ctx.credentials.set(credentialRef('FEISHU_TOKEN'), 'private-token')
  await service.configureChannel({
    id: 'feishu',
    provider: 'feishu',
    endpoint: origin,
    credentialRef: 'FEISHU_TOKEN',
    destination: 'chat',
    enabled: true,
  })
  await service.enqueue({
    requestId: brandString<D.DeliveryRequestId>('feishu'),
    channelId: 'feishu',
    subjectKey: 'subject',
    title: 'Title',
    body: 'Body',
  })
  await service.processPending()
  expect((await service.list()).every(record => record.status === 'sent')).toBe(true)
  for (const provider of ['discord', 'feishu'])
    await service.enqueue({
      requestId: brandString<D.DeliveryRequestId>(`${provider}-update`),
      channelId: provider,
      subjectKey: 'subject',
      title: 'Changed',
      body: 'Body',
    })
  await service.processPending()
  expect(requests.find(request => request.url.startsWith('/discord?'))?.url).toContain('wait=true')
  expect(
    requests
      .filter(request => request.method === 'PATCH' || request.method === 'PUT')
      .map(request => [request.method, request.url]),
  ).toEqual([
    ['PATCH', '/discord/messages/discord-message?secret=private'],
    ['PUT', '/open-apis/im/v1/messages/feishu-message'],
  ])
  const feishu = requests.find(request => request.url.startsWith('/open-apis'))!
  expect(feishu.authorization).toBe('Bearer private-token')
  expect(JSON.parse(feishu.body)).toMatchObject({ receive_id: 'chat', msg_type: 'text' })
  await service.configureChannel({
    id: 'invalid',
    provider: 'wecom',
    endpoint: `${origin}/invalid`,
    credentialRef: '',
    destination: '',
    enabled: true,
  })
  const invalid = await service.enqueue({
    requestId: brandString<D.DeliveryRequestId>('invalid'),
    channelId: 'invalid',
    subjectKey: 'subject',
    title: 'Title',
    body: 'Body',
  })
  await service.processPending()
  expect(await service.get(invalid.id)).toMatchObject({ status: 'unknown', reason: 'invalid-provider-receipt' })
})

it('retries explicit HTTP rate limits while retaining oversized and disconnected receipts as unknown', async (test) => {
  const counts = new Map<string, number>()
  const server = createFixtureServer(async (request, response) => {
    await requestText(request)
    const path = request.url!,
      count = (counts.get(path) ?? 0) + 1
    counts.set(path, count)
    if (path === '/rate' && count === 1) {
      response.writeHead(429, { 'retry-after': '1' }).end('{}')
      return
    }
    if (path === '/lost') {
      response.destroy()
      return
    }
    response.end(path === '/oversized' ? 'x'.repeat(128) : JSON.stringify({ errcode: 0 }))
  })
  test.onTestFinished(
    () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => {
          if (error) reject(error)
          else resolve()
        }),
      ),
  )
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address !== 'object') throw new Error('Missing fixture address')
  const root = await mkdtemp(join(tmpdir(), 'delivery-http-receipts-')),
    ctx = new Context()
  test.onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await ctx.plugin(MemoryCredentials, {})
  await ctx.plugin(Delivery, {
    databasePath: join(root, 'delivery.sqlite'),
    maxHistoryItems: 100,
    maxInputBytes: 65536,
    pollIntervalMs: 3600000,
    retryDelayMs: 30000,
    maxAttempts: 5,
    requestTimeoutMs: 30000,
    allowLoopbackHttp: true,
    maxResponseBytes: 64,
  })
  const service = ctx.trueNorthNotificationDelivery,
    records: D.DeliveryRecord[] = []
  for (const target of ['rate', 'oversized', 'lost']) {
    await service.configureChannel({
      id: target,
      provider: 'wecom',
      endpoint: `http://127.0.0.1:${String(address.port)}/${target}`,
      credentialRef: '',
      destination: '',
      enabled: true,
    })
    records.push(
      await service.enqueue({
        requestId: brandString<D.DeliveryRequestId>(target),
        channelId: target,
        subjectKey: 'subject',
        title: 'Title',
        body: 'Body',
      }),
    )
  }
  await service.processPending()
  expect(await service.get(records[0]!.id)).toMatchObject({
    status: 'retry',
    attempt: 1,
    reason: 'provider-rate-limited',
  })
  expect(await service.get(records[1]!.id)).toMatchObject({
    status: 'unknown',
    reason: 'notification-receipt-unconfirmed',
  })
  expect(await service.get(records[2]!.id)).toMatchObject({
    status: 'unknown',
    reason: 'notification-request-unconfirmed',
  })
  await service.retry(records[0]!.id)
  await service.processPending()
  expect(await service.get(records[0]!.id)).toMatchObject({ status: 'sent', attempt: 2 })
  expect(Object.fromEntries(counts)).toEqual({ '/rate': 2, '/oversized': 1, '/lost': 1 })
})

it('freezes accepted Webhook destinations across source-credential replacement and refuses captured-reference tampering', async (test) => {
  const paths: string[] = [],
    server = createFixtureServer(async (request, response) => {
      await requestText(request)
      paths.push(request.url!)
      response.end(JSON.stringify({ errcode: 0 }))
    })
  test.onTestFinished(
    () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => {
          if (error) reject(error)
          else resolve()
        }),
      ),
  )
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address !== 'object') throw new Error('Missing fixture address')
  const origin = `http://127.0.0.1:${String(address.port)}`,
    root = await mkdtemp(join(tmpdir(), 'delivery-frozen-target-')),
    ctx = new Context()
  test.onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await ctx.plugin(MemoryCredentials, {})
  await ctx.plugin(Delivery, {
    databasePath: join(root, 'delivery.sqlite'),
    maxHistoryItems: 100,
    maxInputBytes: 65536,
    maxResponseBytes: 65536,
    pollIntervalMs: 3600000,
    retryDelayMs: 30000,
    maxAttempts: 5,
    requestTimeoutMs: 30000,
    allowLoopbackHttp: true,
  })
  const service = ctx.trueNorthNotificationDelivery,
    source = credentialRef('WEBHOOK_SOURCE')
  await ctx.credentials.set(source, `${origin}/original`)
  const data: D.DeliveryChannel = {
    id: 'wecom',
    provider: 'wecom',
    endpoint: '',
    credentialRef: source,
    destination: '',
    enabled: true,
  }
  const original = await service.configureChannel(data)
  const enqueue = (name: string) =>
    service.enqueue({
      requestId: brandString<D.DeliveryRequestId>(name),
      channelId: 'wecom',
      subjectKey: name,
      title: 'Title',
      body: 'Body',
    })
  const first = await enqueue('first')
  await ctx.credentials.set(source, `${origin}/replacement`)
  const replacement = await service.configureChannel(data)
  expect(replacement.credentialRef).not.toBe(original.credentialRef)
  await service.processPending()
  expect(await service.get(first.id)).toMatchObject({ status: 'sent' })
  await enqueue('second')
  await service.processPending()
  const third = await enqueue('third')
  await ctx.credentials.set(credentialRef(replacement.credentialRef), `${origin}/unexpected`)
  await service.processPending()
  expect(await service.get(third.id)).toMatchObject({ status: 'failed', reason: 'notification-destination-changed' })
  expect(paths).toEqual(['/original', '/replacement'])
  expect(JSON.stringify(await service.snapshot())).not.toContain(origin)
})

it('caps extreme Retry-After delays and rejects private non-loopback webhook endpoints', async (test) => {
  const { MAX_RETRY_AFTER_MS, validateNotificationEndpoint } = await import('../src/providers.ts')
  expect(() => validateNotificationEndpoint('https://169.254.169.254/latest/meta-data', false)).toThrow()
  expect(() => validateNotificationEndpoint('https://10.0.0.1/hook', false)).toThrow()
  expect(() => validateNotificationEndpoint('https://192.168.1.5/hook', true)).toThrow()
  expect(() => validateNotificationEndpoint('https://127.0.0.1/hook', false)).toThrow()
  expect(validateNotificationEndpoint('http://127.0.0.1:8080/hook', true).hostname).toBe('127.0.0.1')

  const server = createServer((_request, response) => {
    response.writeHead(429, { 'Retry-After': '10000000000000000' })
    response.end('rate limited')
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address() as AddressInfo
  const origin = `http://127.0.0.1:${String(address.port)}`
  const root = await mkdtemp(join(tmpdir(), 'delivery-retry-cap-'))
  const ctx = new Context()
  test.onTestFinished(async () => {
    await ctx.fiber.dispose()
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    await rm(root, { recursive: true, force: true })
  })
  await ctx.plugin(MemoryCredentials)
  await ctx.plugin(Delivery, {
    databasePath: join(root, 'delivery.sqlite'),
    maxHistoryItems: 100, maxInputBytes: 65536, maxResponseBytes: 65536,
    pollIntervalMs: 3600000, retryDelayMs: 30000, maxAttempts: 5, requestTimeoutMs: 30000,
    allowLoopbackHttp: true,
  })
  const service = ctx.trueNorthNotificationDelivery
  await service.configureChannel({ id: 'slack', provider: 'slack', endpoint: `${origin}/hook`, credentialRef: '', destination: '', enabled: true })
  const job = await service.enqueue({
    requestId: brandString<D.DeliveryRequestId>('retry-cap'), channelId: 'slack', subjectKey: 'cap', title: 'T', body: 'B',
  })
  await service.processPending()
  const updated = (await service.get(job.id))!
  expect(updated.status).toBe('retry')
  expect(updated.nextAttemptAt).not.toBeNull()
  const delta = Date.parse(updated.nextAttemptAt!) - Date.now()
  expect(delta).toBeLessThanOrEqual(MAX_RETRY_AFTER_MS + 5000)
})
