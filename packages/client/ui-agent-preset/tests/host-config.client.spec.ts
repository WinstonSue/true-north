/** Public UI configuration follows the Host plugin lifetime. */
import { Context } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import type { IndexInjection, WebServer } from '@deepseek-ai/dsh-host-webserver'
import * as host from '../src/index.ts'
import { CONFIG_GLOBAL } from '../src/config.ts'

it('defaults to upstream behavior and releases the page bootstrap on unload', async () => {
  expect(host.Config({})).toEqual({ hiddenPresetIds: [] })
  expect(host.Config['~standard'].validate({ hiddenPresetIds: false })).toHaveProperty('issues')
  const ctx = new Context()
  const peer = { principal: { kind: 'owner' } } as Parameters<WebServer['renderIndex']>[1]
  try {
    const fiber = ctx.plugin(host, { hiddenPresetIds: ['workflow-conflict'] })
    await fiber
    const rows: IndexInjection[] = []
    ctx.emit('webserver/index-inject', rows, peer)
    expect(rows).toEqual([{ kind: 'global', name: CONFIG_GLOBAL, value: { hiddenPresetIds: ['workflow-conflict'] } }])
    await fiber.dispose()
    const after: IndexInjection[] = []
    ctx.emit('webserver/index-inject', after, peer)
    expect(after).toEqual([])
  } finally { await ctx.fiber.dispose() }
})
