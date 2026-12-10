/** Host composition settings reach new pages and disappear with their owner. */
import { Context } from '@deepseek-ai/cordis'
import type { IndexInjection } from '@deepseek-ai/dsh-host-webserver'
import { expect, it } from 'vitest'
import { apply, Config } from '../src/index.ts'

it('embeds validated application presentation choices reversibly', async () => {
  const ctx = new Context()
  const config = Config({ sidebarEntry: false, taskTerminology: 'instructions' })
  apply(ctx, config)
  const table: IndexInjection[] = []
  const peer = { principal: { kind: 'owner' } } as Parameters<Context['webServer']['collectIndexInjections']>[0]
  ctx.emit('webserver/index-inject', table, peer)
  expect(table).toEqual([{ kind: 'global', name: '__DSH_SCHEDULE_UI_CONFIG__', value: config }])
  await ctx.fiber.dispose()
  const after: typeof table = []
  ctx.emit('webserver/index-inject', after, peer)
  expect(after).toEqual([])
})
