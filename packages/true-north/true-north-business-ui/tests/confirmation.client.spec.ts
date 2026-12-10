/** Confirmation continuations follow their submitting view and native navigation admission through teardown. */
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { BusinessActionResult, BusinessCommandId, BusinessKindId, BusinessProposalId, BusinessProposal } from '@deepseek-ai/dsh-true-north-business/types'
import { expect, it, vi } from 'vitest'
import { BusinessConfirmationController, provideBusinessConfirmation, type AppliedBusinessProposal, type BusinessConfirmationContinuation } from '../src/client/confirmation.ts'
import type {} from '../src/client/index.ts'

type Result = RemoteResult<BusinessActionResult>
const kind = brandString<BusinessKindId>('test.receipt')
const ref = { id: brandString<BusinessProposalId>('proposal'), revision: 1 }
const draft: BusinessProposal = { ...ref, kind, phase: 'draft', title: 'Lunch', input: { amount: 12 }, turn: 1 }
const applied: AppliedBusinessProposal = { ...draft, revision: 3, phase: 'applied', commandId: brandString<BusinessCommandId>('command'),
  receipt: { status: 'applied', resource: { uri: 'tn://expense/transactions/receipt', revision: '1' }, output: {} } }
const updated: Result = { ok: true, value: { status: 'updated', proposal: applied } }
function deferred<T>() {
  let resolve: (value: T) => void = () => { throw new Error('Deferred resolver is unavailable') }
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}
function fixture() {
  let navigation = new AbortController()
  const ports = { beginNavigation: vi.fn(() => {
    navigation.abort(); navigation = new AbortController(); return navigation.signal
  }), report: vi.fn() }
  const controller = new BusinessConfirmationController(ports)
  const owner = new AbortController(), continued = vi.fn<BusinessConfirmationContinuation>()
  const dispose = controller.register(kind, continued)
  return { controller, owner, continued, dispose, ports, supersede: () => { ports.beginNavigation() } }
}

it('captures navigation before the remote call and continues once per current review owner after the actual applied result', async () => {
  const f = fixture(), run = vi.fn(async () => {
    expect(f.ports.beginNavigation).toHaveBeenCalledOnce()
    return updated
  })
  expect(await f.controller.confirm(kind, ref, f.owner.signal, run)).toBe(updated)
  expect(f.continued).toHaveBeenCalledExactlyOnceWith(applied, expect.any(AbortSignal), expect.any(Function))
  const replay = vi.fn(async () => updated)
  expect(await f.controller.confirm(kind, ref, f.owner.signal, replay)).toBe(updated)
  expect(replay).toHaveBeenCalledOnce()
  expect(f.continued).toHaveBeenCalledOnce()
  await f.controller.close()
})

it('releases the submitting review only when the current continuation hands off its view', async () => {
  const f = fixture(), prepareHandoff = vi.fn()
  const entered = deferred<undefined>(), resume = deferred<undefined>()
  f.continued.mockImplementationOnce(async (_proposal, _signal, handoff) => {
    entered.resolve(undefined)
    await resume.promise
    handoff()
  })
  const pending = f.controller.confirm(kind, ref, f.owner.signal, async () => updated, prepareHandoff)
  await entered.promise
  f.supersede()
  resume.resolve(undefined)
  expect(await pending).toBe(updated)
  expect(prepareHandoff).not.toHaveBeenCalled()

  f.continued.mockImplementationOnce((_proposal, _signal, handoff) => { handoff() })
  expect(await f.controller.confirm(kind, ref, new AbortController().signal, async () => updated, prepareHandoff)).toBe(updated)
  expect(prepareHandoff).toHaveBeenCalledOnce()
  await f.controller.close()
})

it('does not carry a historical command index into a different mounted review owner', async () => {
  const f = fixture()
  await f.controller.confirm(kind, ref, f.owner.signal, async () => updated)
  f.owner.abort()
  await f.controller.confirm(kind, ref, new AbortController().signal, async () => updated)
  expect(f.continued).toHaveBeenCalledTimes(2)
  await f.controller.close()
})

it.each(['navigation', 'view'] as const)('leaves a committed result intact after %s supersedes the awaiting confirmation', async (source) => {
  const f = fixture(), started = deferred<undefined>(), pending = deferred<Result>()
  const result = f.controller.confirm(kind, ref, f.owner.signal, () => { started.resolve(undefined); return pending.promise })
  await started.promise
  if (source === 'navigation') f.supersede()
  else f.owner.abort()
  pending.resolve(updated)
  expect(await result).toBe(updated)
  expect(f.continued).not.toHaveBeenCalled()
  await f.controller.close()
})

