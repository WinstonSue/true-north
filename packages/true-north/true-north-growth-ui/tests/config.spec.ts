/** The Host and Client share one validated public focus duration. */
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { PeerId, PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import type { IndexInjection } from '@deepseek-ai/dsh-host-webserver'
import { expect, it } from 'vitest'
import * as GrowthUi from '../src/index.ts'
import { Config, GROWTH_UI_CONFIG_GLOBAL } from '../src/config.ts'

it('publishes the configured focus duration and releases its bootstrap contribution on unload', async () => {
  const ctx = new Context(),
    owner = await ctx.plugin(GrowthUi, { focusDurationSeconds: 321 })
  const peer: PeerScope = {
    id: brandString<PeerId>('growth-config-test'),
    ctx,
    principal: { kind: 'owner' },
    signal: new AbortController().signal,
    interactions: 'none',
    async dispose() {},
  }
  try {
    const table: IndexInjection[] = []
    ctx.emit('webserver/index-inject', table, peer)
    expect(table).toEqual([{ kind: 'global', name: GROWTH_UI_CONFIG_GLOBAL, value: { focusDurationSeconds: 321 } }])
    await owner.dispose()
    table.length = 0
    ctx.emit('webserver/index-inject', table, peer)
    expect(table).toEqual([])
  } finally {
    await ctx.fiber.dispose()
  }
})

it('keeps the original 25-minute default and rejects invalid focus durations', () => {
  expect(Config({})).toEqual({ focusDurationSeconds: 1500 })
  for (const focusDurationSeconds of [0, -1, 1.5, Number.NaN, Infinity])
    expect(() => Config({ focusDurationSeconds })).toThrow()
})
