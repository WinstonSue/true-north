/** Native API outcomes keep user review and domain receipts separate across retries. */
import { expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type * as G from '@deepseek-ai/dsh-true-north-growth/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { GrowthRequest } from '../src/client/store.ts'
import { submitGrowthRequest, type GrowthSubmissionPorts } from '../src/client/submit.ts'

const receipt: G.GrowthReceipt = {
  status: 'applied',
  resource: { uri: 'tn://growth/todos/saved', revision: 1 },
  output: { id: brandString<G.GrowthId>('saved'), name: 'Saved todo' },
}
const commandId = brandString<G.GrowthCommandId>('original-confirmation')
const create = (): GrowthRequest => ({
  id: commandId,
  command: { kind: 'createTodo', input: { name: 'Saved todo', planDate: '2026-11-13' } },
  workflow: { definitionId: brandString<W.WorkflowDefinitionId>('published'), expectedRevision: null },
})
function fixture() {
  return {
    execute: vi.fn<GrowthSubmissionPorts['execute']>().mockResolvedValue({ ok: true, value: receipt }),
    associate: vi
      .fn<GrowthSubmissionPorts['associate']>()
      .mockResolvedValue({ ok: true, value: { status: 'updated', value: null } }),
    rollback: vi.fn<GrowthSubmissionPorts['rollback']>().mockResolvedValue({ ok: true, value: { status: 'applied' } }),
    detach: vi.fn<GrowthSubmissionPorts['detach']>().mockResolvedValue({ ok: true, value: { status: 'applied' } }),
    progress: vi.fn<GrowthSubmissionPorts['progress']>(),
  }
}

it('retains the committed todo and retries only an unknown second stage with its exact original identity', async () => {
  const ports = fixture()
  ports.associate.mockRejectedValueOnce(new Error('Association response lost'))
  const first = await submitGrowthRequest(create(), ports)
  expect(first).toMatchObject({ status: 'blocked', error: 'workflowUnknown', request: { domainReceipt: receipt } })
  if (first.status !== 'blocked') throw new Error('The association must remain incomplete')
  const serialized = JSON.parse(JSON.stringify(first.request)) as GrowthRequest
  expect(await submitGrowthRequest(serialized, ports)).toEqual({ status: 'settled', result: receipt })
  expect(ports.execute).toHaveBeenCalledTimes(1)
  expect(ports.associate.mock.calls[0]).toEqual(ports.associate.mock.calls[1])
  expect(ports.associate.mock.calls[0]?.[1]).toMatchObject({
    owner: { namespace: 'growth', kind: 'todo', id: 'saved' },
    expectedRevision: null,
  })
})

it('preserves a definite association refusal without recreating the saved todo', async () => {
  const ports = fixture()
  ports.associate.mockResolvedValue({ ok: true, value: { status: 'conflict', actualRevision: 7 } })
  const first = await submitGrowthRequest(create(), ports)
  expect(first).toMatchObject({
    status: 'blocked',
    error: 'workflowConflict',
    request: { domainReceipt: receipt, association: { result: { status: 'conflict', actualRevision: 7 } } },
  })
  if (first.status !== 'blocked') throw new Error('The definite refusal must stop the request')
  expect(await submitGrowthRequest(first.request, ports)).toMatchObject({
    status: 'blocked',
    error: 'workflowConflict',
  })
  expect(ports.execute).toHaveBeenCalledTimes(1)
  expect(ports.associate.mock.calls[0]).toEqual(ports.associate.mock.calls[1])
})

it('keeps fixed plan versions and confirmed progress while retrying an interrupted keep decision', async () => {
  const ports = fixture(),
    firstId = brandString<W.WorkflowPlanId>('first'),
    secondId = brandString<W.WorkflowPlanId>('second')
  ports.detach
    .mockResolvedValueOnce({ ok: true, value: { status: 'applied' } })
    .mockResolvedValueOnce({ ok: true, value: { status: 'unconfirmed', reason: 'execution' } })
    .mockResolvedValueOnce({ ok: true, value: { status: 'noop', reason: 'alreadyApplied' } })
  const request: GrowthRequest = {
    id: commandId,
    command: { kind: 'transition', collection: 'todos', id: receipt.output.id, expectedRevision: 1, action: 'restore' },
    decision: {
      choice: 'keep',
      plans: [
        { id: firstId, revision: 2 },
        { id: secondId, revision: 5 },
      ],
      completed: [],
    },
  }
  const first = await submitGrowthRequest(request, ports)
  expect(first).toMatchObject({
    status: 'blocked',
    error: 'workflowUnknown',
    request: { decision: { completed: [firstId], failure: 'unknown' } },
  })
  expect(ports.execute).not.toHaveBeenCalled()
  if (first.status !== 'blocked') throw new Error('The second reviewed plan must remain pending')
  expect(await submitGrowthRequest(first.request, ports)).toEqual({ status: 'settled', result: receipt })
  expect(ports.detach.mock.calls).toEqual([
    [firstId, 2],
    [secondId, 5],
    [secondId, 5],
  ])
  expect(ports.rollback).not.toHaveBeenCalled()
  expect(ports.execute).toHaveBeenCalledOnce()
})

it('stops before another reviewed plan or domain deletion when rollback conflicts', async () => {
  const ports = fixture()
  ports.rollback.mockResolvedValue({
    ok: true,
    value: { status: 'conflict', expectedRevision: '2', actualRevision: '3', reason: 'Changed' },
  })
  const result = await submitGrowthRequest(
    {
      id: commandId,
      command: { kind: 'delete', collection: 'todos', id: receipt.output.id, expectedRevision: 1 },
      decision: {
        choice: 'rollback',
        plans: [
          { id: brandString<W.WorkflowPlanId>('own-first'), revision: 2 },
          { id: brandString<W.WorkflowPlanId>('own-second'), revision: 4 },
        ],
        completed: [],
      },
    },
    ports,
  )
  expect(result).toMatchObject({
    status: 'blocked',
    error: 'workflowConflict',
    request: { decision: { failure: 'conflict' } },
  })
  expect(ports.rollback.mock.calls).toEqual([['own-first', 2]])
  expect(ports.execute).not.toHaveBeenCalled()
  expect(ports.detach).not.toHaveBeenCalled()
})

it('disables only future repeat associations before domain deletion and never rolls back history', async () => {
  const ports = fixture()
  ports.associate.mockRejectedValueOnce(new Error('Disable response lost'))
  const first = await submitGrowthRequest(
    {
      id: commandId,
      command: { kind: 'delete', collection: 'repeats', id: brandString<G.GrowthId>('repeat'), expectedRevision: 3 },
      workflow: { definitionId: null, expectedRevision: 5 },
    },
    ports,
  )
  expect(first).toMatchObject({ status: 'blocked', error: 'workflowUnknown' })
  expect(ports.execute).not.toHaveBeenCalled()
  if (first.status !== 'blocked') throw new Error('The disable must finish before deletion')
  await submitGrowthRequest(first.request, ports)
  expect(ports.associate.mock.calls[0]).toEqual(ports.associate.mock.calls[1])
  expect(ports.associate.mock.calls[0]?.[1]).toMatchObject({
    owner: { namespace: 'growth', kind: 'repeat', id: 'repeat' },
    definitionId: null,
    expectedRevision: 5,
    enabled: false,
  })
  expect(ports.execute).toHaveBeenCalledOnce()
  expect(ports.rollback).not.toHaveBeenCalled()
  expect(ports.detach).not.toHaveBeenCalled()
})
