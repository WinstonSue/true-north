/** Released reader attribution survives current Session codecs without restoring a sharing grant. */
import { Context } from '@deepseek-ai/cordis'
import { SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import { sessionFormatCatalog } from '@deepseek-ai/dsh-session-format-catalog'
import type { PrincipalMap } from '@deepseek-ai/dsh-typert-protocol'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { expect, expectTypeOf, it, onTestFinished } from 'vitest'
import RemoteAccess, { type ShareViewerPrincipal } from '../src/index.ts'

it.each([
  { kind: 'user', displayName: undefined },
  { kind: 'user', displayName: 'Recorded colleague' },
  { kind: 'retry', displayName: undefined },
  { kind: 'retry', displayName: 'Recorded colleague' },
])('round-trips a historical $kind source with display name $displayName', ({ kind, displayName }) => {
  expectTypeOf<PrincipalMap['share-viewer']>().toEqualTypeOf<ShareViewerPrincipal>()
  const principal = {
    kind: 'share-viewer' as const,
    shareId: 'historical-share',
    actor: { providerId: 'historical-provider', tenantId: 'historical-tenant', subjectId: 'historical-subject',
      ...(displayName === undefined ? {} : { displayName }) },
  } satisfies ShareViewerPrincipal
  const header = { version: SESSION_FORMAT_VERSION, id: 'historical-attribution', createdAt: 1,
    isSeeded: false, delegationDepth: 0 }
  const events = [
    { type: 'turn/start', seq: 0, time: 1, data: { turn: 1 } },
    { type: 'user/message', seq: 1, time: 2, surfaceOp: 'append', data: {
      id: 'historical-input', role: 'user', source: { kind, rpcId: 'historical-request', principal },
      content: kind === 'retry' ? [] : [{ type: 'text', text: 'historical prompt' }],
    } },
  ]
  const reader = sessionFormatCatalog.createRestore(
    JSON.parse(JSON.stringify(sessionFormatCatalog.encodeCurrentHeader(header, 0))),
    { recovery: 'strict', validation: 'current' },
  )
  for (const event of events) {
    reader.decodeRow(JSON.parse(JSON.stringify(sessionFormatCatalog.encodeCurrentEvent(event))))
  }
  expect(reader.finish()).toEqual({ header, events, inheritedEventCount: 0 })
})

it('gives a retained reader principal no grant without a policy', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(TypertRegistry)
  await ctx.plugin(RemoteAccess)
  const principal: ShareViewerPrincipal = { kind: 'share-viewer', shareId: 'historical-share',
    actor: { providerId: 'provider', tenantId: 'tenant', subjectId: 'subject' } }
  expect(ctx.remoteAccess.decide({ principal, action: 'session/prompt', resources: [{ kind: 'global' }] }))
    .toEqual({ kind: 'deny', reason: 'no-allow' })
})
