/** Real SQLite workflow races, exact restart receipts and revision-checked compensation. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { brandString } from '@deepseek-ai/dsh-brand'
import { DataSource } from 'typeorm'
import { expect, it, type TestContext } from 'vitest'
import { WorkflowRuntime } from '../src/runtime.ts'
import { nodeCommandKey } from '../src/identity.ts'
import { workflowInputSources } from '../src/fields.ts'
import type * as T from '../src/types.ts'

const capability = (id: string) => brandString<T.WorkflowContributionId>(`test.${id}`)
const owner: T.WorkflowResourceOwner = {
  namespace: 'test',
  kind: 'item',
  id: brandString<T.WorkflowOwnerResourceId>('owner'),
}
const fields: T.JsonSchemaObject = {
  type: 'object',
  properties: { value: { type: 'number' } },
  required: ['value'],
  additionalProperties: false,
}
const inverseFields: T.JsonSchemaObject = {
  type: 'object',
  properties: { uri: { type: 'string' }, expectedRevision: { type: 'string' } },
  required: ['uri', 'expectedRevision'],
  additionalProperties: false,
}
const receipt = (value = 1): T.WorkflowCommandResult => ({
  status: 'applied',
  resource: { uri: 'test://item/1', revision: '1' },
  output: { value },
})

function provider(
  execute: T.WorkflowCommandHandler['execute'] = async input => receipt(Number(input.value)),
  inverse: T.WorkflowCommandHandler['execute'] = async () => receipt(),
): T.WorkflowProvider {
  return {
    namespace: 'test',
    events: { changed: { payloadSchema: fields } },
    commands: {
      write: { inputSchema: fields, outputSchema: fields, compensate: capability('undo'), execute },
      undo: { inputSchema: inverseFields, execute: inverse },
      read: {
        inputSchema: fields,
        outputSchema: fields,
        readOnly: true,
        execute: async input => ({ status: 'applied', output: input }),
      },
    },
    workspaces: { review: { inputSchema: fields, producesCommand: capability('write') } },
  }
}

function graph(review = false): T.WorkflowDefinitionGraph {
  return {
    schemaVersion: 1,
    start: { eventContributionId: capability('changed') },
    rollbackPolicy: 'confirmThenCompensate',
    bindings: [],
    nodes: [
      ...(review
        ? [{ key: 'review', kind: 'workspace' as const, contributionId: capability('review'), config: { value: 1 } }]
        : []),
      { key: 'write', kind: 'command', contributionId: capability('write'), config: { value: 1 } },
    ],
    edges: review
      ? [
        { key: 'start-review', from: 'start', to: 'review' },
        { key: 'review-write', from: 'review', to: 'write' },
      ]
      : [{ key: 'start-write', from: 'start', to: 'write' }],
  }
}

async function fixture(test: TestContext, contributions = provider(), path?: string) {
  const root = await mkdtemp(join(tmpdir(), 'true-north-workflow-'))
  const reported: unknown[] = []
  const runtime = new WorkflowRuntime(
    {
      databasePath: path ?? join(root, 'workflow.sqlite'),
      eventBatchSize: 10,
      maxEventAttempts: 2,
      diagnosticTextChars: 50,
      diagnosticArrayItems: 5,
    },
    () => {},
    (error) => {
      reported.push(error)
    },
  )
  test.onTestFinished(async () => {
    await runtime.close()
    await rm(root, { recursive: true, force: true })
  })
  await runtime.open()
  const dispose = runtime.register(contributions)
  await runtime.recover()
  return { runtime, path: runtime.config.databasePath, reported, dispose }
}

async function publish(runtime: WorkflowRuntime, value = graph()) {
  const created = await runtime.definitions.create({ title: 'Reviewed flow', graph: value })
  expect(created.status).toBe('updated')
  if (created.status !== 'updated') throw new Error('Expected draft')
  const version = await runtime.definitions.publish(created.value.id, created.value.revision)
  expect(version).toMatchObject({ status: 'updated' })
  if (version.status !== 'updated') throw new Error(JSON.stringify(version))
  expect(
    await runtime.definitions.associate({
      owner,
      expectedRevision: null,
      definitionId: created.value.id,
      versionPolicy: 'latest_published',
      pinnedVersion: null,
      enabled: true,
    }),
  ).toMatchObject({ status: 'updated' })
  return created.value.id
}

async function trigger(runtime: WorkflowRuntime, id = 'event') {
  const event: T.WorkflowEventInput = {
    id: brandString<T.WorkflowEventId>(id),
    type: capability('changed'),
    owners: [owner],
    payload: { value: 1 },
  }
  await runtime.emit(event)
  await runtime.recover()
  return (await runtime.snapshot()).plans.find(
    row => row.origin.kind === 'event' && row.origin.triggerEventId === event.id,
  )!
}

it('deduplicates concurrent event delivery and freezes the published graph across draft edits', async (test) => {
  let calls = 0
  const { runtime } = await fixture(
    test,
    provider(async () => {
      calls++
      return receipt()
    }),
  )
  const id = await publish(runtime)
  const event: T.WorkflowEventInput = {
    id: brandString<T.WorkflowEventId>('same'),
    type: capability('changed'),
    owners: [owner],
    payload: { value: 1 },
  }
  await Promise.all([runtime.emit(event), runtime.emit(event)])
  await runtime.recover()
  const draft = (await runtime.snapshot()).definitions.find(row => row.id === id)!
  await runtime.definitions.save(id, draft.revision, {
    graph: {
      ...graph(),
      nodes: [{ key: 'write', kind: 'command', contributionId: capability('write'), config: { value: 9 } }],
    },
  })
  const view = await runtime.snapshot()
  expect(calls).toBe(1)
  expect(view.plans).toHaveLength(1)
  expect(view.plans[0]).toMatchObject({ status: 'completed', graph: { nodes: [{ config: { value: 1 } }] } })
  expect(await runtime.definitions.publish(id, draft.revision)).toMatchObject({ status: 'conflict' })
})

it('prefers a resource association and falls back to its parent', async (test) => {
  const calls: number[] = []
  const { runtime } = await fixture(
    test,
    provider(async (input) => {
      calls.push(Number(input.value))
      return receipt(Number(input.value))
    }),
  )
  const direct = await publish(runtime)
  const parent: T.WorkflowResourceOwner = {
    namespace: 'test',
    kind: 'group',
    id: brandString<T.WorkflowOwnerResourceId>('parent'),
  }
  const parentGraph = {
    ...graph(),
    nodes: [{ key: 'write', kind: 'command' as const, contributionId: capability('write'), config: { value: 2 } }],
  }
  const created = await runtime.definitions.create({ title: 'Parent workflow', graph: parentGraph })
  if (created.status !== 'updated') throw new Error(JSON.stringify(created))
  expect(await runtime.definitions.publish(created.value.id, created.value.revision)).toMatchObject({
    status: 'updated',
  })
  expect(
    await runtime.definitions.associate({
      owner: parent,
      expectedRevision: null,
      definitionId: created.value.id,
      versionPolicy: 'latest_published',
      pinnedVersion: null,
      enabled: true,
    }),
  ).toMatchObject({ status: 'updated' })
  for (const [id, resource] of [
    ['direct', owner],
    ['other', { ...owner, id: brandString<T.WorkflowOwnerResourceId>('other') }],
  ] as const) {
    await runtime.emit({
      id: brandString<T.WorkflowEventId>(id),
      type: capability('changed'),
      payload: { value: 1 },
      owners: [resource, parent],
    })
    await runtime.recover()
  }
  expect(calls).toEqual([1, 2])
  expect(
    (await runtime.snapshot()).plans.map(plan => (plan.origin.kind === 'event' ? plan.origin.definitionId : null)),
  ).toEqual([direct, created.value.id])
  const selected = (await runtime.snapshot()).associations.find(value => value.owner.id === owner.id)
  if (!selected) throw new Error('Expected the specific resource association')
  expect(await runtime.definitions.associate({ owner, expectedRevision: selected.revision, definitionId: direct,
    versionPolicy: 'latest_published', pinnedVersion: null, enabled: false })).toMatchObject({ status: 'updated' })
  await runtime.emit({ id: brandString<T.WorkflowEventId>('disabled-direct'), type: capability('changed'),
    payload: { value: 1 }, owners: [owner, parent] })
  await runtime.recover()
  expect(calls).toEqual([1, 2])
  expect((await runtime.snapshot()).plans).toHaveLength(2)
})

it('stops a correlated event from recursively triggering its ancestor definition', async (test) => {
  let calls = 0
  const { runtime } = await fixture(
    test,
    provider(async () => {
      calls++
      return {
        ...receipt(),
        ...(calls === 1 ? { events: [{ localId: 'changed', payload: { value: 1 }, owners: [owner] }] } : {}),
      }
    }),
  )
  await publish(runtime)
  await trigger(runtime)
  const view = await runtime.snapshot()
  expect(calls).toBe(1)
  expect(view.plans).toHaveLength(1)
  expect(view.events).toHaveLength(2)
  expect(view.events.find(event => event.correlationId !== null)?.correlationId).toBe(view.plans[0]?.id)
  expect(view.deliveryProblems).toMatchObject([{ status: 'failed', attempts: 2 }])
})

it('admits one exact confirmation under overlap and rejects forged lower-executor scope', async (test) => {
  let calls = 0
  const entered = Promise.withResolvers<undefined>(),
    release = Promise.withResolvers<undefined>()
  const { runtime } = await fixture(
    test,
    provider(async (input) => {
      calls++
      entered.resolve(undefined)
      await release.promise
      return receipt(Number(input.value))
    }),
  )
  await publish(runtime, graph(true))
  const plan = await trigger(runtime)
  const workspace = (await runtime.snapshot()).workspaces[0]!
  expect(
    await runtime.attempts.run({
      commandId: capability('write'),
      input: { value: 8 },
      idempotencyKey: nodeCommandKey(plan.id, 'write'),
      planId: plan.id,
      nodeKey: 'write',
      workspaceId: workspace.id,
    }),
  ).toMatchObject({ status: 'rejected', code: 'policy' })
  const first = runtime.instances.confirm(workspace.id, workspace.revision, { value: 4 })
  try {
    await entered.promise
    const duplicate = runtime.instances.confirm(workspace.id, workspace.revision, { value: 4 })
    expect(await runtime.instances.confirm(workspace.id, workspace.revision, { value: 5 })).toMatchObject({
      status: 'unconfirmed',
    })
    expect(await runtime.instances.saveWorkspace(workspace.id, workspace.revision, { value: 5 })).toMatchObject({
      status: 'conflict',
    })
    release.resolve(undefined)
    expect(
      (await Promise.all([first, duplicate])).every(result => result.status === 'applied' || result.status === 'noop'),
    ).toBe(true)
  } finally {
    release.resolve(undefined)
    await first
  }
  expect(calls).toBe(1)
  expect((await runtime.snapshot()).plans[0]?.status).toBe('completed')
  expect(await runtime.instances.confirm(workspace.id, workspace.revision, { value: 4 })).toMatchObject({
    status: 'noop',
  })
})

it('retains unknown input and identity after restart, then reconciles the domain receipt', async (test) => {
  const seen: { key: string; value: unknown }[] = []
  const domain = new Map<string, T.WorkflowCommandResult>()
  let uncertain = true
  const contributions = provider(async (input, context) => {
    seen.push({ key: context.idempotencyKey, value: input.value })
    if (domain.has(context.idempotencyKey))
      return { ...domain.get(context.idempotencyKey)!, status: 'noop', reason: 'idempotentReplay' }
    const value = receipt(Number(input.value))
    domain.set(context.idempotencyKey, value)
    if (uncertain) return { status: 'unconfirmed', reason: 'execution' }
    return value
  })
  const first = await fixture(test, contributions)
  await publish(first.runtime, graph(true))
  await trigger(first.runtime)
  const workspace = (await first.runtime.snapshot()).workspaces[0]!
  expect(await first.runtime.instances.confirm(workspace.id, workspace.revision, { value: 7 })).toMatchObject({
    status: 'unconfirmed',
  })
  expect((await first.runtime.snapshot()).workspaces[0]).toMatchObject({
    status: 'confirming',
    submittedInput: { value: 7 },
  })
  await first.runtime.close()
  uncertain = false
  const second = await fixture(test, contributions, first.path)
  const view = await second.runtime.snapshot()
  expect(view.plans[0]?.status).toBe('completed')
  expect(view.workspaces[0]?.status).toBe('adopted')
  expect(new Set(seen.map(row => row.key)).size).toBe(1)
  expect(seen.map(row => row.value)).toEqual([7, 7])
  expect(domain.size).toBe(1)
})

it('keeps uncertain confirmation frozen when an exact retry reports an idempotency collision', async (test) => {
  let phase: 'unknown' | 'collision' | 'receipt' = 'unknown'
  const seen: { key: string; input: T.WorkflowFields }[] = []
  const { runtime } = await fixture(
    test,
    provider(async (input, context) => {
      seen.push({ key: context.idempotencyKey, input })
      if (phase === 'unknown') return { status: 'unconfirmed', reason: 'execution' }
      if (phase === 'collision')
        return { status: 'rejected', code: 'idempotencyCollision', reason: 'Receipt input differs' }
      return receipt(Number(input.value))
    }),
  )
  await publish(runtime, graph(true))
  await trigger(runtime)
  const workspace = (await runtime.snapshot()).workspaces[0]!
  expect(await runtime.instances.confirm(workspace.id, workspace.revision, { value: 7 })).toMatchObject({
    status: 'unconfirmed',
  })
  phase = 'collision'
  await runtime.recover()
  const frozen = (await runtime.snapshot()).workspaces[0]!
  expect(frozen).toMatchObject({ status: 'confirming', submittedInput: { value: 7 } })
  expect(await runtime.instances.saveWorkspace(frozen.id, frozen.revision, { value: 8 })).toMatchObject({
    status: 'conflict',
  })
  expect(await runtime.instances.confirm(frozen.id, frozen.revision, { value: 8 })).toMatchObject({
    status: 'unconfirmed',
  })
  expect(await runtime.db.transaction(tx => tx.get('attempt', frozen.adoptKey))).toMatchObject({
    status: 'running',
    input: { value: 7 },
    result: null,
  })
  phase = 'receipt'
  await runtime.recover()
  expect((await runtime.snapshot()).workspaces[0]?.status).toBe('adopted')
  expect((await runtime.snapshot()).plans[0]?.status).toBe('completed')
  expect(new Set(seen.map(value => value.key)).size).toBe(1)
  expect(seen.every(value => value.input.value === 7)).toBe(true)
})

it('pauses a compensation conflict until the user explicitly selects the current revision', async (test) => {
  const undone: string[] = []
  let conflict = true
  const { runtime } = await fixture(
    test,
    provider(undefined, async (input) => {
      undone.push(input.expectedRevision as string)
      return conflict
        ? {
          status: 'conflict',
          reason: 'Resource changed',
          expectedRevision: '1',
          actualRevision: '2',
          resource: { uri: input.uri as string, revision: '2' },
        }
        : receipt()
    }),
  )
  await publish(runtime)
  const plan = await trigger(runtime)
  expect(await runtime.instances.rollback(plan.id, false, plan.revision)).toMatchObject({
    status: 'rejected',
    code: 'policy',
  })
  expect(await runtime.instances.rollback(plan.id, true, plan.revision)).toMatchObject({ status: 'conflict' })
  expect(await runtime.instances.rollback(plan.id, true)).toMatchObject({ status: 'rejected' })
  expect((await runtime.snapshot()).plans[0]?.status).toBe('conflict')
  let ticket = (await runtime.snapshot()).tickets.find(row => row.status === 'open')!
  expect(ticket).toMatchObject({ phase: 'compensation', allowedActions: ['cancelPlan', 'retryWithRevision'] })
  expect(
    await runtime.instances.resolve({ ticketId: ticket.id, revision: ticket.revision, action: 'cancelPlan' }),
  ).toMatchObject({ status: 'applied' })
  await runtime.recover()
  const cancelled = (await runtime.snapshot()).plans[0]!
  expect(cancelled.status).toBe('cancelled')
  expect(await runtime.instances.rollback(plan.id, true)).toMatchObject({ status: 'conflict' })
  expect(await runtime.instances.rollback(plan.id, true, cancelled.revision)).toMatchObject({ status: 'conflict' })
  ticket = (await runtime.snapshot()).tickets.find(row => row.status === 'open')!
  conflict = false
  expect(
    await runtime.instances.resolve({
      ticketId: ticket.id,
      revision: ticket.revision,
      action: 'retryWithRevision',
      expectedRevision: '2',
    }),
  ).toMatchObject({ status: 'applied' })
  expect(undone).toEqual(['1', '1', '2'])
  expect((await runtime.snapshot()).plans[0]?.status).toBe('rolled_back')
})

it('keeps a committed effect compensatable when its output violates the frozen schema', async (test) => {
  let undone = 0
  const { runtime } = await fixture(
    test,
    provider(
      async () => ({
        status: 'applied',
        resource: { uri: 'test://item/1', revision: '1' },
        output: { value: 'invalid' },
      }),
      async () => {
        undone++
        return receipt()
      },
    ),
  )
  await publish(runtime)
  const plan = await trigger(runtime)
  expect(plan.status).toBe('partial')
  expect((await runtime.snapshot()).nodes[0]).toMatchObject({
    status: 'applied',
    resource: { uri: 'test://item/1', revision: '1' },
  })
  expect(await runtime.instances.rollback(plan.id, true, plan.revision)).toMatchObject({ status: 'applied' })
  expect(undone).toBe(1)
})

it('resumes a temporarily missing provider without busy-looping or changing the original input', async (test) => {
  let calls = 0
  const contributions = provider(async (input) => {
    calls++
    return receipt(Number(input.value))
  })
  const { runtime, dispose } = await fixture(test, contributions)
  await publish(runtime)
  await dispose()
  const removeEvents = runtime.register({ namespace: 'test', events: contributions.events! })
  const plan = await trigger(runtime)
  expect(plan.status).toBe('blocked_plugin')
  expect(calls).toBe(0)
  await removeEvents()
  runtime.register(contributions)
  await runtime.recover()
  expect((await runtime.snapshot()).plans[0]?.status).toBe('completed')
  expect(calls).toBe(1)
})

it('drains admitted provider work during unload and prevents subsequent invocation', async (test) => {
  const entered = Promise.withResolvers<undefined>(),
    release = Promise.withResolvers<undefined>()
  let calls = 0
  const { runtime, dispose } = await fixture(
    test,
    provider(async () => {
      calls++
      entered.resolve(undefined)
      await release.promise
      return receipt()
    }),
  )
  const running = runtime.attempts.run({
    commandId: capability('write'),
    input: { value: 1 },
    idempotencyKey: brandString<T.WorkflowCommandKey>('ordinary'),
  })
  let disposed = false
  try {
    await entered.promise
    const draining = dispose().then(() => {
      disposed = true
    })
    expect(
      await runtime.attempts.run({
        commandId: capability('write'),
        input: { value: 1 },
        idempotencyKey: brandString<T.WorkflowCommandKey>('after-unload'),
      }),
    ).toMatchObject({ status: 'unavailable' })
    expect(disposed).toBe(false)
    release.resolve(undefined)
    await Promise.all([running, draining])
  } finally {
    release.resolve(undefined)
    await running
  }
  expect(disposed).toBe(true)
  expect(calls).toBe(1)
})

it('releases a diamond join exactly once after both predecessors commit', async (test) => {
  const inputs: T.WorkflowFields[] = []
  const contributions = provider()
  contributions.commands!.join = {
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: { left: { type: 'number' }, right: { type: 'number' } },
      required: ['left', 'right'],
      additionalProperties: false,
    },
    execute: async (input) => {
      inputs.push(input)
      return { status: 'applied', output: input }
    },
  }
  const { runtime } = await fixture(test, contributions)
  const value: T.WorkflowDefinitionGraph = {
    ...graph(),
    nodes: [
      { key: 'a', kind: 'command', contributionId: capability('read'), config: { value: 2 } },
      { key: 'b', kind: 'command', contributionId: capability('read'), config: { value: 3 } },
      { key: 'join', kind: 'command', contributionId: capability('join') },
    ],
    edges: [
      { key: 'sa', from: 'start', to: 'a' },
      { key: 'sb', from: 'start', to: 'b' },
      { key: 'aj', from: 'a', to: 'join' },
      { key: 'bj', from: 'b', to: 'join' },
    ],
    bindings: [
      { from: 'nodes.a.output.value', to: 'nodes.join.input.left' },
      { from: 'nodes.b.output.value', to: 'nodes.join.input.right' },
    ],
  }
  await publish(runtime, value)
  const plan = await trigger(runtime)
  await Promise.all([runtime.instances.drive(plan.id), runtime.instances.drive(plan.id)])
  expect(inputs).toEqual([{ left: 2, right: 3 }])
  expect((await runtime.snapshot()).plans[0]?.status).toBe('completed')
})

it('checks the frozen confirmation schema before any command execution and permits a corrected draft', async (test) => {
  let calls = 0
  const contributions = provider(async () => {
    calls++
    return receipt()
  })
  contributions.workspaces!.review!.inputSchema = { ...fields, properties: { value: { type: 'number', maximum: 5 } } }
  const { runtime } = await fixture(test, contributions)
  await publish(runtime, graph(true))
  await trigger(runtime)
  const workspace = (await runtime.snapshot()).workspaces[0]!
  expect(await runtime.instances.confirm(workspace.id, workspace.revision, { value: 9 })).toMatchObject({
    status: 'rejected',
    code: 'validation',
  })
  expect(calls).toBe(0)
  expect((await runtime.snapshot()).workspaces[0]).toMatchObject({ status: 'pending', revision: workspace.revision })
  expect(await runtime.instances.confirm(workspace.id, workspace.revision, { value: 4 })).toMatchObject({
    status: 'applied',
  })
  expect(calls).toBe(1)
})

it('does not release dependent work when an admitted sibling settles after a conflict', async (test) => {
  const entered = Promise.withResolvers<undefined>(),
    release = Promise.withResolvers<undefined>()
  const calls: number[] = []
  const contributions = provider()
  contributions.commands!.read!.execute = async (input) => {
    calls.push(Number(input.value))
    if (input.value === 1) {
      entered.resolve(undefined)
      await release.promise
      return receipt()
    }
    if (input.value === 2) return { status: 'conflict', reason: 'Changed', actualRevision: '2' }
    return receipt()
  }
  const { runtime } = await fixture(test, contributions)
  const value: T.WorkflowDefinitionGraph = {
    ...graph(),
    nodes: [
      { key: 'a', kind: 'command', contributionId: capability('read'), config: { value: 1 } },
      { key: 'b', kind: 'command', contributionId: capability('read'), config: { value: 2 } },
      { key: 'join', kind: 'command', contributionId: capability('read'), config: { value: 3 } },
    ],
    edges: [
      { key: 'sa', from: 'start', to: 'a' },
      { key: 'sb', from: 'start', to: 'b' },
      { key: 'aj', from: 'a', to: 'join' },
      { key: 'bj', from: 'b', to: 'join' },
    ],
  }
  await publish(runtime, value)
  await runtime.emit({
    id: brandString<T.WorkflowEventId>('overlap'),
    type: capability('changed'),
    owners: [owner],
    payload: { value: 1 },
  })
  try {
    await entered.promise
    const plan = (await runtime.snapshot()).plans[0]!
    await runtime.instances.drive(plan.id)
    expect((await runtime.snapshot()).plans[0]?.status).toBe('conflict')
  } finally {
    release.resolve(undefined)
    await runtime.recover()
  }
  const view = await runtime.snapshot()
  expect(view.plans[0]?.status).toBe('conflict')
  expect(view.nodes.find(row => row.nodeKey === 'join')?.status).toBe('pending')
  expect(calls).toEqual([1, 2])
  const ticket = view.tickets.find(row => row.status === 'open')!
  expect(
    await runtime.instances.resolve({ ticketId: ticket.id, revision: ticket.revision, action: 'skipEdge' }),
  ).toMatchObject({ status: 'applied' })
  expect((await runtime.snapshot()).nodes.find(row => row.nodeKey === 'join')?.status).toBe('skipped')
})

it('does not accept a resource revision that changed after the conflict was reviewed', async (test) => {
  const contributions = provider(async () => ({
    status: 'conflict',
    reason: 'Changed',
    actualRevision: '2',
    resource: { uri: 'test://item/1', revision: '2' },
  }))
  let revision = '3'
  contributions.commands!.write!.readCurrent = async () => ({
    resource: { uri: 'test://item/1', revision },
    output: { value: 3 },
  })
  const { runtime } = await fixture(test, contributions)
  await publish(runtime)
  await trigger(runtime)
  const ticket = (await runtime.snapshot()).tickets[0]!
  expect(
    await runtime.instances.resolve({ ticketId: ticket.id, revision: ticket.revision, action: 'acceptCurrent' }),
  ).toMatchObject({ status: 'conflict', expectedRevision: '2', actualRevision: '3' })
  expect((await runtime.snapshot()).tickets[0]?.status).toBe('open')
  revision = '2'
  expect(
    await runtime.instances.resolve({ ticketId: ticket.id, revision: ticket.revision, action: 'acceptCurrent' }),
  ).toMatchObject({ status: 'applied' })
  expect((await runtime.snapshot()).plans[0]?.status).toBe('completed')
})

it('refuses malformed durable records before admitting recovery', async (test) => {
  const first = await fixture(test)
  await publish(first.runtime)
  await first.runtime.close()
  const source = new DataSource({ type: 'sqlite', database: first.path, entities: [], synchronize: false })
  await source.initialize()
  try {
    await source.query("UPDATE workflow_definition SET value = json_set(value, '$.revision', 'corrupt')")
  } finally {
    await source.destroy()
  }
  const runtime = new WorkflowRuntime(
    { ...first.runtime.config },
    () => {},
    () => {},
  )
  try {
    await expect(runtime.open()).rejects.toMatchObject({ code: 'business-workflow/history-invalid' })
  } finally {
    await runtime.close()
  }
})

it('publishes an untouched template when its missing provider arrives, without replacing edited drafts', async (test) => {
  const contributions = provider()
  contributions.templates = { default: { graph: graph(), nameKey: 'Default flow' } }
  const { runtime, dispose } = await fixture(test, { ...contributions, commands: {} })
  expect((await runtime.snapshot()).definitions[0]).toMatchObject({
    status: 'draft',
    revision: 1,
    currentVersion: null,
  })
  await dispose()
  runtime.register(contributions)
  await runtime.recover()
  const value = (await runtime.snapshot()).definitions[0]!
  expect(value).toMatchObject({ status: 'published', revision: 2, currentVersion: 1 })
  await runtime.definitions.save(value.id, value.revision, {
    title: 'My flow',
    graph: {
      ...graph(),
      nodes: [{ key: 'write', kind: 'command', contributionId: capability('write'), config: { value: 3 } }],
    },
  })
  await runtime.recover()
  expect((await runtime.snapshot()).definitions).toMatchObject([
    { title: 'My flow', status: 'draft', currentVersion: 1 },
  ])
})

it('compensates committed writes in reverse dependency order and replays a completed rollback', async (test) => {
  const inverses: string[] = []
  const { runtime } = await fixture(
    test,
    provider(
      async input => ({
        status: 'applied',
        resource: { uri: `test://item/${Number(input.value)}`, revision: '1' },
        output: input,
      }),
      async (input) => {
        inverses.push(input.uri as string)
        return receipt()
      },
    ),
  )
  const value: T.WorkflowDefinitionGraph = {
    ...graph(),
    nodes: [
      { key: 'a', kind: 'command', contributionId: capability('write'), config: { value: 1 } },
      { key: 'b', kind: 'command', contributionId: capability('write'), config: { value: 2 } },
    ],
    edges: [
      { key: 'sa', from: 'start', to: 'a' },
      { key: 'ab', from: 'a', to: 'b' },
    ],
  }
  await publish(runtime, value)
  const plan = await trigger(runtime)
  expect(await runtime.instances.rollback(plan.id, true, plan.revision)).toMatchObject({ status: 'applied' })
  expect(await runtime.instances.rollback(plan.id, true, plan.revision)).toMatchObject({ status: 'noop' })
  expect(inverses).toEqual(['test://item/2', 'test://item/1'])
  expect((await runtime.snapshot()).nodes.every(row => row.status === 'compensated')).toBe(true)
})

it('replays the same caller-owned draft creation identity without creating duplicate definitions', async (test) => {
  const { runtime } = await fixture(test)
  const input = { id: 'editor-create' as T.WorkflowDefinitionId, title: 'Reviewed draft', graph: graph() }
  const results = await Promise.all([runtime.definitions.create(input), runtime.definitions.create(input)])
  expect(results.map(value => value.status)).toEqual(['updated', 'updated'])
  expect((await runtime.snapshot()).definitions).toHaveLength(1)
  expect(await runtime.definitions.create({ ...input, title: 'Different content' })).toEqual({
    status: 'conflict',
    actualRevision: 1,
  })
})

it('offers only compatible predecessor fields for authoring bindings', async (test) => {
  const { runtime } = await fixture(test)
  const value: T.WorkflowDefinitionGraph = {
    ...graph(),
    nodes: [
      { key: 'write', kind: 'command', contributionId: capability('write'), config: { value: 1 } },
      { key: 'read', kind: 'command', contributionId: capability('read') },
      { key: 'future', kind: 'command', contributionId: capability('read'), config: { value: 2 } },
    ],
    edges: [
      { key: 'sw', from: 'start', to: 'write' },
      { key: 'wr', from: 'write', to: 'read' },
      { key: 'rf', from: 'read', to: 'future' },
    ],
  }
  expect(workflowInputSources(value, 'read', 'value', runtime.registry.catalog())).toEqual([
    'nodes.write.output.value',
    'event.payload.value',
  ])
  expect(workflowInputSources(value, 'read', '__proto__.value', runtime.registry.catalog())).toEqual([])
})

it('replays a completed source detachment after reopening while retaining CAS for new decisions', async (test) => {
  const f = await fixture(test)
  await publish(f.runtime)
  const plan = await trigger(f.runtime)
  expect(await f.runtime.instances.detach(plan.id, plan.revision - 1)).toMatchObject({ status: 'conflict' })
  expect(await f.runtime.instances.detach(plan.id, plan.revision)).toMatchObject({ status: 'applied' })
  await f.dispose()
  await f.runtime.close()
  const reopened = await fixture(test, provider(), f.path)
  const before = (await reopened.runtime.snapshot()).plans.find(value => value.id === plan.id)
  expect(before?.sourceDetachedAt).not.toBeNull()
  expect(await reopened.runtime.instances.detach(plan.id, plan.revision)).toEqual({
    status: 'noop',
    reason: 'alreadyApplied',
  })
  expect(await reopened.runtime.instances.detach(plan.id, before!.revision + 1)).toMatchObject({ status: 'conflict' })
  expect((await reopened.runtime.snapshot()).plans.find(value => value.id === plan.id)).toEqual(before)
})

it('upgrades generation-two event origins while retaining exact graph, node and attempt records', async (test) => {
  const f = await fixture(test)
  await publish(f.runtime)
  const plan = await trigger(f.runtime)
  if (plan.origin.kind !== 'event') throw new Error('Expected event origin')
  const { origin, ...base } = plan
  const { kind: _kind, ...selection } = origin
  const legacy = { ...base, ...selection }
  await f.dispose()
  await f.runtime.close()
  const old = new DatabaseSync(f.path)
  old.exec(
    'DROP TABLE workflow_association_review; DROP TABLE workflow_association_receipt; DROP TRIGGER workflow_plan_graph_immutable; DROP INDEX workflow_instance_unique; DROP INDEX workflow_composition_run_unique',
  )
  old.prepare('UPDATE workflow_plan SET value = ? WHERE key = ?').run(JSON.stringify(legacy), plan.id)
  old.exec(
    "CREATE UNIQUE INDEX workflow_instance_unique ON workflow_plan (json_extract(value, '$.associationId'), json_extract(value, '$.triggerEventId')); DROP INDEX IF EXISTS workflow_schedule_unique; PRAGMA user_version = 2",
  )
  old.exec(
    "CREATE TRIGGER workflow_plan_graph_immutable BEFORE UPDATE ON workflow_plan WHEN json_extract(OLD.value, '$.graph') != json_extract(NEW.value, '$.graph') OR json_extract(OLD.value, '$.pins') != json_extract(NEW.value, '$.pins') BEGIN SELECT RAISE(ABORT, 'Running workflow graphs are immutable'); END",
  )
  const nodes = old.prepare('SELECT key, value FROM workflow_node ORDER BY key').all()
  const attempts = old.prepare('SELECT key, value FROM workflow_attempt ORDER BY key').all()
  old.close()
  const restored = await fixture(test, provider(), f.path)
  expect((await restored.runtime.snapshot()).plans[0]).toEqual(plan)
  await restored.runtime.close()
  const migrated = new DatabaseSync(f.path)
  try {
    expect(migrated.prepare('PRAGMA user_version').get()?.user_version).toBe(7)
    expect(migrated.prepare('SELECT key, value FROM workflow_node ORDER BY key').all()).toEqual(nodes)
    expect(migrated.prepare('SELECT key, value FROM workflow_attempt ORDER BY key').all()).toEqual(attempts)
    expect(() =>
      migrated.prepare("UPDATE workflow_plan SET value = json_remove(value, '$.origin') WHERE key = ?").run(plan.id),
    ).toThrow('Running workflow graphs are immutable')
  } finally {
    migrated.close()
  }
})

it('refuses malformed generation-two plans without upgrading or rewriting their stored values', async (test) => {
  const f = await fixture(test)
  await publish(f.runtime)
  const plan = await trigger(f.runtime)
  if (plan.origin.kind !== 'event') throw new Error('Expected event origin')
  const { origin, ...base } = plan
  const { kind: _kind, ...selection } = origin
  const legacy = JSON.stringify({ ...base, ...selection, definitionVersion: 0 })
  await f.dispose()
  await f.runtime.close()
  const old = new DatabaseSync(f.path)
  old.exec(
    'DROP TABLE workflow_association_review; DROP TABLE workflow_association_receipt; DROP TRIGGER workflow_plan_graph_immutable',
  )
  old.prepare('UPDATE workflow_plan SET value = ? WHERE key = ?').run(legacy, plan.id)
  old.exec('DROP INDEX IF EXISTS workflow_schedule_unique; PRAGMA user_version = 2')
  old.close()
  const rejected = new WorkflowRuntime(
    f.runtime.config,
    () => {},
    () => {},
  )
  test.onTestFinished(() => rejected.close())
  await expect(rejected.open()).rejects.toMatchObject({ code: 'business-workflow/history-invalid' })
  await rejected.close()
  const unchanged = new DatabaseSync(f.path)
  try {
    expect(unchanged.prepare('PRAGMA user_version').get()?.user_version).toBe(2)
    expect(unchanged.prepare('SELECT value FROM workflow_plan WHERE key = ?').get(plan.id)?.value).toBe(legacy)
  } finally {
    unchanged.close()
  }
})

it('pins scheduled runs, rejects changed retries, and retains confirmation and restart identities', async (test) => {
  const f = await fixture(test)
  const registerTime = (runtime: WorkflowRuntime) => runtime.register({ namespace: 'schedule', events: {
    due: { payloadSchema: { type: 'object', properties: { taskId: { type: 'string' }, occurrenceId: { type: 'string' }, scheduledAt: { type: 'string' } }, required: ['taskId', 'occurrenceId', 'scheduledAt'] } },
  } })
  registerTime(f.runtime)
  const definitionId = await publish(f.runtime, { ...graph(true), start: { eventContributionId: brandString<T.WorkflowContributionId>('schedule.due') } })
  const start: T.WorkflowScheduledStart = { taskId: brandString<T.WorkflowScheduleTaskId>('daily'),
    occurrenceId: brandString<T.WorkflowOccurrenceId>('first'), scheduledAt: '2026-11-14T01:00:00.000Z', definitionId, definitionVersion: 1 }
  const plan = await f.runtime.startScheduled({ definitionId: start.definitionId, definitionVersion: start.definitionVersion,
    scheduledAt: start.scheduledAt, occurrenceId: start.occurrenceId, taskId: start.taskId })
  await f.runtime.recover()
  expect((await f.runtime.snapshot()).plans[0]).toMatchObject({ id: plan.id, status: 'awaiting_interaction', origin: { kind: 'schedule', definitionVersion: 1 } })
  expect((await f.runtime.startScheduled(start)).id).toBe(plan.id)
  await expect(f.runtime.startScheduled({ ...start, definitionVersion: 2 })).rejects.toMatchObject({ code: 'business-workflow/invalid-input' })
  const snapshot = await f.runtime.snapshot()
  const definition = snapshot.definitions.find(value => value.id === definitionId)!
  const saved = await f.runtime.definitions.save(definitionId, definition.revision, { title: 'Version two' })
  if (saved.status !== 'updated') throw new Error('Expected saved definition')
  await f.runtime.definitions.publish(definitionId, saved.value.revision)
  const second = await f.runtime.startScheduled({ ...start, occurrenceId: brandString<T.WorkflowOccurrenceId>('second') })
  expect(second.origin).toMatchObject({ definitionVersion: 1 })
  expect(snapshot.associations).toHaveLength(1)
  expect(snapshot.events).toHaveLength(0)
  expect(await f.runtime.instances.detach(plan.id, plan.revision)).toMatchObject({ status: 'rejected', code: 'policy' })
  await f.runtime.close()
  const reopened = await fixture(test, provider(), f.path)
  registerTime(reopened.runtime)
  expect((await reopened.runtime.startScheduled(start)).id).toBe(plan.id)
  expect((await reopened.runtime.snapshot()).plans).toHaveLength(2)
})

it('upgrades generation five without rewriting existing plan JSON', async (test) => {
  const f = await fixture(test)
  await publish(f.runtime)
  await trigger(f.runtime)
  const before = await f.runtime.snapshot()
  await f.runtime.close()
  const database = new DatabaseSync(f.path)
  const rows = database.prepare('SELECT key, value FROM workflow_plan').all()
  database.exec('DROP INDEX workflow_schedule_unique; PRAGMA user_version = 5')
  database.close()
  const reopened = await fixture(test, provider(), f.path)
  expect((await reopened.runtime.snapshot()).plans).toEqual(before.plans)
  const check = new DatabaseSync(f.path)
  try {
    expect(check.prepare('PRAGMA user_version').get()?.user_version).toBe(7)
    expect(check.prepare('SELECT key, value FROM workflow_plan').all()).toEqual(rows)
    expect(check.prepare("SELECT name FROM sqlite_master WHERE name = 'workflow_schedule_unique'").get()).toBeDefined()
  } finally { check.close() }
})