it('source unregistration aborts its admission immediately and drains the accepted remote call before releasing', async () => {
  const f = fixture(), started = deferred<undefined>(), pending = deferred<Result>()
  const result = f.controller.confirm(kind, ref, f.owner.signal, () => { started.resolve(undefined); return pending.promise })
  await started.promise
  let stopped = false
  const stop = f.dispose().then(() => { stopped = true })
  await Promise.resolve()
  expect(stopped).toBe(false)
  const replacement = vi.fn()
  const releaseReplacement = f.controller.register(kind, replacement)
  pending.resolve(updated)
  expect(await result).toBe(updated)
  await stop
  expect(f.continued).not.toHaveBeenCalled()
  expect(replacement).not.toHaveBeenCalled()
  await releaseReplacement()
  await f.controller.close()
})

it('native provider unload drains the original remote result and prevents late navigation', async () => {
  const ctx = new Context(), started = deferred<undefined>(), pending = deferred<Result>()
  const controller = provideBusinessConfirmation(ctx, { beginNavigation: () => new AbortController().signal, report: vi.fn() })
  const continued = vi.fn(), owner = new AbortController()
  controller.register(kind, continued)
  const result = controller.confirm(kind, ref, owner.signal, () => { started.resolve(undefined); return pending.promise })
  await started.promise
  let stopped = false
  const stop = ctx.fiber.dispose().then(() => { stopped = true })
  await Promise.resolve()
  expect(stopped).toBe(false)
  pending.resolve(updated)
  expect(await result).toBe(updated)
  await stop
  expect(continued).not.toHaveBeenCalled()
  const run = vi.fn(async () => updated)
  await expect(controller.confirm(kind, ref, owner.signal, run)).rejects.toMatchObject({ name: 'AbortError' })
  expect(run).not.toHaveBeenCalled()
})

it('drains an asynchronous continuation and supplies its aborted signal before it can commit a late view', async () => {
  const controller = new BusinessConfirmationController({ beginNavigation: () => new AbortController().signal, report: vi.fn() })
  const entered = deferred<undefined>(), release = deferred<undefined>(), navigated = vi.fn()
  const dispose = controller.register(kind, async (_proposal, signal) => {
    entered.resolve(undefined)
    await release.promise
    if (!signal.aborted) navigated()
  })
  const result = controller.confirm(kind, ref, new AbortController().signal, async () => updated)
  await entered.promise
  let stopped = false
  const stop = dispose().then(() => { stopped = true })
  await Promise.resolve()
  expect(stopped).toBe(false)
  release.resolve(undefined)
  expect(await result).toBe(updated)
  await stop
  expect(navigated).not.toHaveBeenCalled()
  await controller.close()
})

const noWrite: Result[] = [
  { ok: false, error: new RemoteError('business/invalid-input', 'Review fields', {}) },
  { ok: true, value: { status: 'unavailable', reason: 'missing' } },
  { ok: true, value: { status: 'unconfirmed', proposal: { ...draft, phase: 'committing', commandId: applied.commandId } } },
  { ok: true, value: { status: 'conflict', proposal: draft } },
  { ok: true, value: { status: 'updated', proposal: { ...draft, failure: { status: 'rejected', code: 'invalidAmount' } } } },
]
it.each(noWrite.map((result, index) => [index, result] as const))('does not continue after unknown or no-write outcome %s', async (_index, result) => {
  const f = fixture()
  expect(await f.controller.confirm(kind, ref, f.owner.signal, async () => result)).toBe(result)
  expect(f.continued).not.toHaveBeenCalled()
  await f.controller.close()
})

it.each([
  { ...applied, id: brandString<BusinessProposalId>('different') },
  { ...applied, kind: brandString<BusinessKindId>('different') },
  { ...applied, revision: ref.revision },
])('does not continue a result belonging to a different reviewed identity or version', async (proposal) => {
  const f = fixture(), result: Result = { ok: true, value: { status: 'updated', proposal } }
  expect(await f.controller.confirm(kind, ref, f.owner.signal, async () => result)).toBe(result)
  expect(f.continued).not.toHaveBeenCalled()
  await f.controller.close()
})

it('records a continuation failure separately and returns the successful domain result unchanged', async () => {
  const report = vi.fn(), error = new Error('Navigation failed')
  const controller = new BusinessConfirmationController({ beginNavigation: () => new AbortController().signal, report })
  controller.register(kind, () => { throw error })
  expect(await controller.confirm(kind, ref, new AbortController().signal, async () => updated)).toBe(updated)
  expect(report).toHaveBeenCalledExactlyOnceWith(error)
  await controller.close()
})

it('does not admit navigation for unregistered kinds and rejects an already detached submitting view', async () => {
  const beginNavigation = vi.fn(() => new AbortController().signal)
  const controller = new BusinessConfirmationController({ beginNavigation, report: vi.fn() })
  expect(await controller.confirm(kind, ref, new AbortController().signal, async () => updated)).toBe(updated)
  expect(beginNavigation).not.toHaveBeenCalled()
  const owner = new AbortController(), run = vi.fn(async () => updated)
  owner.abort()
  await expect(controller.confirm(kind, ref, owner.signal, run)).rejects.toMatchObject({ name: 'AbortError' })
  expect(run).not.toHaveBeenCalled()
  await controller.close()
})
