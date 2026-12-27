import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { registerDeviceCapture } from '../src/device-capture.ts'

it('binds hidden results to one device and saves only the reviewed version once', async () => {
  const sent: object[] = []
  const cleanup: (() => void)[] = []
  const library = {
    snapshot: async () => ({ limits: { maxDocumentBytes: 2048, maxCaptureBytes: 4096, maxCaptureAssets: 3 } }),
    videoByteLimit: () => 4096,
    execute: vi.fn(async () => ({ status: 'applied' })),
  }
  type Route = {
    fetch: (
      request: Request,
      peer: { principal: { kind: string; deviceId: string }; signal: AbortSignal },
    ) => Promise<Response>
  }
  let route: Route | undefined
  const fixture = {
    connection: {
      fetch: {
        register: (input: Route) => {
          route = input
        },
      },
    },
    effect: (run: () => () => void) => cleanup.push(run()),
    get: () => library,
  }
  const original = Object.getOwnPropertyDescriptor(process, 'send')
  const connected = Object.getOwnPropertyDescriptor(process, 'connected')
  const controller = new AbortController()
  const call = (input: object, deviceId = 'one') =>
    route!.fetch(
      new Request('https://example.org/api/library-capture', { method: 'POST', body: JSON.stringify(input) }),
      { principal: { kind: 'remote-device', deviceId }, signal: controller.signal },
    )
  try {
    vi.stubEnv('TRUE_NORTH_CAPTURE_PROVIDER', 'desktop')
    Object.defineProperty(process, 'connected', { configurable: true, value: true })
    Object.defineProperty(process, 'send', { configurable: true, value: (message: object) => sent.push(message) })
    registerDeviceCapture(Object.defineProperties(new Context(), Object.getOwnPropertyDescriptors(fixture)))
    const id = randomUUID(),
      url = 'https://example.org/story'
    const start = { action: 'start', id, url, mode: 'article' }
    expect(await (await call(start)).json()).toMatchObject({ state: 'capturing' })
    await call(start)
    expect(sent).toHaveLength(1)
    const { token } = sent[0] as { token: string }
    process.emit(
      'message',
      {
        type: 'capture-result',
        token,
        result: {
          kind: 'article',
          value: {
            document: {
              schemaVersion: '1.0',
              url,
              ruleId: 'generic',
              title: 'Story',
              author: null,
              publishedTime: null,
              contentMarkdown: 'Body',
              images: [],
              status: 'ok',
              reasonCode: null,
            },
            assets: [],
            failures: [],
          },
        },
      },
      undefined,
    )
    expect((await call({ action: 'status', id }, 'two')).status).toBe(404)
    expect((await call({ action: 'discard', id }, 'two')).status).toBe(404)
    const review = await (await call({ action: 'status', id })).json()
    expect(review).toMatchObject({ state: 'review', body: 'Body' })
    expect(review).not.toHaveProperty('assets')
    const save = { action: 'save', id, title: 'Edited title', folderId: null, version: review.version }
    expect((await call({ ...save, version: randomUUID() })).status).toBe(409)
    expect((await call(save, 'two')).status).toBe(404)
    expect(library.execute).not.toHaveBeenCalled()
    for (let i = 0; i < 2; i++) expect(await (await call(save)).json()).toMatchObject({ state: 'saved' })
    expect(library.execute).toHaveBeenCalledOnce()
    expect(library.execute).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Edited title', kind: 'saveDocument' }),
      token,
    )
    const second = randomUUID()
    await call({ ...start, id: second })
    expect((await call({ action: 'discard', id: second })).status).toBe(200)
    expect((await call({ action: 'status', id: second })).status).toBe(404)
    controller.abort()
    expect((await call({ action: 'status', id })).status).toBe(403)
  } finally {
    vi.unstubAllEnvs()
    for (const dispose of cleanup) dispose()
    for (const [key, descriptor] of [
      ['send', original],
      ['connected', connected],
    ] as const) {
      if (descriptor) Object.defineProperty(process, key, descriptor)
      else Reflect.deleteProperty(process, key)
    }
  }
})
