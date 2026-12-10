/** Actual Growth completion, native human confirmation, exact retry and revision-checked inverse. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it, onTestFinished } from 'vitest'
import Growth from '@deepseek-ai/dsh-true-north-growth'
import Expense from '@deepseek-ai/dsh-true-north-expense'
import Workflow from '@deepseek-ai/dsh-true-north-workflow'
import * as GrowthWorkflow from '@deepseek-ai/dsh-true-north-growth-workflow'
import type { ExpenseCommandId } from '@deepseek-ai/dsh-true-north-expense/types'
import type { GrowthCommandId } from '@deepseek-ai/dsh-true-north-growth/types'
import * as ExpenseWorkflow from '../src/index.ts'
import { openTemplateReview, saveTemplateReview, templateDefinition } from './fixtures/template-flow.ts'

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'true-north-expense-template-')),
    ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await ctx.plugin(Growth, {
    databasePath: join(root, 'growth.sqlite'),
    catchUpBatchSize: 100,
    eventBatchSize: 100,
    maintenanceIntervalMs: 0,
    maintenanceRetryDelayMs: 10,
    notificationRetryDelayMs: 10,
    timeZone: 'Asia/Shanghai',
  })
  await ctx.plugin(Expense, {
    databasePath: join(root, 'expense.sqlite'),
    maxImportFileBytes: 1024,
    maxImportRows: 100,
    maxImportRecordSize: 8192,
    maxPreviews: 4,
    previewTtlMs: 60000,
    maxCurrencyAssignmentRecords: 100,
    statementIntervalMs: 3600000,
    statementDebounceMs: 0,
    notificationRetryDelayMs: 10,
  })
  await ctx.plugin(Workflow, {
    databasePath: join(root, 'workflow.sqlite'),
    eventBatchSize: 100,
    maxEventAttempts: 8,
    diagnosticTextChars: 400,
    diagnosticArrayItems: 20,
    resourcePageSize: 50, notificationRetryDelayMs: 1000,
  })
  await ctx.plugin(GrowthWorkflow, { timeZone: 'Asia/Shanghai', retryDelayMs: 10 })
  const fiber = await ctx.plugin(ExpenseWorkflow, { eventBatchSize: 10, retryDelayMs: 10 })
  return { ctx, fiber }
}
it('imports the original template as a published editable definition without an association or transaction', async () => {
  const f = await fixture(),
    definition = await templateDefinition(f.ctx)
  expect(definition.sourceTemplateKey).toBe('expense.todoCompleteExpenseConfirm')
  expect(
    f.ctx.trueNorthWorkflow.catalog().templates['expense.todoCompleteExpenseConfirm']?.graph.start.eventContributionId,
  ).toBe('growth.todoCompleted')
  await f.fiber.dispose()
  expect(f.ctx.trueNorthWorkflow.catalog().templates).toEqual({})
  expect((await f.ctx.trueNorthWorkflow.snapshot()).definitions).toHaveLength(1)
})
it('opens bound title/date fields, requires human money fields and confirms the paired command once under overlap', async () => {
  const f = await fixture(),
    { workspace, event, completion } = await openTemplateReview(f.ctx)
  expect(workspace.state).toMatchObject({ title: event.payload.title, occurredAt: event.payload.occurredAt })
  expect(workspace.state.amount).toBeUndefined()
  expect(workspace.state.currency).toBeUndefined()
  const sourceTodo = (await f.ctx.trueNorthGrowth.snapshot()).todos[0]
  if (!sourceTodo) throw new Error('Expected the actual completed source todo')
  expect(
    await f.ctx.trueNorthGrowth.execute(
      {
        kind: 'updateTodo',
        id: sourceTodo.id,
        expectedRevision: sourceTodo.revision,
        input: { name: 'Renamed after completion' },
      },
      brandString<GrowthCommandId>('independent-source-edit'),
    ),
  ).toMatchObject({ status: 'applied' })
  expect((await f.ctx.trueNorthExpense.snapshot({})).transactions).toEqual([])
  expect(
    await f.ctx.trueNorthWorkflow.confirmWorkspace(workspace.id, workspace.revision, workspace.state),
  ).toMatchObject({ status: 'rejected' })
  expect((await f.ctx.trueNorthExpense.snapshot({})).transactions).toEqual([])
  const fresh = (await f.ctx.trueNorthWorkflow.snapshot()).workspaces.find(row => row.id === workspace.id)
  if (!fresh) throw new Error('Expected the editable rejected confirmation')
  const reviewed = await saveTemplateReview(f.ctx, fresh)
  const results = await Promise.all([
    f.ctx.trueNorthWorkflow.confirmWorkspace(reviewed.id, reviewed.revision, reviewed.state),
    f.ctx.trueNorthWorkflow.confirmWorkspace(reviewed.id, reviewed.revision, reviewed.state),
  ])
  expect(results.map(row => row.status)).toEqual(['applied', 'applied'])
  expect(results[1]).toEqual(results[0])
  expect(await f.ctx.trueNorthWorkflow.confirmWorkspace(reviewed.id, reviewed.revision, reviewed.state)).toMatchObject({
    status: 'noop',
  })
  await f.ctx.trueNorthWorkflow.recover()
  const transactions = (await f.ctx.trueNorthExpense.snapshot({})).transactions
  expect(transactions).toHaveLength(1)
  expect(transactions[0]).toMatchObject({
    amount: 12.5,
    currency: 'CNY',
    description: event.payload.title,
    transactionDateTime: event.payload.occurredAt,
  })
  expect(await f.ctx.trueNorthGrowth.execute(completion.command, completion.commandId)).toMatchObject({
    status: 'noop',
  })
  await f.ctx.trueNorthWorkflow.recover()
  const snapshot = await f.ctx.trueNorthWorkflow.snapshot(),
    plan = snapshot.plans[0]
  expect(snapshot.plans).toHaveLength(1)
  expect(plan?.status).toBe('completed')
  if (!plan) throw new Error('Expected the completed native plan')
  expect(await f.ctx.trueNorthWorkflow.rollback(plan.id, plan.revision, true)).toMatchObject({ status: 'applied' })
  expect((await f.ctx.trueNorthExpense.snapshot({})).transactions).toEqual([])
  expect((await f.ctx.trueNorthGrowth.snapshot()).todos[0]?.status).toBe('done')
  expect((await f.ctx.trueNorthGrowth.snapshot()).todos[0]?.name).toBe('Renamed after completion')
  expect(await f.ctx.trueNorthWorkflow.rollback(plan.id, plan.revision, true)).toMatchObject({ status: 'noop' })
})
it('keeps an independently edited transaction when the original plan inverse has an old revision', async () => {
  const f = await fixture(),
    { workspace } = await openTemplateReview(f.ctx),
    reviewed = await saveTemplateReview(f.ctx, workspace)
  expect(await f.ctx.trueNorthWorkflow.confirmWorkspace(reviewed.id, reviewed.revision, reviewed.state)).toMatchObject({
    status: 'applied',
  })
  const row = (await f.ctx.trueNorthExpense.snapshot({})).transactions[0]
  if (!row) throw new Error('Expected the confirmed ledger write')
  expect(
    await f.ctx.trueNorthExpense.execute(
      {
        kind: 'updateTransaction',
        id: row.id,
        expectedRevision: row.revision,
        input: { description: 'Independent ledger edit' },
      },
      brandString<ExpenseCommandId>('independent-ledger-edit'),
    ),
  ).toMatchObject({ status: 'applied' })
  const plan = (await f.ctx.trueNorthWorkflow.snapshot()).plans[0]
  if (!plan) throw new Error('Expected the owning template plan')
  expect(await f.ctx.trueNorthWorkflow.rollback(plan.id, plan.revision, true)).toMatchObject({ status: 'conflict' })
  expect((await f.ctx.trueNorthExpense.snapshot({})).transactions[0]).toMatchObject({
    id: row.id,
    revision: 2,
    description: 'Independent ledger edit',
  })
  expect((await f.ctx.trueNorthWorkflow.snapshot()).tickets[0]).toMatchObject({ phase: 'compensation', status: 'open' })
})
