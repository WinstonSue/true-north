/** One-off queues wait for external receipts and share durable attempts, review and compensation. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it, type TestContext } from 'vitest'
import { WorkflowRuntime } from '../src/runtime.ts'
import { nodeCommandKey } from '../src/identity.ts'
import { resultSchema } from '../src/schemas.ts'
import { compositionGraph } from '../src/composition-graph.ts'
import { nodeRowKey } from '../src/store.ts'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type * as W from '../src/types.ts'

const id = brandString<W.WorkflowCompositionId>('reviewed-one-off')
const command = brandString<W.WorkflowContributionId>('test.write')
const undo = brandString<W.WorkflowContributionId>('test.undo')
const gate = brandString<W.WorkflowContributionId>('test.review')
const source = brandString<W.WorkflowWorkspaceSourceId>('test.proposal')
const ref = (key: string): W.WorkflowSourceWorkspaceRef => ({
  source,
  id: brandString<W.WorkflowSourceWorkspaceId>(key),
})
const input: W.WorkflowCompositionInput = {
  title: 'Two reviewed suggestions',
  nodes: [
    { key: 'first', workspace: ref('a') },
    { key: 'second', workspace: ref('b') },
  ],
  edges: [
    {
      key: 'link',
      from: 'first',
      to: 'second',
      commands: [
        { commandId: command, input: {}, bindings: [{ from: 'nodes.first.input.value', to: 'input.value' }] },
        { commandId: command, input: {}, bindings: [{ from: 'previous.output.value', to: 'input.value' }] },
      ],
    },
  ],
}

async function fixture(test: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'true-north-composition-run-'))
  const runtimes: WorkflowRuntime[] = []
  let domain = new DatabaseSync(join(root, 'domain.sqlite'))
  domain.exec('CREATE TABLE effects (key TEXT PRIMARY KEY, result TEXT NOT NULL, reversed INTEGER NOT NULL DEFAULT 0)')
  test.onTestFinished(async () => {
    for (const runtime of runtimes.reverse()) await runtime.close()
    domain.close()
    await rm(root, { recursive: true, force: true })
  })
  const sources = new Map<string, W.WorkflowSourceWorkspace>(
    ['a', 'b'].map(key => [
      key,
      {
        title: key,
        kind: 'test.suggestion',
        revision: 1,
        phase: 'draft',
        input: { value: 10 },
        receipt: null,
      },
    ]),
  )
  const calls: { key: W.WorkflowCommandKey; value: W.WorkflowFields }[] = [],
    inverses: string[] = []
  const control = { uncertain: false, conflict: false, sourceFailure: false }
  const provider: W.WorkflowProvider = {
    namespace: 'test',
    workspaceSources: {
      proposal: {
        resolve: async (key) => {
          if (control.sourceFailure) throw new RemoteError('business-workflow/storage', 'Source storage failed', {})
          return sources.get(key) ?? null
        },
      },
    },
    workspaces: {
      review: {
        inputSchema: { type: 'object', properties: { value: { type: 'number' } }, required: ['value'] },
        producesCommand: command,
      },
    },
    commands: {
      write: {
        inputSchema: {
          type: 'object',
          properties: { value: { type: 'number' }, expectedRevision: { type: 'string' } },
          required: ['value'],
          additionalProperties: false,
        },
        outputSchema: { type: 'object', properties: { value: { type: 'number' } }, required: ['value'] },
        compensate: undo,
        async execute(value, context) {
          calls.push({ key: context.idempotencyKey, value: structuredClone(value) })
          const previous = domain.prepare('SELECT result FROM effects WHERE key = ?').get(context.idempotencyKey)
          if (previous)
            return {
              ...(resultSchema.parse(JSON.parse(String(previous.result))) as W.WorkflowCommandResult),
              status: 'noop',
              reason: 'idempotentReplay',
            }
          if (control.conflict && value.expectedRevision !== '2')
            return {
              status: 'conflict',
              reason: 'Resource changed',
              expectedRevision: '1',
              actualRevision: '2',
              resource: { uri: 'test://changed', revision: '2' },
            }
          const result: W.WorkflowCommandResult = {
            status: 'applied',
            resource: { uri: `test://effect/${context.nodeKey}`, revision: '1' },
            output: { value: Number(value.value) + 1 },
          }
          domain
            .prepare('INSERT INTO effects (key, result) VALUES (?, ?)')
            .run(context.idempotencyKey, JSON.stringify(result))
          if (control.uncertain) {
            control.uncertain = false
            return { status: 'unconfirmed', reason: 'execution' }
          }
          return result
        },
      },
      undo: {
        inputSchema: {
          type: 'object',
          properties: { uri: { type: 'string' }, expectedRevision: { type: 'string' } },
          required: ['uri', 'expectedRevision'],
        },
        async execute(value) {
          inverses.push(value.uri as string)
          domain
            .prepare("UPDATE effects SET reversed = 1 WHERE json_extract(result, '$.resource.uri') = ?")
            .run(value.uri as string)
          return { status: 'applied' }
        },
      },
    },
  }
  const open = async () => {
    const runtime = new WorkflowRuntime(
      {
        databasePath: join(root, 'workflow.sqlite'),
        eventBatchSize: 10,
        maxEventAttempts: 3,
        diagnosticTextChars: 200,
        diagnosticArrayItems: 10,
      },
      () => {},
      () => {},
    )
    runtimes.push(runtime)
    await runtime.open()
    return runtime
  }
  const runtime = await open()
  const register = (r = runtime) => r.register(provider)
  const adopt = (key: string, value = 10) =>
    sources.set(key, {
      title: key,
      kind: 'test.suggestion',
      revision: 3,
      phase: 'applied',
      input: { value },
      receipt: { resource: { uri: `test://external/${key}`, revision: '1' }, output: { value: value + 100 } },
    })
  const activate = async (authored = input) => {
    await runtime.recover()
    expect(await runtime.compositions.create(id, authored)).toMatchObject({ status: 'updated' })
    const result = await runtime.compositions.activate(id, 1, true)
    if (result.status !== 'updated') throw new Error(JSON.stringify(result))
    return result.value
  }
  const effectCount = () => Number(domain.prepare('SELECT count(*) AS count FROM effects').get()!.count)
  const reopenDomain = () => {
    domain.close()
    domain = new DatabaseSync(join(root, 'domain.sqlite'))
  }
  return {
    runtime,
    root,
    register,
    open,
    adopt,
    activate,
    sources,
    calls,
    inverses,
    control,
    effectCount,
    reopenDomain,
  }
}

it('requires explicit revision approval and replays one frozen run without publishing a definition', async (test) => {
  const f = await fixture(test),
    dispose = f.register()
  test.onTestFinished(dispose)
  await f.runtime.recover()
  await f.runtime.compositions.create(id, input)
  await expect(f.runtime.compositions.activate(id, 1, false)).rejects.toMatchObject({
    code: 'business-workflow/invalid-input',
  })
  expect(await f.runtime.compositions.activate(id, 2, true)).toEqual({ status: 'conflict', actualRevision: 1 })
  const runs = await Promise.all([
    f.runtime.compositions.activate(id, 1, true),
    f.runtime.compositions.activate(id, 1, true),
  ])
  expect(runs[0]).toEqual(runs[1])
  await f.runtime.compositions.save(id, 1, { ...input, title: 'Next reviewed intent' })
  await dispose()
  expect(await f.runtime.compositions.activate(id, 1, true)).toEqual(runs[0])
  const view = await f.runtime.snapshot()
  expect(view.plans).toHaveLength(1)
  expect(view.plans[0]?.origin).toMatchObject({
    kind: 'composition',
    compositionRevision: 1,
    input: { title: input.title },
  })
  expect(view.definitions).toEqual([])
  expect(view.associations).toEqual([])
  expect(view.events).toEqual([])
  expect(f.effectCount()).toBe(0)
})

it('waits for both receipts, runs every queue command in order and compensates only its own writes', async (test) => {
  const f = await fixture(test)
  test.onTestFinished(f.register())
  const plan = await f.activate()
  await f.runtime.instances.recover(plan.id)
  expect((await f.runtime.snapshot()).plans[0]?.status).toBe('awaiting_interaction')
  f.adopt('a')
  f.sources.get('b')!.phase = 'committing'
  await f.runtime.instances.recover(plan.id)
  expect(f.effectCount()).toBe(0)
  f.adopt('b')
  await f.runtime.instances.recover(plan.id)
  expect(f.calls.map(call => call.value.value)).toEqual([10, 11])
  const view = await f.runtime.snapshot(),
    completed = view.plans[0]!
  expect(completed.status).toBe('completed')
  expect(f.effectCount()).toBe(2)
  expect(await f.runtime.instances.rollback(plan.id, true, completed.revision)).toMatchObject({ status: 'applied' })
  expect(f.inverses).toEqual(['test://effect/queue0command1', 'test://effect/queue0command0'])
  expect(
    (await f.runtime.snapshot()).nodes
      .filter(node => node.nodeKey.startsWith('source'))
      .every(node => node.status === 'applied'),
  ).toBe(true)
})

it('uses the native first-command confirmation and rejects direct dispatch before its gate', async (test) => {
  const f = await fixture(test)
  test.onTestFinished(f.register())
  f.adopt('a')
  f.adopt('b')
  const authored = structuredClone(input)
  authored.edges[0]!.interactionId = gate
  const plan = await f.activate(authored)
  await f.runtime.instances.recover(plan.id)
  const workspace = (await f.runtime.snapshot()).workspaces[0]!
  expect(workspace.state).toEqual({ value: 10 })
  expect(f.effectCount()).toBe(0)
  expect(
    await f.runtime.attempts.run({
      commandId: command,
      planId: plan.id,
      nodeKey: 'queue0command0',
      idempotencyKey: nodeCommandKey(plan.id, 'queue0command0'),
      input: { value: 10 },
    }),
  ).toMatchObject({ status: 'rejected', code: 'policy' })
  expect(await f.runtime.instances.confirm(workspace.id, workspace.revision, { value: 7 })).toMatchObject({
    status: 'applied',
  })
  expect(f.calls.map(call => call.value.value)).toEqual([7, 8])
  expect((await f.runtime.snapshot()).plans[0]?.status).toBe('completed')
})

it('replays an unknown committed command from SQLite after restart before advancing its cursor', async (test) => {
  const f = await fixture(test),
    dispose = f.register()
  f.adopt('a')
  f.adopt('b')
  f.control.uncertain = true
  const plan = await f.activate()
  await f.runtime.instances.recover(plan.id)
  expect((await f.runtime.snapshot()).plans[0]?.status).toBe('result_unknown')
  expect(f.effectCount()).toBe(1)
  await dispose()
  await f.runtime.close()
  f.reopenDomain()
  f.adopt('a', 99)
  const reopened = await f.open()
  test.onTestFinished(f.register(reopened))
  await reopened.recover()
  expect(f.calls.map(call => call.value.value)).toEqual([10, 10, 11])
  expect(f.calls[0]?.key).toBe(f.calls[1]?.key)
  expect(f.effectCount()).toBe(2)
  expect((await reopened.snapshot()).plans[0]?.status).toBe('completed')
})

it('pauses the queue at a conflict until its reviewed revision is explicitly accepted', async (test) => {
  const f = await fixture(test)
  test.onTestFinished(f.register())
  f.adopt('a')
  f.adopt('b')
  f.control.conflict = true
  const plan = await f.activate()
  await f.runtime.instances.recover(plan.id)
  const ticket = (await f.runtime.snapshot()).tickets[0]!
  expect(f.calls).toHaveLength(1)
  f.control.conflict = false
  expect(
    await f.runtime.instances.resolve({
      ticketId: ticket.id,
      revision: ticket.revision,
      action: 'retryWithRevision',
      expectedRevision: '2',
    }),
  ).toMatchObject({ status: 'applied' })
  expect(f.calls.map(call => call.value.value)).toEqual([10, 10, 11])
  expect(f.calls[1]?.value.expectedRevision).toBe('2')
  expect((await f.runtime.snapshot()).plans[0]?.status).toBe('completed')
})

it('does not replace a missing explicit source assignment with an unrelated fixed value', async (test) => {
  const f = await fixture(test)
  test.onTestFinished(f.register())
  f.adopt('a')
  f.adopt('b')
  const authored = structuredClone(input)
  authored.edges[0]!.commands[0]!.input = { value: 42 }
  authored.edges[0]!.commands[0]!.bindings[0]!.from = 'nodes.first.input.missing'
  const plan = await f.activate(authored)
  await f.runtime.instances.recover(plan.id)
  expect(f.effectCount()).toBe(0)
  expect((await f.runtime.snapshot()).tickets[0]?.result).toMatchObject({ status: 'rejected', code: 'validation' })
})

it('waits for additional bound suggestions as well as both edge endpoints', async (test) => {
  const f = await fixture(test)
  test.onTestFinished(f.register())
  const authored = structuredClone(input)
  authored.nodes.push({ key: 'third', workspace: ref('c') })
  f.sources.set('c', {
    title: 'Third',
    kind: 'test.suggestion',
    phase: 'draft',
    revision: 1,
    input: { value: 5 },
    receipt: null,
  })
  authored.edges[0]!.commands[0]!.bindings[0]!.from = 'nodes.third.output.value'
  f.adopt('a')
  f.adopt('b')
  const plan = await f.activate(authored)
  await f.runtime.instances.recover(plan.id)
  expect(f.effectCount()).toBe(0)
  f.adopt('c', 5)
  await f.runtime.instances.recover(plan.id)
  expect(f.calls.map(call => call.value.value)).toEqual([105, 106])
})

it('retains a missing-source disposition without dispatching and recovers after the source returns', async (test) => {
  const f = await fixture(test)
  test.onTestFinished(f.register())
  const plan = await f.activate()
  f.adopt('a')
  f.sources.delete('b')
  await f.runtime.instances.recover(plan.id)
  expect((await f.runtime.snapshot()).nodes.find(node => node.nodeKey === 'source1')).toMatchObject({
    status: 'failed',
    sourceProblem: { code: 'missing' },
  })
  expect(f.effectCount()).toBe(0)
  f.adopt('b')
  await f.runtime.instances.recover(plan.id)
  expect((await f.runtime.snapshot()).plans[0]?.status).toBe('completed')
})

it('clears a reported background source failure after successful manual recovery', async (test) => {
  const f = await fixture(test)
  test.onTestFinished(f.register())
  await f.activate()
  f.control.sourceFailure = true
  f.runtime.schedule()
  await expect.poll(async () => (await f.runtime.snapshot()).recoveryProblem).not.toBeNull()
  expect(f.effectCount()).toBe(0)
  f.control.sourceFailure = false
  f.adopt('a')
  f.adopt('b')
  await f.runtime.recover()
  expect((await f.runtime.snapshot()).recoveryProblem).toBeNull()
  expect((await f.runtime.snapshot()).plans[0]?.status).toBe('completed')
})

it('refuses a primitive whole-input source instead of dispatching fixed fallback fields', async (test) => {
  const f = await fixture(test)
  test.onTestFinished(f.register())
  const primitive = brandString<W.WorkflowContributionId>('primitive.read')
  test.onTestFinished(
    f.runtime.register({
      namespace: 'primitive',
      commands: {
        read: {
          readOnly: true,
          inputSchema: {},
          outputSchema: { type: 'number' },
          execute: async () => ({ status: 'applied', output: 3 }),
        },
      },
    }),
  )
  f.adopt('a')
  f.adopt('b')
  const authored = structuredClone(input)
  authored.edges[0]!.commands = [
    { commandId: primitive, input: {}, bindings: [] },
    { commandId: command, input: { value: 42 }, bindings: [{ from: 'previous.output', to: 'input' }] },
  ]
  const plan = await f.activate(authored)
  await f.runtime.instances.recover(plan.id)
  expect(f.effectCount()).toBe(0)
  expect((await f.runtime.snapshot()).tickets[0]?.result).toMatchObject({
    status: 'rejected',
    code: 'validation',
    reason: 'Whole-input source must be an object: nodes.queue0command0.output',
  })
})

it('checks persisted recipe semantics before recovery and direct scoped command admission', async (test) => {
  const f = await fixture(test)
  test.onTestFinished(f.register())
  f.adopt('a')
  f.adopt('b')
  const plan = await f.activate()
  const origin = plan.origin
  if (origin.kind !== 'composition') throw new Error('Expected a composition')
  await f.runtime.db.transaction(async (tx) => {
    for (const [key, sourceId] of [
      ['source0', 'a'],
      ['source1', 'b'],
    ] as const) {
      const value = await tx.get('node', nodeRowKey(plan.id, key)),
        source = f.sources.get(sourceId)
      if (!value || !source?.receipt) throw new Error('Expected claimed source state')
      await tx.put('node', nodeRowKey(plan.id, key), {
        ...value,
        status: 'applied',
        input: source.input,
        output: source.receipt.output,
        resource: source.receipt.resource,
      })
    }
    const commandState = await tx.get('node', nodeRowKey(plan.id, 'queue0command0'))
    if (!commandState) throw new Error('Expected claimed command')
    await tx.put('node', nodeRowKey(plan.id, 'queue0command0'), {
      ...commandState,
      status: 'running',
      input: { value: 10 },
    })
  })
  const damaged = structuredClone(origin.input)
  damaged.edges[0]!.commands[0]!.bindings[0]!.to = 'input.__proto__.value'
  const corrupted: W.WorkflowPlan = { ...plan, origin: { ...origin, input: damaged }, graph: compositionGraph(damaged) }
  const raw = new DatabaseSync(join(f.root, 'workflow.sqlite'))
  try {
    raw.exec('DROP TRIGGER workflow_plan_graph_immutable')
    raw.prepare('UPDATE workflow_plan SET value = ? WHERE key = ?').run(JSON.stringify(corrupted), plan.id)
  } finally {
    raw.close()
  }
  await expect(
    f.runtime.attempts.run({
      commandId: command,
      planId: plan.id,
      nodeKey: 'queue0command0',
      idempotencyKey: nodeCommandKey(plan.id, 'queue0command0'),
      input: { value: 10 },
    }),
  ).rejects.toMatchObject({ code: 'business-workflow/history-invalid' })
  await expect(f.runtime.instances.recover(plan.id)).rejects.toMatchObject({
    code: 'business-workflow/history-invalid',
  })
  expect(f.effectCount()).toBe(0)
})
