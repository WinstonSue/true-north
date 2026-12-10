/** Native Session checkpoints retain only unfinished Growth calls and release repeated call identities. */
import { Context } from '@deepseek-ai/cordis'
import SessionStore, { SessionLogOffset } from '@deepseek-ai/dsh-session'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import { createToolResultMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import { expect, it, onTestFinished, vi } from 'vitest'
import { growthCallTimeProjection } from '../src/call-time.ts'

async function fixture() {
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
  })
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjections)
  const handle = await ctx.sessionProjections.register(growthCallTimeProjection),
    session = ctx.sessions.create()
  const clock = vi.spyOn(Date, 'now')
  onTestFinished(() => {
    clock.mockRestore()
  })
  const call = (time: number, id = 'call-0', name = 'suggest_todo') => {
    clock.mockReturnValue(time)
    return session.append('tool/call', { turn: 1, step: 1, callId: ToolCallId(id), name, arguments: '{}' })
  }
  return { ctx, handle, session, clock, call }
}

it('uses the new logged time when a completed tool identity appears on a later calendar date', async () => {
  const f = await fixture(),
    id = ToolCallId('call-0'),
    first = Date.parse('2026-11-13T15:59:00Z'),
    next = Date.parse('2026-11-13T16:01:00Z')
  f.call(first)
  expect(f.handle.stateOf(f.session)).toEqual({ [id]: first })
  f.session.append(
    'tool/result',
    {
      turn: 1,
      step: 1,
      message: createToolResultMessage({ callId: id, content: [{ type: 'text', text: 'Done' }], isError: false }),
    },
    { surfaceOp: 'append' },
  )
  expect(f.handle.stateOf(f.session)).toEqual({})
  f.session.append('step/end', { turn: 1, step: 1 })
  f.session.append('step/start', { turn: 1, step: 2 })
  f.call(next)
  expect(f.handle.stateOf(f.session)).toEqual({ [id]: next })
})

it('restores fractional call timestamps through pending checkpoint and suffix exactly as full native Session replay', async () => {
  const f = await fixture()
  f.call(Date.parse('2026-11-13T00:00:00Z') + 0.25)
  expect(f.handle.stateOf(f.session)['call-0']).toBe(Date.parse('2026-11-13T00:00:00Z') + 0.25)
  const pending = f.ctx.sessionProjections.checkpoint(f.session),
    watermark = f.session.seq
  f.call(Date.parse('2026-11-14T00:00:00Z') + 0.75, 'another')
  const events = f.session.snapshotEvents(),
    base = SessionLogOffset(watermark - 1)
  const suffix = f.ctx.sessionProjections.restore(
    pending,
    events.slice(base),
    base,
    f.session.header,
    f.session.inheritedEventCount,
  )
  const full = f.ctx.sessionProjections.restore(
    {},
    events,
    SessionLogOffset(0),
    f.session.header,
    f.session.inheritedEventCount,
  )
  expect(suffix.checkpoint).toEqual(full.checkpoint)
  expect(full.checkpoint[growthCallTimeProjection.key]?.val).toEqual(f.handle.stateOf(f.session))
})

it('retains references for unrelated events and clears unfinished calls at native step or turn settlement', async () => {
  const f = await fixture(),
    empty = f.handle.stateOf(f.session)
  f.call(1, 'unrelated', 'search_goals')
  expect(f.handle.stateOf(f.session)).toBe(empty)
  f.call(2)
  const pending = f.handle.stateOf(f.session)
  f.session.append('step/start', { turn: 1, step: 2 })
  expect(f.handle.stateOf(f.session)).toBe(pending)
  f.session.append('step/end', { turn: 1, step: 2 })
  expect(f.handle.stateOf(f.session)).toEqual({})
  f.call(3)
  f.session.append('turn/end', { turn: 1, reason: { kind: 'interrupted' } })
  expect(f.handle.stateOf(f.session)).toEqual({})
})
