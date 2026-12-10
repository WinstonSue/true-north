/** Exact delivery retries, ancestry and quiescent removal use deterministic operation barriers. */
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it, vi } from 'vitest'
import type {
  LibraryCommandId,
  LibraryDomainEvent,
  LibraryEventId,
  LibraryItemId,
} from '@deepseek-ai/dsh-true-north-library/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { LibraryWorkflowRelay, type RelayPorts } from '../src/relay.ts'

const fact: LibraryDomainEvent = {
  id: brandString<LibraryEventId>('event'),
  commandId: brandString<LibraryCommandId>('command'),
  localId: 'bookmarkCreated',
  occurredAt: '2026-11-13T00:00:00.000Z',
  payload: { entityId: brandString<LibraryItemId>('bookmark'), title: 'Reviewed bookmark' },
  source: { uri: 'tn://library/bookmarks/bookmark', revision: 1 },
}
function admitted(event: W.WorkflowEventInput): W.WorkflowDomainEvent {
  return {
    ...event,
    source: event.source ?? null,
    occurredAt: event.occurredAt ?? fact.occurredAt,
    causationId: event.causationId ?? null,
    correlationId: event.correlationId ?? null,
  }
}
it('retries an identical durable event after acknowledgement failure without consuming it early', async (test) => {
  let pending = [fact],
    acknowledgements = 0
  const done = Promise.withResolvers<undefined>(),
    report = vi.fn(),
    emit = vi.fn<RelayPorts['emit']>(async event => admitted(event))
  const relay = new LibraryWorkflowRelay(
    {
      pending: async limit => pending.slice(0, limit),
      origin: async () => null,
      emit,
      report,
      acknowledge: async () => {
        if (++acknowledgements === 1) throw new Error('Storage acknowledgement interrupted')
        pending = []
        done.resolve(undefined)
        return true
      },
    },
    { eventBatchSize: 1, retryDelayMs: 1 },
  )
  test.onTestFinished(() => relay.close())
  relay.start()
  await done.promise
  await relay.close()
  expect(emit).toHaveBeenCalledTimes(2)
  expect(emit.mock.calls[0]).toEqual(emit.mock.calls[1])
  expect(report).toHaveBeenCalledOnce()
})
it('retains native command and plan ancestry in emitted facts', async (test) => {
  let pending = [fact]
  const done = Promise.withResolvers<undefined>(),
    origin = {
      id: brandString<W.WorkflowAttemptId>('attempt'),
      commandId: brandString<W.WorkflowContributionId>('library.createBookmark'),
      planId: brandString<W.WorkflowPlanId>('plan'),
    }
  const lookup = vi.fn<RelayPorts['origin']>(async () => origin),
    emit = vi.fn<RelayPorts['emit']>(async event => admitted(event))
  const relay = new LibraryWorkflowRelay(
    {
      pending: async () => pending,
      origin: lookup,
      emit,
      report: (error) => {
        throw error
      },
      acknowledge: async () => {
        pending = []
        done.resolve(undefined)
        return true
      },
    },
    { eventBatchSize: 1, retryDelayMs: 1 },
  )
  test.onTestFinished(() => relay.close())
  relay.start()
  await done.promise
  await relay.close()
  expect(lookup).toHaveBeenCalledWith(fact.commandId)
  expect(emit.mock.calls[0]?.[0]).toMatchObject({
    causationId: origin.id,
    correlationId: origin.planId,
    id: 'library:event',
    type: 'library.bookmarkCreated',
  })
})
it('waits for an admitted durable delivery and acknowledgement before disposal returns', async () => {
  const entered = Promise.withResolvers<undefined>(),
    release = Promise.withResolvers<undefined>(),
    sequence: string[] = []
  const relay = new LibraryWorkflowRelay(
    {
      pending: async () => [fact],
      origin: async () => null,
      report: (error) => {
        throw error
      },
      emit: async (event) => {
        sequence.push('entered')
        entered.resolve(undefined)
        await release.promise
        sequence.push('emitted')
        return admitted(event)
      },
      acknowledge: async () => {
        sequence.push('acknowledged')
        return true
      },
    },
    { eventBatchSize: 1, retryDelayMs: 1 },
  )
  relay.start()
  await entered.promise
  const closing = relay.close().then(() => {
    sequence.push('closed')
  })
  release.resolve(undefined)
  await closing
  expect(sequence).toEqual(['entered', 'emitted', 'acknowledged', 'closed'])
})
