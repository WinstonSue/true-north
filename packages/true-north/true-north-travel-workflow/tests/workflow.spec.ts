/** Native Workflow executes travel commands, owns inverses and receives durable source facts. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it, onTestFinished } from 'vitest'
import Workflow from '@deepseek-ai/dsh-true-north-workflow'
import Travel from '@deepseek-ai/dsh-true-north-travel'
import type * as T from '@deepseek-ai/dsh-true-north-travel/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import * as Bridge from '../src/index.ts'
import { emitTravelWorkflowEvent } from '../src/event-delivery.ts'
const key = (value: string): W.WorkflowCommandKey => brandString<W.WorkflowCommandKey>(value)
const contribution = (value: string): W.WorkflowContributionId => brandString<W.WorkflowContributionId>(`travel.${value}`)
const draft = {
  title: 'Trip',
  legs: [
    {
      key: 'out',
      origin: 'Shanghai',
      destination: 'Hangzhou',
      mode: 'train',
      departAt: '2026-11-20T08:00',
      arriveAt: '2026-11-20T10:00',
    },
  ],
} satisfies T.TripInput
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'true-north-travel-workflow-')), ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  await ctx.plugin(Travel, { databasePath: join(root, 'travel.sqlite'), maxTripComponents: 1000, eventBatchSize: 100 })
  await ctx.plugin(Workflow, {
    databasePath: join(root, 'workflow.sqlite'),
    eventBatchSize: 100,
    maxEventAttempts: 8,
    diagnosticTextChars: 400,
    diagnosticArrayItems: 20,
    resourcePageSize: 50, notificationRetryDelayMs: 1000,
  })
  const bridge = await ctx.plugin(Bridge, { retryDelayMs: 10, timeZone: 'Asia/Shanghai' })
  const run = (name: string, input: W.WorkflowFields, id = name) => ctx.trueNorthWorkflow.runCommand({
    commandId: contribution(name),
    input,
    idempotencyKey: key(id),
  })
  return { ctx, bridge, run }
}
it('creates and exactly replays an itinerary, delivers its original fact and reverses the reviewed resource', async () => {
  const f = await fixture(), created = await f.run('createTrip', draft)
  expect(created).toMatchObject({ status: 'applied' })
  expect(await f.run('createTrip', draft)).toMatchObject({ status: 'noop', resource: 'resource' in created ? created.resource : null })
  const trip = (await f.ctx.trueNorthTravel.snapshot()).trips[0]!

  await expect.poll(async () => (await f.ctx.trueNorthWorkflow.snapshot()).events.filter(event => event.type === 'travel.tripCreated')).toHaveLength(1)
  expect(await f.ctx.trueNorthTravel.pendingEvents()).toEqual([])
  const event = (await f.ctx.trueNorthWorkflow.snapshot()).events.find(event => event.type === 'travel.tripCreated')!
  expect(event.causationId).toBeDefined()
  expect(event.source).toEqual({ uri: `tn://travel/trips/${trip.id}`, revision: '1' })
  expect(await f.run('deleteTrip', {
    uri: `tn://travel/trips/${trip.id}`,
    expectedRevision: '9',
  }, 'stale')).toMatchObject({
    status: 'conflict',
    actualRevision: '1',
  })
  expect(await f.run('deleteTrip', { uri: `tn://travel/trips/${trip.id}`, expectedRevision: '1' })).toMatchObject({ status: 'applied' })
  expect((await f.ctx.trueNorthTravel.snapshot()).trips).toEqual([])
})
it('rejects non-reversible request commands in a compensating published graph', async () => {
  const f = await fixture()
  const definition = await f.ctx.trueNorthWorkflow.createDefinition({
    title: 'Cannot undo a delivered event',
    graph: {
      schemaVersion: 1,
      start: {
        eventContributionId: contribution('tripCreated'),
      },
      rollbackPolicy: 'confirmThenCompensate',
      nodes: [
        {
          key: 'dispatch',
          kind: 'command',
          contributionId: contribution('requestActionDispatch'),
          config: {
            uri: 'tn://travel/actions/example',
            expectedRevision: '1',
          },
        },
      ],
      edges: [
        {
          key: 'start-dispatch',
          from: 'start',
          to: 'dispatch',
        },
      ],
      bindings: [],
    },
  })
  expect(definition.status).toBe('updated')
  if (definition.status !== 'updated')
    return
  const published = await f.ctx.trueNorthWorkflow.publishDefinition(definition.value.id, definition.value.revision)
  expect(published.status).toBe('rejected')
  if (published.status === 'rejected') expect(published.issues.some(issue => issue.code === 'missing-compensate')).toBe(true)
})
it('retains request snapshots and emits facts from explicit human commands without creating external records', async () => {
  const f = await fixture()
  await f.run('createTrip', { ...draft, actions: [{ title: 'Leave', scheduleMode: 'absolute', absoluteDueAt: '2026-11-20T07:00' }] })
  const action = (await f.ctx.trueNorthTravel.snapshot()).trips[0]!.actions[0]!
  const uri = `tn://travel/actions/${action.id}`
  expect(await f.run('requestActionDispatch', {
    uri,
    expectedRevision: '1',
  })).toMatchObject({
    status: 'applied',
    output: {
      dueDate: '2026-11-20',
      dueTime: '07:00',
      resourceUri: uri,
    },
  })
  expect(await f.run('requestActionDispatch', { uri, expectedRevision: '1' }, 'another-key')).toMatchObject({ status: 'noop' })

  await expect.poll(async () => (await f.ctx.trueNorthWorkflow.snapshot()).events.filter(event => event.type === 'travel.actionDispatchRequested')).toHaveLength(1)
  const pending = (await f.ctx.trueNorthTravel.snapshot()).trips[0]!.actions[0]!
  expect(pending.externalUri).toBeUndefined()
  expect(pending.dispatchSnapshot).toMatchObject({ resourceUri: uri })
})
it('discovers owned resources and removes capabilities without discarding pending data', async () => {
  const f = await fixture()
  expect(f.ctx.trueNorthWorkflow.catalog().commands['travel.restoreActionFromExternal']?.nameKey)
    .toBe('trueNorthTravel.restoreActionFromExternal')
  await f.run('createTrip', draft)
  const trip = (await f.ctx.trueNorthTravel.snapshot()).trips[0]!
  const page = await f.ctx.trueNorthWorkflow.searchResources(brandString<W.WorkflowResourceKindId>('travel.trip'), 'Trip', 0)
  expect(page.items[0]?.owner.id).toBe(trip.id)
  await f.bridge.dispose()
  expect(await f.run('createTrip', draft, 'removed')).toMatchObject({ status: 'unavailable' })
  await f.ctx.trueNorthTravel.execute({
    kind: 'updateTrip',
    id: trip.id,
    expectedRevision: trip.revision,
    input: {
      title: 'While bridge absent',
    },
  }, brandString<T.TravelCommandId>('manual'))
  expect((await f.ctx.trueNorthTravel.pendingEvents()).length).toBeGreaterThan(0)
})

it('retains a fact admitted before projection fields were added when its outbox acknowledgement was lost', async () => {
  const f = await fixture()
  await f.bridge.dispose()
  await f.ctx.trueNorthTravel.execute({ kind: 'createTrip', input: draft }, brandString<T.TravelCommandId>('legacy'))
  const fact = (await f.ctx.trueNorthTravel.pendingEvents())[0]
  if (!fact) throw new Error('Expected a retained domain fact')
  const remove = f.ctx.trueNorthWorkflow.registerProvider({ namespace: 'travel', events: {
    tripCreated: { nameKey: 'trueNorthTravel.tripCreated', payloadSchema: { type: 'object', additionalProperties: true } },
  } })
  const legacyInput: W.WorkflowEventInput = { id: brandString<W.WorkflowEventId>(`travel:${fact.id}`),
    type: contribution('tripCreated'), payload: fact.payload, source: { uri: fact.resource.uri, revision: String(fact.resource.revision) },
    owners: [{ namespace: 'travel', kind: 'trip', id: brandString<W.WorkflowOwnerResourceId>(fact.resource.uri.slice('tn://travel/trips/'.length)) }],
    occurredAt: fact.occurredAt,
  }
  const admitted = await f.ctx.trueNorthWorkflow.emit(legacyInput)
  await expect(emitTravelWorkflowEvent(f.ctx.trueNorthWorkflow, {
    ...legacyInput,
    payload: { ...fact.payload, title: 'Different business content', resourceUri: fact.resource.uri, expectedRevision: '1' },
  })).rejects.toMatchObject({ code: 'business-workflow/invalid-input' })
  await remove()
  await f.ctx.plugin(Bridge, { retryDelayMs: 10, timeZone: 'Asia/Shanghai' })
  await expect.poll(() => f.ctx.trueNorthTravel.pendingEvents()).toEqual([])
  expect((await f.ctx.trueNorthWorkflow.snapshot()).events.find(event => event.id === admitted.id)).toEqual(admitted)
})
