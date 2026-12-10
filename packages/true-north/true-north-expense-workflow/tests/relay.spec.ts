/** Exact durable retries, coalesced notifications and quiescent relay disposal. */
import { expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {
  ExpenseCommandId,
  ExpenseDomainEvent,
  ExpenseEventId,
  TransactionId,
} from '@deepseek-ai/dsh-true-north-expense/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { ExpenseWorkflowRelay } from '../src/relay.ts'
import type { RelayPorts } from '../src/relay.ts'

const fact: ExpenseDomainEvent = {
  id: brandString<ExpenseEventId>('event'),
  commandId: brandString<ExpenseCommandId>('command'),
  kind: 'transactionBooked',
  transactionId: brandString<TransactionId>('transaction'),
  revision: 1,
  title: 'Reviewed receipt',
  occurredAt: '2026-10-01T04:00:00.000Z',
}
function admitted(input: W.WorkflowEventInput): W.WorkflowDomainEvent {
  return {
    ...input,
    source: input.source ?? null,
    occurredAt: input.occurredAt ?? fact.occurredAt,
    causationId: input.causationId ?? null,
    correlationId: input.correlationId ?? null,
  }
}

it('retries the identical admitted fact when its ledger acknowledgement fails', async (test) => {
  const done = Promise.withResolvers<undefined>()
  let pending = [fact],
    acknowledgements = 0
  const emit = vi.fn<RelayPorts['emit']>().mockImplementation(async input => admitted(input))
  const report = vi.fn()
  const relay = new ExpenseWorkflowRelay(
    {
      pending: async limit => pending.slice(0, limit),
      origin: async () => null,
      emit,
      report,
      acknowledge: async () => {
        if (++acknowledgements === 1) throw new Error('Acknowledgement interrupted')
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
  expect(emit.mock.calls[0]?.[0]).toMatchObject({
    id: 'expense:event',
    type: 'expense.transactionBooked',
    payload: { title: 'Reviewed receipt' },
    occurredAt: fact.occurredAt,
    owners: [
      { namespace: 'expense', kind: 'transaction', id: 'transaction' },
      { namespace: 'expense', kind: 'ledger', id: 'personal' },
    ],
  })
  expect(report).toHaveBeenCalledOnce()
})

it('retains the originating Workflow attempt and plan on relayed facts', async (test) => {
  const done = Promise.withResolvers<undefined>()
  let pending = [fact]
  const origin = {
    id: brandString<W.WorkflowAttemptId>('attempt'),
    commandId: brandString<W.WorkflowContributionId>('expense.createTransaction'),
    planId: brandString<W.WorkflowPlanId>('plan'),
  }
  const lookup = vi.fn<RelayPorts['origin']>().mockResolvedValue(origin)
  const emit = vi.fn<RelayPorts['emit']>().mockImplementation(async input => admitted(input))
  const relay = new ExpenseWorkflowRelay(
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
  expect(emit.mock.calls[0]?.[0]).toMatchObject({ causationId: origin.id, correlationId: origin.planId })
})

it('drains an admitted durable delivery before returning from disposal', async (test) => {
  const entered = Promise.withResolvers<undefined>(),
    release = Promise.withResolvers<undefined>()
  const sequence: string[] = []
  const relay = new ExpenseWorkflowRelay(
    {
      pending: async () => [fact],
      origin: async () => null,
      report: (error) => {
        throw error
      },
      emit: async (input) => {
        entered.resolve(undefined)
        await release.promise
        sequence.push('admitted')
        return admitted(input)
      },
      acknowledge: async () => {
        sequence.push('acknowledged')
        return true
      },
    },
    { eventBatchSize: 1, retryDelayMs: 1 },
  )
  test.onTestFinished(async () => {
    release.resolve(undefined)
    await relay.close()
  })
  relay.start()
  await entered.promise
  const closing = relay.close().then(() => {
    sequence.push('closed')
  })
  release.resolve(undefined)
  await closing
  expect(sequence).toEqual(['admitted', 'acknowledged', 'closed'])
})

it('does not start emission after disposal interrupts an origin lookup', async (test) => {
  const entered = Promise.withResolvers<undefined>(),
    release = Promise.withResolvers<undefined>()
  const emit = vi.fn<RelayPorts['emit']>(),
    acknowledge = vi.fn<RelayPorts['acknowledge']>()
  const relay = new ExpenseWorkflowRelay(
    {
      pending: async () => [fact],
      emit,
      acknowledge,
      report: (error) => {
        throw error
      },
      origin: async () => {
        entered.resolve(undefined)
        await release.promise
        return null
      },
    },
    { eventBatchSize: 1, retryDelayMs: 1 },
  )
  test.onTestFinished(async () => {
    release.resolve(undefined)
    await relay.close()
  })
  relay.start()
  await entered.promise
  const closing = relay.close()
  release.resolve(undefined)
  await closing
  expect(emit).not.toHaveBeenCalled()
  expect(acknowledge).not.toHaveBeenCalled()
})

it('retains a coalesced notification received during an empty pending read', async (test) => {
  const entered = Promise.withResolvers<undefined>(),
    release = Promise.withResolvers<undefined>(),
    done = Promise.withResolvers<undefined>()
  let initial = true,
    pending: ExpenseDomainEvent[] = []
  const relay = new ExpenseWorkflowRelay(
    {
      pending: async () => {
        if (initial) {
          initial = false
          entered.resolve(undefined)
          await release.promise
          return []
        }
        return pending
      },
      origin: async () => null,
      emit: async input => admitted(input),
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
  test.onTestFinished(async () => {
    release.resolve(undefined)
    await relay.close()
  })
  relay.start()
  await entered.promise
  pending = [fact]
  for (let count = 0; count < 1000; count++) relay.notify()
  release.resolve(undefined)
  await done.promise
  await relay.close()
})

it('interrupts a pending retry delay when its plugin is disposed', async (test) => {
  const reported = Promise.withResolvers<undefined>()
  const pending = vi.fn<RelayPorts['pending']>().mockRejectedValue(new Error('Ledger read temporarily unavailable'))
  const relay = new ExpenseWorkflowRelay(
    {
      pending,
      origin: async () => null,
      emit: async input => admitted(input),
      acknowledge: async () => true,
      report: () => {
        reported.resolve(undefined)
      },
    },
    { eventBatchSize: 1, retryDelayMs: 60000 },
  )
  test.onTestFinished(() => relay.close())
  relay.start()
  await reported.promise
  await relay.close()
  expect(pending).toHaveBeenCalledOnce()
})
