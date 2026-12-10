/** Actual Travel outbox facts create receipt-owned Growth and Expense effects through published native graphs. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it, onTestFinished, vi } from 'vitest'
import Travel from '@deepseek-ai/dsh-true-north-travel'
import Growth from '@deepseek-ai/dsh-true-north-growth'
import Expense from '@deepseek-ai/dsh-true-north-expense'
import Workflow from '@deepseek-ai/dsh-true-north-workflow'
import * as GrowthWorkflow from '@deepseek-ai/dsh-true-north-growth-workflow'
import * as ExpenseWorkflow from '@deepseek-ai/dsh-true-north-expense-workflow'
import type * as T from '@deepseek-ai/dsh-true-north-travel/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { GrowthCommandId } from '@deepseek-ai/dsh-true-north-growth/types'
import * as TravelWorkflow from '../src/index.ts'
import { postingInstant } from '../src/posting-time.ts'
import { travelInput as input } from './fixtures/travel-data.ts'
import { waitForTravelPlan as plan } from './fixtures/travel-flow.ts'

const key = (value: string): T.TravelCommandId => brandString<T.TravelCommandId>(value)

async function fixture(directory?: string) {
  const root = directory ?? await mkdtemp(join(tmpdir(), 'true-north-travel-downstream-')), ctx = new Context()
  if (!directory) onTestFinished(() => rm(root, { recursive: true, force: true }))
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(Travel, { databasePath: join(root, 'travel.sqlite'), maxTripComponents: 1000, eventBatchSize: 100 })
  await ctx.plugin(Growth, { databasePath: join(root, 'growth.sqlite'), timeZone: 'Asia/Shanghai',
    maintenanceIntervalMs: 0, maintenanceRetryDelayMs: 10, notificationRetryDelayMs: 10, catchUpBatchSize: 100, eventBatchSize: 100 })
  await ctx.plugin(Expense, { databasePath: join(root, 'expense.sqlite'), maxImportFileBytes: 1024, maxImportRows: 100,
    maxImportRecordSize: 8192, maxPreviews: 4, previewTtlMs: 60000, maxCurrencyAssignmentRecords: 100,
    statementIntervalMs: 3600000, statementDebounceMs: 10, notificationRetryDelayMs: 10 })
  await ctx.plugin(Workflow, { databasePath: join(root, 'workflow.sqlite'), eventBatchSize: 100, maxEventAttempts: 8,
    diagnosticTextChars: 400, diagnosticArrayItems: 20, resourcePageSize: 50, notificationRetryDelayMs: 1000 })
  await ctx.plugin(GrowthWorkflow, { timeZone: 'Asia/Shanghai', retryDelayMs: 10 })
  await ctx.plugin(ExpenseWorkflow, { eventBatchSize: 100, retryDelayMs: 10 })
  await ctx.plugin(TravelWorkflow, { timeZone: 'Asia/Shanghai', retryDelayMs: 10 })
  await ctx.trueNorthWorkflow.recover()
  return { root, ctx }
}
async function association(ctx: Context, local: string, collection: 'action' | 'purchase' | 'todo', id: string): Promise<void> {
  const definitions = (await ctx.trueNorthWorkflow.snapshot()).definitions
  const definition = definitions.find(row => row.sourceTemplateKey === `travel.${local}`)
  if (!definition) throw new Error(`Missing template ${local}`)
  if (definition.status !== 'published') throw new Error(JSON.stringify(ctx.trueNorthWorkflow.validateGraph(definition.graph, true)))
  expect(await ctx.trueNorthWorkflow.associate({ owner: {
    namespace: collection === 'todo' ? 'growth' : 'travel', kind: collection, id: brandString<W.WorkflowOwnerResourceId>(id),
  }, expectedRevision: null, definitionId: definition.id, versionPolicy: 'pinned', pinnedVersion: definition.currentVersion,
  enabled: true })).toMatchObject({ status: 'updated' })
}
async function seed(ctx: Context): Promise<T.TravelTripDetail> {
  expect(await ctx.trueNorthTravel.execute({ kind: 'createTrip', input }, key('trip'))).toMatchObject({ status: 'applied' })
  const trip = (await ctx.trueNorthTravel.snapshot()).trips[0]!, purchase = trip.purchases[0]!
  expect(await ctx.trueNorthTravel.execute({ kind: 'updatePurchase', id: purchase.id, expectedRevision: purchase.revision,
    input: { kind: 'ticket', title: purchase.title, amount: purchase.amount, currency: 'CNY',
      occurredAt: purchase.occurredAt, paymentStatus: 'paid' },
  }, key('mark-paid'))).toMatchObject({ status: 'applied' })
  return (await ctx.trueNorthTravel.snapshot()).trips[0]!
}
it('creates a real todo from the frozen action, links its receipt and retains the source fact after compensation', async () => {
  const f = await fixture(), trip = await seed(f.ctx), action = trip.actions[0]!
  await association(f.ctx, 'actionToTodo', 'action', action.id)
  const request: T.TravelCommand = { kind: 'requestActionDispatch', id: action.id, expectedRevision: action.revision }
  expect(await f.ctx.trueNorthTravel.execute(request, key('request'))).toMatchObject({ status: 'applied' })
  const executed = await plan(f.ctx, 'travel.actionDispatchRequested', 'completed')
  const todo = (await f.ctx.trueNorthGrowth.snapshot()).todos[0]!
  expect(todo).toMatchObject({ name: action.title, planDate: '2026-11-20', planStartTime: '11:00' })
  const linked = (await f.ctx.trueNorthTravel.snapshot()).trips[0]!.actions[0]!
  expect(linked.externalUri).toBe(`tn://growth/todos/${todo.id}`)
  expect(linked.externalRevision).toBe(String(todo.revision))
  expect(await f.ctx.trueNorthTravel.execute(request, key('request'))).toMatchObject({ status: 'noop' })
  const fact = (await f.ctx.trueNorthWorkflow.snapshot()).events.find(row => row.type === 'travel.actionDispatchRequested')!
  expect(fact.payload.expectedRevision).toBe(String(action.revision))
  await f.ctx.trueNorthWorkflow.emit({ id: fact.id, type: fact.type, payload: fact.payload, owners: fact.owners,
    ...(fact.source ? { source: fact.source } : {}), occurredAt: fact.occurredAt,
    ...(fact.causationId ? { causationId: fact.causationId } : {}),
    ...(fact.correlationId ? { correlationId: fact.correlationId } : {}),
  })
  await f.ctx.trueNorthWorkflow.recover()
  expect((await f.ctx.trueNorthGrowth.snapshot()).todos).toHaveLength(1)
  expect(await f.ctx.trueNorthWorkflow.rollback(executed.id, executed.revision, true)).toMatchObject({ status: 'applied' })
  expect((await f.ctx.trueNorthGrowth.snapshot()).todos).toEqual([])
  const restored = (await f.ctx.trueNorthTravel.snapshot()).trips[0]!.actions[0]!
  expect(restored.externalUri).toBeUndefined()
  expect(restored.dispatchSnapshot).toEqual(linked.dispatchSnapshot)
  expect((await f.ctx.trueNorthWorkflow.snapshot()).events.filter(row => row.type === 'travel.actionDispatchRequested')).toHaveLength(1)
})
it('posts a real paid purchase in the explicit timezone and replays its persisted graph after reopening all databases', async () => {
  const first = await fixture(), trip = await seed(first.ctx), purchase = trip.purchases[0]!
  await association(first.ctx, 'purchaseToExpense', 'purchase', purchase.id)
  const request: T.TravelCommand = { kind: 'requestPurchasePosting', id: purchase.id, expectedRevision: purchase.revision }
  expect(await first.ctx.trueNorthTravel.execute(request, key('posting'))).toMatchObject({ status: 'applied' })
  const executed = await plan(first.ctx, 'travel.purchasePostingRequested', 'completed')
  const booked = (await first.ctx.trueNorthExpense.snapshot({})).transactions[0]!
  expect(booked).toMatchObject({ amount: 28, currency: 'CNY', transactionDateTime: '2026-11-19T23:00:00.000Z' })
  expect((await first.ctx.trueNorthTravel.snapshot()).trips[0]!.purchases[0]!.externalUri).toBe(`tn://expense/transactions/${booked.id}`)
  await first.ctx.fiber.dispose()
  const second = await fixture(first.root)
  expect(await second.ctx.trueNorthTravel.execute(request, key('posting'))).toMatchObject({ status: 'noop' })
  await second.ctx.trueNorthWorkflow.recover()
  expect((await second.ctx.trueNorthExpense.snapshot({})).transactions).toHaveLength(1)
  expect(await second.ctx.trueNorthWorkflow.rollback(executed.id, executed.revision, true)).toMatchObject({ status: 'applied' })
  expect((await second.ctx.trueNorthExpense.snapshot({})).transactions).toEqual([])
  expect((await second.ctx.trueNorthTravel.snapshot()).trips[0]!.purchases[0]!.postingSnapshot?.occurredAt).toBe('2026-11-20T07:00')
})
it('exposes a real link conflict after a concurrent source edit and reverses only the created downstream receipt', async () => {
  const f = await fixture(), trip = await seed(f.ctx), action = trip.actions[0]!
  await association(f.ctx, 'actionToTodo', 'action', action.id)
  const arrived = Promise.withResolvers<undefined>(), release = Promise.withResolvers<undefined>()
  const execute = f.ctx.trueNorthGrowth.execute.bind(f.ctx.trueNorthGrowth)
  const intercepted = vi.spyOn(f.ctx.trueNorthGrowth, 'execute').mockImplementation(async (command, id) => {
    if (command.kind === 'createTodo') { arrived.resolve(undefined); await release.promise }
    return execute(command, id)
  })
  onTestFinished(() => { release.resolve(undefined); intercepted.mockRestore() })
  await f.ctx.trueNorthTravel.execute({ kind: 'requestActionDispatch', id: action.id, expectedRevision: action.revision }, key('race-request'))
  await arrived.promise
  try {
    expect(await f.ctx.trueNorthTravel.execute({ kind: 'updateAction', id: action.id, expectedRevision: action.revision,
      input: { title: 'Changed after dispatch review', scheduleMode: 'absolute', absoluteDueAt: '2026-11-20T11:00' },
    }, key('independent-edit'))).toMatchObject({ status: 'applied' })
  } finally { release.resolve(undefined) }
  const conflicted = await plan(f.ctx, 'travel.actionDispatchRequested', 'conflict')
  expect((await f.ctx.trueNorthGrowth.snapshot()).todos).toHaveLength(1)
  expect(await f.ctx.trueNorthWorkflow.rollback(conflicted.id, conflicted.revision, true)).toMatchObject({ status: 'applied' })
  expect((await f.ctx.trueNorthGrowth.snapshot()).todos).toEqual([])
  expect((await f.ctx.trueNorthTravel.snapshot()).trips[0]!.actions[0]).toMatchObject({ title: 'Changed after dispatch review' })
})
it('runs the real todo completion graph and restores Travel effects without reopening the completed source todo', async () => {
  const f = await fixture(), trip = await seed(f.ctx), action = trip.actions[0]!
  await association(f.ctx, 'actionToTodo', 'action', action.id)
  await f.ctx.trueNorthTravel.execute({ kind: 'requestActionDispatch', id: action.id, expectedRevision: action.revision }, key('request-completion'))
  await plan(f.ctx, 'travel.actionDispatchRequested', 'completed')
  const todo = (await f.ctx.trueNorthGrowth.snapshot()).todos[0]!
  const routing = (await f.ctx.trueNorthWorkflow.snapshot()).associations.find(row => row.owner.namespace === 'growth' && row.owner.id === brandString<W.WorkflowOwnerResourceId>(todo.id))
  expect(routing).toMatchObject({ enabled: true, versionPolicy: 'pinned', pinnedVersion: 1 })
  expect(await f.ctx.trueNorthGrowth.execute({ kind: 'transition', collection: 'todos', id: todo.id,
    expectedRevision: todo.revision, action: 'complete' }, brandString<GrowthCommandId>('complete-todo'))).toMatchObject({ status: 'applied' })
  const completed = await plan(f.ctx, 'growth.todoCompleted', 'completed')
  const before = (await f.ctx.trueNorthTravel.snapshot()).trips[0]!
  expect(before.actions[0]?.status).toBe('done')
  expect(before.activities[0]?.status).toBe('done')
  expect(await f.ctx.trueNorthWorkflow.rollback(completed.id, completed.revision, true)).toMatchObject({ status: 'applied' })
  const after = (await f.ctx.trueNorthTravel.snapshot()).trips[0]!
  expect(after.actions[0]?.status).toBe('pending')
  expect(after.activities[0]?.status).toBe('planned')
  expect((await f.ctx.trueNorthGrowth.snapshot()).todos[0]?.status).toBe('done')
})
it('stops the whole dispatch rollback before clearing links when the user replaces its completion association', async () => {
  const f = await fixture(), trip = await seed(f.ctx), action = trip.actions[0]!
  await association(f.ctx, 'actionToTodo', 'action', action.id)
  await f.ctx.trueNorthTravel.execute({ kind: 'requestActionDispatch', id: action.id, expectedRevision: action.revision }, key('route-conflict'))
  const dispatch = await plan(f.ctx, 'travel.actionDispatchRequested', 'completed')
  const before = await f.ctx.trueNorthWorkflow.snapshot(), todo = (await f.ctx.trueNorthGrowth.snapshot()).todos[0]!
  const routing = before.associations.find(row => row.owner.namespace === 'growth' && row.owner.id === brandString<W.WorkflowOwnerResourceId>(todo.id))
  const replacement = before.definitions.find(row => row.sourceTemplateKey === 'expense.todoCompleteExpenseConfirm')
  if (!routing || !replacement?.currentVersion) throw new Error('Expected the owned route and another real published template')
  expect(await f.ctx.trueNorthWorkflow.associate({ owner: routing.owner, expectedRevision: routing.revision,
    definitionId: replacement.id, versionPolicy: 'pinned', pinnedVersion: replacement.currentVersion, enabled: true,
  })).toMatchObject({ status: 'updated' })
  expect(await f.ctx.trueNorthWorkflow.rollback(dispatch.id, dispatch.revision, true)).toMatchObject({ status: 'conflict' })
  const after = await f.ctx.trueNorthWorkflow.snapshot()
  expect(after.associations.find(row => row.id === routing.id)).toMatchObject({
    definitionId: replacement.id, enabled: true, revision: routing.revision + 1,
  })
  expect((await f.ctx.trueNorthGrowth.snapshot()).todos).toHaveLength(1)
  expect((await f.ctx.trueNorthTravel.snapshot()).trips[0]!.actions[0]?.externalUri).toBe(`tn://growth/todos/${todo.id}`)
  expect(after.tickets.some(row => row.planId === dispatch.id && row.phase === 'compensation' && row.status === 'open')).toBe(true)
})
it('does not claim compensation ownership of a pre-existing link or completion', async () => {
  const f = await fixture(), trip = await seed(f.ctx), action = trip.actions[0]!
  const uri = `tn://travel/actions/${action.id}`, externalUri = 'tn://growth/todos/existing'
  const run = (command: string, fields: W.WorkflowFields, key: string) => f.ctx.trueNorthWorkflow.runCommand({
    commandId: brandString<W.WorkflowContributionId>(`travel.${command}`), input: fields,
    idempotencyKey: brandString<W.WorkflowCommandKey>(key),
  })
  const fields = { uri, expectedRevision: String(action.revision), externalUri }
  expect(await run('recordExternalLink', fields, 'original-link')).toMatchObject({ status: 'applied', output: { effectApplied: true } })
  const linked = (await f.ctx.trueNorthTravel.snapshot()).trips[0]!.actions[0]!
  const duplicate = await run('recordExternalLink', { ...fields, expectedRevision: String(linked.revision) }, 'unrelated-link')
  expect(duplicate).toMatchObject({ status: 'noop', output: { effectApplied: false } })
  expect('resource' in duplicate).toBe(false)
  expect(await run('completeActionFromExternal', { ...fields, expectedRevision: String(linked.revision) }, 'original-completion'))
    .toMatchObject({ status: 'applied', output: { effectApplied: true } })
  const completed = (await f.ctx.trueNorthTravel.snapshot()).trips[0]!.actions[0]!
  const alreadyDone = await run('completeActionFromExternal', { ...fields, expectedRevision: String(completed.revision) }, 'unrelated-completion')
  expect(alreadyDone).toMatchObject({ status: 'noop', output: { effectApplied: false } })
  expect('resource' in alreadyDone).toBe(false)
  expect((await f.ctx.trueNorthTravel.snapshot()).trips[0]!.actions[0]?.status).toBe('done')
})
it('does not choose a process timezone or silently move a nonexistent payment time', () => {
  expect(postingInstant('2026-11-20T07:00', 'Asia/Shanghai')).toBe('2026-11-19T23:00:00.000Z')
  expect(postingInstant('2026-03-08T02:30', 'America/New_York')).toBeNull()
})
