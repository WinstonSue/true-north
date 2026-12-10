/** External work retains exact admission across SQLite restarts without holding unrelated workflow steps. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it, type TestContext } from 'vitest'
import Workflow from '../src/index.ts'
import { WorkflowRuntime } from '../src/runtime.ts'
import { WorkflowRegistry } from '../src/registry.ts'
import { graphSchema } from '../src/schemas.ts'
import { workflowInputSources, workflowSourceField } from '../src/fields.ts'
import type * as W from '../src/types.ts'

const capability = (value: string) => brandString<W.WorkflowContributionId>(`test.${value}`)
const owner: W.WorkflowResourceOwner = {
  namespace: 'test', kind: 'item', id: brandString<W.WorkflowOwnerResourceId>('one'),
}
const empty: W.JsonSchemaObject = { type: 'object', properties: {}, additionalProperties: false }
const fields: W.JsonSchemaObject = {
  type: 'object', properties: { value: { type: 'number' } }, required: ['value'], additionalProperties: false,
}
const external: W.WorkflowExternalContribution = { inputSchema: empty, outputSchema: fields }
const pending: W.WorkflowExternalHandler = {
  submit: async () => ({ reference: 'operation:one' }),
  observe: async () => ({ status: 'pending' }),
}

function graph(review = false, independent = false): W.WorkflowDefinitionGraph {
  return {
    schemaVersion: 1, start: { eventContributionId: capability('changed') }, rollbackPolicy: 'confirmThenCompensate',
    nodes: [
      { key: 'external', kind: 'external', contributionId: capability('outside') },
      ...(review ? [{ key: 'review', kind: 'workspace' as const, contributionId: capability('review') }] : []),
      { key: 'write', kind: 'command', contributionId: capability('write') },
      ...(independent ? [{ key: 'independent', kind: 'command' as const, contributionId: capability('read'), config: { value: 0 } }] : []),
    ],
    edges: [
      { key: 'start-external', from: 'start', to: 'external' },
      ...(review ? [{ key: 'external-review', from: 'external', to: 'review' }, { key: 'review-write', from: 'review', to: 'write' }]
        : [{ key: 'external-write', from: 'external', to: 'write' }]),
      ...(independent ? [{ key: 'start-independent', from: 'start', to: 'independent' }] : []),
    ],
    bindings: review ? [
      { from: 'nodes.external.output', to: 'nodes.review.input' },
      { from: 'nodes.review.output', to: 'nodes.write.input' },
    ] : [{ from: 'nodes.external.output', to: 'nodes.write.input' }],
  }
}

async function fixture(test: TestContext, handler: W.WorkflowExternalHandler = pending, path?: string) {
  const directory = await mkdtemp(join(tmpdir(), 'workflow-externals-'))
  const errors: unknown[] = [], writes: W.WorkflowFields[] = [], reads: W.WorkflowFields[] = []
  const runtime = new WorkflowRuntime({ databasePath: path ?? join(directory, 'workflow.sqlite'), eventBatchSize: 10,
    maxEventAttempts: 2, diagnosticTextChars: 400, diagnosticArrayItems: 20 }, () => {}, error => errors.push(error))
  test.onTestFinished(async () => { await runtime.close(); await rm(directory, { recursive: true, force: true }) })
  await runtime.open()
  const contribution: W.WorkflowProvider = {
    namespace: 'test', events: { changed: { payloadSchema: empty } },
    externals: { outside: { ...external, ...handler } },
    commands: {
      write: { inputSchema: fields, outputSchema: fields, compensate: capability('undo'), execute: async (input) => {
        writes.push(input)
        return { status: 'applied', resource: { uri: 'test://item/one', revision: '1' }, output: input }
      } },
      undo: { inputSchema: { type: 'object' }, execute: async () => ({ status: 'applied' }) },
      read: { inputSchema: fields, readOnly: true, execute: async (input) => {
        reads.push(input)
        return { status: 'applied', output: input }
      } },
    },
    workspaces: { review: { inputSchema: fields, producesCommand: capability('write') } },
  }
  const dispose = runtime.register(contribution)
  async function publish(value = graph()) {
    const created = await runtime.definitions.create({ title: 'External work', graph: value })
    if (created.status !== 'updated') throw new Error(JSON.stringify(created))
    const published = await runtime.definitions.publish(created.value.id, created.value.revision)
    if (published.status !== 'updated') throw new Error(JSON.stringify(published))
    await runtime.definitions.associate({ owner, definitionId: created.value.id, expectedRevision: null,
      versionPolicy: 'latest_published', pinnedVersion: null, enabled: true })
    return published.value
  }
  async function trigger(id = 'first') {
    const event = await runtime.emit({ id: brandString<W.WorkflowEventId>(id), type: capability('changed'), payload: {}, owners: [owner] })
    await runtime.recover()
    const plan = (await runtime.snapshot()).plans.find(row => row.origin.kind === 'event' && row.origin.triggerEventId === event.id)
    if (!plan) throw new Error('Expected the admitted event plan')
    return plan
  }
  return { runtime, path: runtime.config.databasePath, writes, reads, errors, publish, trigger, dispose, contribution }
}

it('releases unrelated work while external admission waits, then reviews its result without a Session', async (test) => {
  const entered = Promise.withResolvers<undefined>(), release = Promise.withResolvers<undefined>()
  const f = await fixture(test, { submit: async () => {
    entered.resolve(undefined)
    await release.promise
    return { reference: 'operation:one' }
  },
  observe: async () => ({ status: 'completed', output: { value: 3 } }) })
  try {
    await f.publish(graph(true, true))
    const plan = await f.trigger()
    await entered.promise
    expect(f.reads).toEqual([{ value: 0 }])
    expect((await f.runtime.snapshot()).plans.find(row => row.id === plan.id)?.status).toBe('waiting_external')
    expect(f.writes).toEqual([])
    release.resolve(undefined)
    await expect.poll(async () => (await f.runtime.snapshot()).workspaces.length).toBe(1)
    const workspace = (await f.runtime.snapshot()).workspaces[0]!
    expect(workspace.state).toEqual({ value: 3 })
    expect(f.writes).toEqual([])
    expect(await f.runtime.instances.confirm(workspace.id, workspace.revision, workspace.state)).toMatchObject({ status: 'applied' })
    expect(f.writes).toEqual([{ value: 3 }])
    expect((await f.runtime.snapshot()).plans[0]?.status).toBe('completed')
  } finally { release.resolve(undefined) }
})

it('observes an accepted reference after restart without submitting another operation', async (test) => {
  const keys: W.WorkflowCommandKey[] = []
  const f = await fixture(test, { ...pending, submit: async (_input, context) => {
    keys.push(context.idempotencyKey)
    return { reference: 'operation:one' }
  } })
  const version = await f.publish()
  await f.trigger()
  await expect.poll(async () => (await f.runtime.snapshot()).nodes.find(node => node.nodeKey === 'external')?.externalReference)
    .toBe('operation:one')
  const frozen = JSON.stringify(version)
  await f.runtime.close()
  const reopened = await fixture(test, {
    submit: async () => { throw new Error('Must retain the accepted external reference') },
    observe: async reference => ({ status: 'completed', output: { value: reference === 'operation:one' ? 7 : 0 } }),
  }, f.path)
  await reopened.runtime.recover()
  await expect.poll(async () => (await reopened.runtime.snapshot()).plans[0]?.status).toBe('completed')
  expect(keys).toHaveLength(1)
  expect(reopened.writes).toEqual([{ value: 7 }])
  const storedVersion = await reopened.runtime.db.transaction(tx => tx.get('version',
    JSON.stringify([version.definitionId, version.version])))
  expect(JSON.stringify(storedVersion)).toBe(frozen)
})

it('reuses the original exact request after a lost submission response', async (test) => {
  const calls: W.WorkflowCommandKey[] = []
  let acknowledged = false
  const f = await fixture(test, { submit: async (_input, context) => {
    calls.push(context.idempotencyKey)
    if (!acknowledged) throw new Error('Acknowledgment was lost after durable admission')
    return { reference: 'operation:one' }
  }, observe: async () => ({ status: 'completed', output: { value: 1 } }) })
  await f.publish()
  await f.trigger()
  await expect.poll(async () => (await f.runtime.snapshot()).plans[0]?.status).toBe('result_unknown')
  acknowledged = true
  await f.runtime.recover()
  await expect.poll(async () => (await f.runtime.snapshot()).plans[0]?.status).toBe('completed')
  expect(new Set(calls).size).toBe(1)
  expect(f.writes).toEqual([{ value: 1 }])
})

it('retains an unknown operation reference and validates output before releasing a dependent command', async (test) => {
  let observation: W.WorkflowExternalObservation = { status: 'unknown', reason: 'Authorization changed during launch' }
  let submits = 0
  const f = await fixture(test, {
    submit: async () => { submits++; return { reference: 'operation:one' } }, observe: async () => observation,
  })
  await f.publish()
  await f.trigger()
  await expect.poll(async () => (await f.runtime.snapshot()).plans[0]?.status).toBe('result_unknown')
  observation = { status: 'completed', output: { value: 'not a number' } }
  await f.runtime.recover()
  await expect.poll(async () => (await f.runtime.snapshot()).plans[0]?.status).toBe('partial')
  expect(f.writes).toEqual([])
  expect(submits).toBe(1)
  const node = (await f.runtime.snapshot()).nodes.find(value => value.nodeKey === 'external')!
  expect(node.externalReference).toBe('operation:one')
  expect(node.outputIssues.length).toBeGreaterThan(0)
  observation = { status: 'completed', output: { value: 5 } }
  await f.runtime.recover()
  await expect.poll(async () => (await f.runtime.snapshot()).plans[0]?.status).toBe('completed')
  expect(f.writes).toEqual([{ value: 5 }])
  expect(submits).toBe(1)
})

it('does not submit with changed capability metadata and resumes when the pinned provider returns', async (test) => {
  const f = await fixture(test)
  await f.publish()
  await f.dispose()
  let submissions = 0
  const removeChanged = f.runtime.register({ ...f.contribution, externals: { outside: { ...pending, ...external,
    inputSchema: fields, submit: async () => { submissions++; return { reference: 'changed' } } } } })
  await f.trigger()
  await expect.poll(async () => (await f.runtime.snapshot()).plans[0]?.status).toBe('blocked_plugin')
  expect(submissions).toBe(0)
  await removeChanged()
  f.runtime.register({ ...f.contribution, externals: { outside: { ...external,
    submit: async () => { submissions++; return { reference: 'restored' } },
    observe: async () => ({ status: 'completed', output: { value: 2 } }),
  } } })
  await f.runtime.recover()
  await expect.poll(async () => (await f.runtime.snapshot()).plans[0]?.status).toBe('completed')
  expect(submissions).toBe(1)
})

it('drains a provider observation on removal and discards its late completed result', async () => {
  const registry = new WorkflowRegistry(() => {}),
    entered = Promise.withResolvers<undefined>(), release = Promise.withResolvers<undefined>()
  let signal: AbortSignal | undefined
  const dispose = registry.register({ namespace: 'test', externals: { outside: { ...external, ...pending,
    observe: async (_reference, lifetime) => { signal = lifetime; entered.resolve(undefined); await release.promise
      return { status: 'completed', output: { value: 8 } } },
  } } })
  try {
    const reading = registry.invokeExternal(capability('outside'), external, new AbortController().signal, 'observe',
      (handler, lifetime) => handler.observe('operation:one', lifetime))
    await entered.promise
    const disposed = dispose()
    expect(signal?.aborted).toBe(true)
    release.resolve(undefined)
    expect(await reading).toEqual({ available: false, reason: 'pluginDisabled' })
    await disposed
    expect(registry.snapshot().externals).toBeUndefined()
  } finally { release.resolve(undefined); await dispose() }
})

it('retains version-one graphs, exposes external output fields and refuses compensatable resource bindings', async (test) => {
  const f = await fixture(test)
  const value = graph(true)
  expect(graphSchema.parse(value).schemaVersion).toBe(1)
  const legacy = graphSchema.extend({ nodes: graphSchema.shape.nodes.element.extend({
    kind: graphSchema.shape.nodes.element.shape.kind.exclude(['external']),
  }).array() })
  expect(legacy.safeParse(value).success).toBe(false)
  const catalog = f.runtime.registry.catalog()
  expect(workflowInputSources(value, 'review', 'value', catalog)).toContain('nodes.external.output.value')
  expect(workflowSourceField(value, 'nodes.external.resource.uri', catalog)).toBeNull()
})

it('upgrades generation six without rewriting frozen graphs, nodes, events or pins', async (test) => {
  const f = await fixture(test)
  await f.publish({ ...graph(),
    nodes: [{ key: 'read', kind: 'command', contributionId: capability('read'), config: { value: 1 } }],
    edges: [{ key: 'start-read', from: 'start', to: 'read' }], bindings: [],
  })
  await f.trigger()
  await f.runtime.close()
  const old = new DatabaseSync(f.path)
  const tables = ['definition', 'version', 'plan', 'node', 'event', 'attempt']
  const before = tables.map(table => old.prepare(`SELECT key,value FROM workflow_${table} ORDER BY rowid`).all())
  expect(JSON.stringify(before[1])).not.toContain('externals')
  old.exec('PRAGMA user_version = 6')
  old.close()
  const reopened = await fixture(test, pending, f.path)
  await reopened.runtime.close()
  const check = new DatabaseSync(f.path)
  try {
    expect(check.prepare('PRAGMA user_version').get()?.user_version).toBe(7)
    expect(tables.map(table => check.prepare(`SELECT key,value FROM workflow_${table} ORDER BY rowid`).all())).toEqual(before)
  } finally { check.close() }
})

it('reads committed events in admission order with independent durable cursors and a high-water mark', async (test) => {
  const directory = await mkdtemp(join(tmpdir(), 'workflow-event-feed-')), ctx = new Context()
  const path = join(directory, 'workflow.sqlite')
  test.onTestFinished(async () => { await ctx.fiber.dispose(); await rm(directory, { recursive: true, force: true }) })
  await ctx.plugin(Workflow, { databasePath: path, eventBatchSize: 2, maxEventAttempts: 2, diagnosticTextChars: 400,
    diagnosticArrayItems: 20, resourcePageSize: 10, notificationRetryDelayMs: 1000 })
  ctx.effect(() => ctx.trueNorthWorkflow.registerProvider({ namespace: 'test', events: { changed: { payloadSchema: empty } } }))
  const event = (id: string, occurredAt: string): W.WorkflowEventInput => ({ id: brandString<W.WorkflowEventId>(id),
    type: capability('changed'), payload: {}, owners: [], occurredAt })
  await ctx.trueNorthWorkflow.emit(event('first', '2026-12-01T12:00:00.000Z'))
  await ctx.trueNorthWorkflow.emit(event('second', '2026-12-01T11:00:00.000Z'))
  const first = await ctx.trueNorthWorkflow.committedEvents({ limit: 1 })
  expect(first.events.map(row => row.event.id)).toEqual(['first'])
  expect(first.headCursor).not.toBe(first.nextCursor)
  expect(await ctx.trueNorthWorkflow.committedEvents({ limit: 1 })).toEqual(first)
  const second = await ctx.trueNorthWorkflow.committedEvents({ after: first.nextCursor, limit: 2 })
  expect(second.events.map(row => row.event.id)).toEqual(['second'])
  expect(second.nextCursor).toBe(first.headCursor)
  expect((await ctx.trueNorthWorkflow.committedEvents({ after: second.nextCursor, limit: 1 })).events).toEqual([])
  await ctx.trueNorthWorkflow.emit(event('second', '2026-12-01T11:00:00.000Z'))
  expect((await ctx.trueNorthWorkflow.committedEvents({ limit: 2 })).events).toHaveLength(2)
  await expect(ctx.trueNorthWorkflow.emit({ ...event('first', '2026-12-01T12:00:00.000Z'), payload: { changed: true } }))
    .rejects.toMatchObject({ code: 'business-workflow/invalid-input' })
  for (const request of [{ limit: 0 }, { limit: 3 }, { limit: 1, after: brandString<W.WorkflowEventCursor>('bad') }])
    expect(() => ctx.trueNorthWorkflow.committedEvents(request)).toThrow()
})

it('admits an exact published automation run without creating an event or bypassing native confirmation', async (test) => {
  const f = await fixture(test)
  const selected: W.WorkflowDefinitionGraph = { ...graph(true),
    nodes: [
      { key: 'review', kind: 'workspace', contributionId: capability('review'), config: { value: 4 } },
      { key: 'write', kind: 'command', contributionId: capability('write') },
    ],
    edges: [{ key: 'start-review', from: 'start', to: 'review' }, { key: 'review-write', from: 'review', to: 'write' }],
    bindings: [{ from: 'nodes.review.output', to: 'nodes.write.input' }],
  }
  const version = await f.publish(selected)
  const request: W.WorkflowPublishedStart = { requestId: brandString<W.WorkflowCommandKey>('automation:first'),
    definitionId: version.definitionId, definitionVersion: version.version, payload: {},
    source: { operationId: brandString<W.WorkflowAutomationOperationId>('operation:first') } }
  const plan = await f.runtime.startPublished(request)
  await f.runtime.recover()
  let snapshot = await f.runtime.snapshot()
  expect(snapshot.events).toEqual([])
  expect(snapshot.plans[0]?.origin).toMatchObject({ kind: 'automation', requestId: request.requestId,
    operationId: request.source.operationId })
  expect(snapshot.plans[0]?.status).toBe('awaiting_interaction')
  expect(snapshot.plans[0]?.graph).toEqual(version.graph)
  expect(snapshot.plans[0]?.pins).toEqual(version.pins)
  expect(f.writes).toEqual([])
  expect(await f.runtime.instances.detach(plan.id, snapshot.plans[0]!.revision)).toMatchObject({ status: 'rejected' })
  const definition = snapshot.definitions.find(row => row.id === version.definitionId)!
  const edited = await f.runtime.definitions.save(definition.id, definition.revision, {
    graph: { ...selected, nodes: selected.nodes.map(node => node.key === 'review' ? { ...node, config: { value: 99 } } : node) },
  })
  if (edited.status !== 'updated') throw new Error(JSON.stringify(edited))
  await f.runtime.definitions.publish(edited.value.id, edited.value.revision)
  const workspace = snapshot.workspaces[0]!
  expect(workspace.state).toEqual({ value: 4 })
  await f.runtime.instances.confirm(workspace.id, workspace.revision, workspace.state)
  expect(f.writes).toEqual([{ value: 4 }])
  await f.runtime.close()
  const reopened = await fixture(test, pending, f.path)
  const replay = await reopened.runtime.startPublished(request)
  expect(replay.id).toBe(plan.id)
  expect(replay.status).toBe('completed')
  expect(replay.graph).toEqual(version.graph)
  snapshot = await reopened.runtime.snapshot()
  expect(snapshot.plans).toHaveLength(1)
  expect(snapshot.events).toEqual([])
  for (const changed of [
    { ...request, payload: { value: 1 } }, { ...request, definitionVersion: 2 },
    { ...request, source: { operationId: brandString<W.WorkflowAutomationOperationId>('operation:other') } },
  ]) await expect(reopened.runtime.startPublished(changed)).rejects.toMatchObject({ code: 'business-workflow/invalid-input' })
  await expect(reopened.runtime.startPublished({ ...request,
    requestId: brandString<W.WorkflowCommandKey>('automation:invalid'), payload: { invalid: true } }))
    .rejects.toMatchObject({ code: 'business-workflow/invalid-input' })
  expect((await reopened.runtime.snapshot()).plans).toHaveLength(1)
})
