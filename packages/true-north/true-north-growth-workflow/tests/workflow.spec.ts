/** Actual native Workflow commands and rollback retain Growth transactions and exact identities. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it, type TestContext } from 'vitest'
import TrueNorthGrowth from '../../true-north-growth/src/index.ts'
import TrueNorthWorkflow from '../../true-north-workflow/src/index.ts'
import type * as G from '@deepseek-ai/dsh-true-north-growth/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { createGrowthWorkflowProvider } from '../src/provider.ts'
import * as plugin from '../src/index.ts'

const commandId = () => brandString<G.GrowthCommandId>(randomUUID())
const key = () => brandString<W.WorkflowCommandKey>(randomUUID())
const contribution = (value: string) => brandString<W.WorkflowContributionId>(`growth.${value}`)
const owner = (id: G.GrowthId): W.WorkflowResourceOwner => ({
  namespace: 'growth',
  kind: 'todo',
  id: brandString<W.WorkflowOwnerResourceId>(id),
})

async function fixture(test: TestContext, directory?: string, relay = false) {
  const root = directory ?? (await mkdtemp(join(tmpdir(), 'growth-workflow-'))),
    ctx = new Context()
  test.onTestFinished(async () => {
    await ctx.fiber.dispose()
    if (!directory) await rm(root, { recursive: true, force: true })
  })
  await ctx.plugin(TrueNorthGrowth, {
    databasePath: join(root, 'growth.sqlite'),
    catchUpBatchSize: 20,
    eventBatchSize: 2,
    maintenanceIntervalMs: 0,
    maintenanceRetryDelayMs: 1000,
    notificationRetryDelayMs: 1000,
    timeZone: 'Asia/Shanghai',
  })
  await ctx.plugin(TrueNorthWorkflow, {
    databasePath: join(root, 'workflow.sqlite'),
    eventBatchSize: 10,
    maxEventAttempts: 2,
    diagnosticTextChars: 100,
    diagnosticArrayItems: 10,
    resourcePageSize: 2,
    notificationRetryDelayMs: 1000,
  })
  if (relay) await ctx.plugin(plugin, { timeZone: 'Asia/Shanghai', retryDelayMs: 1 })
  else
    ctx.effect(() =>
      ctx.trueNorthWorkflow.registerProvider(
        createGrowthWorkflowProvider({ growth: ctx.trueNorthGrowth, workflow: ctx.trueNorthWorkflow }, 'Asia/Shanghai'),
      ),
    )
  return { ctx, root, growth: ctx.trueNorthGrowth, workflow: ctx.trueNorthWorkflow }
}

async function receipt(service: TrueNorthGrowth, command: G.GrowthCommand) {
  const result = await service.execute(command, commandId())
  if (!('output' in result)) throw new Error(JSON.stringify(result))
  return result
}
async function until(
  workflow: TrueNorthWorkflow,
  predicate: (view: W.WorkflowSnapshot) => boolean,
): Promise<W.WorkflowSnapshot> {
  const stop = new AbortController(),
    signal = AbortSignal.any([stop.signal, AbortSignal.timeout(10000)])
  try {
    for await (const view of workflow.watch(signal)) if (predicate(view)) return view
  } finally {
    stop.abort()
  }
  throw new Error('Workflow observation ended before the expected state.')
}
async function completePlan(workflow: TrueNorthWorkflow, todo: G.GrowthTodo) {
  const target = owner(todo.id),
    graph: W.WorkflowDefinitionGraph = {
      schemaVersion: 1,
      start: { eventContributionId: contribution('todoCreated') },
      rollbackPolicy: 'confirmThenCompensate',
      bindings: [],
      nodes: [
        {
          key: 'complete',
          kind: 'command',
          contributionId: contribution('completeTodo'),
          config: { uri: `tn://growth/todos/${todo.id}`, expectedRevision: String(todo.revision) },
        },
      ],
      edges: [{ key: 'start-complete', from: 'start', to: 'complete' }],
    }
  const draft = await workflow.createDefinition({ title: 'Reviewed todo completion', graph })
  if (draft.status !== 'updated') throw new Error(JSON.stringify(draft))
  const published = await workflow.publishDefinition(draft.value.id, draft.value.revision)
  if (published.status !== 'updated') throw new Error(JSON.stringify(published))
  expect(
    await workflow.associate({
      owner: target,
      expectedRevision: null,
      definitionId: draft.value.id,
      versionPolicy: 'latest_published',
      pinnedVersion: null,
      enabled: true,
    }),
  ).toMatchObject({ status: 'updated' })
  await workflow.emit({
    id: brandString<W.WorkflowEventId>(randomUUID()),
    type: contribution('todoCreated'),
    payload: { entityId: todo.id, todoId: todo.id, title: todo.name, occurredAt: todo.createdAt },
    owners: [target],
    occurredAt: todo.createdAt,
  })
  const view = await until(workflow, view => view.plans.some(plan => plan.status === 'completed'))
  return view.plans.find(plan => plan.status === 'completed')!
}

it('uses native command receipts for creation, edits, completion, deletion and exact retries', async (test) => {
  const { growth, workflow } = await fixture(test),
    idempotencyKey = key()
  const create = {
    commandId: contribution('createTodo'),
    input: { title: 'Catch the train', planDate: '2026-11-14', plannedTime: '07:30' },
    idempotencyKey,
  }
  const created = await workflow.runCommand(create)
  expect(created).toMatchObject({
    status: 'applied',
    resource: { revision: '1' },
    output: { name: 'Catch the train', receiptId: idempotencyKey },
  })
  expect(await workflow.runCommand(create)).toMatchObject({
    status: 'noop',
    resource: created.status === 'applied' ? created.resource : null,
  })
  if (created.status !== 'applied' || !created.resource) throw new Error(JSON.stringify(created))
  const uri = created.resource.uri
  expect((await growth.snapshot()).todos[0]).toMatchObject({ planStartTime: '07:30', planEndTime: '07:30' })
  expect(
    await workflow.runCommand({
      commandId: contribution('updateTodo'),
      input: { uri, expectedRevision: '1', name: 'Catch the earlier train' },
      idempotencyKey: key(),
    }),
  ).toMatchObject({ status: 'applied', resource: { revision: '2' } })
  expect(
    await workflow.runCommand({
      commandId: contribution('completeTodo'),
      input: { uri, expectedRevision: '1' },
      idempotencyKey: key(),
    }),
  ).toMatchObject({ status: 'conflict', actualRevision: '2' })
  expect(
    await workflow.runCommand({
      commandId: contribution('completeTodo'),
      input: { uri, expectedRevision: '2' },
      idempotencyKey: key(),
    }),
  ).toMatchObject({ status: 'applied', resource: { revision: '3' } })
  expect(
    await workflow.runCommand({
      commandId: contribution('deleteTodo'),
      input: { uri, expectedRevision: '3' },
      idempotencyKey: key(),
    }),
  ).toMatchObject({ status: 'applied', resource: { revision: '4' } })
  expect((await growth.snapshot()).todos).toHaveLength(0)
  expect(await workflow.runCommand({ ...create, input: { title: 'Different input' } })).toMatchObject({
    status: 'rejected',
    code: 'idempotencyCollision',
  })
})

it('reverses a habit occurrence with its successor and statistics through the actual native plan', async (test) => {
  const { growth, workflow } = await fixture(test)
  const goal = await receipt(growth, { kind: 'createGoal', input: { name: 'Fitness', type: 'vision' } })
  await receipt(growth, {
    kind: 'createHabit',
    input: {
      name: 'Walk',
      goalIds: [goal.output.id],
      rule: { repeatMode: 'daily', repeatStartDate: '2026-11-13', repeatEndMode: 'forTimes', repeatTimes: 3 },
    },
  })
  const original = (await growth.snapshot()).todos[0]!,
    plan = await completePlan(workflow, original)
  expect((await growth.snapshot()).todos).toHaveLength(2)
  const node = (await workflow.snapshot()).nodes.find(node => node.planId === plan.id)!
  expect(node.output).toMatchObject({ id: original.id })
  expect(
    node.output !== null &&
      typeof node.output === 'object' &&
      !Array.isArray(node.output) &&
      typeof node.output.receiptId,
  ).toBe('string')
  expect(await workflow.rollback(plan.id, plan.revision, true)).toMatchObject({ status: 'applied' })
  const restored = await growth.snapshot()
  expect(restored.todos).toHaveLength(1)
  expect(restored.todos[0]).toMatchObject({ id: original.id, status: 'todo', revision: 3 })
  expect(restored.habits[0]).toMatchObject({
    completedCount: 0,
    currentStreak: 0,
    cycleTodoId: original.id,
    revision: 3,
  })
})

it('preserves the original completion receipt through inverse conflict and renewed revision review', async (test) => {
  const { growth, workflow } = await fixture(test)
  await receipt(growth, { kind: 'createTodo', input: { name: 'Write review', planDate: '2026-11-13' } })
  const original = (await growth.snapshot()).todos[0]!,
    plan = await completePlan(workflow, original)
  await receipt(growth, { kind: 'updateTodo', id: original.id, expectedRevision: 2, input: { name: 'Human review' } })
  expect(await workflow.rollback(plan.id, plan.revision, true)).toMatchObject({
    status: 'conflict',
    actualRevision: '3',
  })
  const ticket = (await workflow.snapshot()).tickets.find(
    ticket => ticket.phase === 'compensation' && ticket.status === 'open',
  )!
  expect(ticket.allowedActions).toContain('retryWithRevision')
  expect(
    await workflow.resolveConflict({
      ticketId: ticket.id,
      revision: ticket.revision,
      action: 'retryWithRevision',
      expectedRevision: '3',
    }),
  ).toMatchObject({ status: 'applied' })
  const restored = (await growth.snapshot()).todos[0]!
  expect(restored).toMatchObject({ name: 'Write review', status: 'todo', revision: 4 })
})

it('refuses to reverse an unrelated current version without the original node receipt', async (test) => {
  const { workflow } = await fixture(test)
  const created = await workflow.runCommand({
    commandId: contribution('createTodo'),
    input: { title: 'Kept item', planDate: '2026-11-13' },
    idempotencyKey: key(),
  })
  if (created.status !== 'applied' || !created.resource) throw new Error(JSON.stringify(created))
  expect(
    await workflow.runCommand({
      commandId: contribution('reverseTodo'),
      input: { uri: created.resource.uri, expectedRevision: '1' },
      idempotencyKey: key(),
    }),
  ).toMatchObject({ status: 'rejected', code: 'precondition' })
})

it('recovers pending Growth facts after restart and keeps resource ownership and native command ancestry', async (test) => {
  const first = await fixture(test)
  const created = await first.workflow.runCommand({
    commandId: contribution('createTodo'),
    input: { title: 'Recovered fact', planDate: '2026-11-13' },
    idempotencyKey: key(),
  })
  expect(created.status).toBe('applied')
  expect(await first.growth.pendingEvents()).toHaveLength(1)
  await first.ctx.fiber.dispose()
  const second = await fixture(test, first.root, true)
  const view = await until(second.workflow, view => view.events.some(event => event.type === 'growth.todoCreated'))
  expect(view.events[0]).toMatchObject({
    owners: [{ namespace: 'growth', kind: 'todo' }],
  })
  expect(view.events[0]?.id).toMatch(/^growth:/u)
  expect(typeof view.events[0]?.causationId).toBe('string')
  expect(typeof view.events[0]?.owners[0]?.id).toBe('string')
  expect(
    (await second.workflow.searchResources(brandString<W.WorkflowResourceKindId>('growth.todo'), 'Recovered', 0)).items,
  ).toHaveLength(1)
})
