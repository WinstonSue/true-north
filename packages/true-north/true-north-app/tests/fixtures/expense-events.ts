/** Production ledger outbox recovery across native Loader process boundaries. */
import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { boot } from '@deepseek-ai/dsh-app-boot'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type {} from '@deepseek-ai/dsh-true-north-expense'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { ExpenseCommandId } from '@deepseek-ai/dsh-true-north-expense/types'

const config = process.argv[2],
  databasePath = process.argv[3],
  stage = process.argv[4]
if (!config || !databasePath || !stage || !['prepare', 'seed', 'deliver', 'replay'].includes(stage))
  throw new Error('Expense event fixture requires config, database and stage')
const ctx = await boot('expense-event-fixture', config)
const contribution = (name: string): W.WorkflowContributionId =>
  brandString<W.WorkflowContributionId>(`expense.${name}`)
let report: Record<string, unknown>
async function until(predicate: (view: W.WorkflowSnapshot) => boolean): Promise<W.WorkflowSnapshot> {
  for await (const view of ctx.trueNorthWorkflow.watch(AbortSignal.timeout(30000))) if (predicate(view)) return view
  throw new Error('Workflow observation ended before the durable milestone')
}
try {
  if (stage === 'prepare') {
    const source = await ctx.trueNorthExpense.execute(
      {
        kind: 'createTransaction',
        input: {
          type: 'expense',
          amount: 1,
          currency: 'CNY',
          category: 'other_expense',
          description: 'Source receipt',
          transactionDateTime: '2026-10-01T04:00:00.000Z',
        },
      },
      brandString<ExpenseCommandId>('source-create'),
    )
    if (source.status !== 'applied' || !source.output.id) throw new Error(JSON.stringify(source))
    const named = await ctx.trueNorthWorkflow.searchResources(
      brandString<W.WorkflowResourceKindId>('expense.transaction'),
      'source',
      0,
    )
    assert.equal(named.items.length, 1)
    assert.equal(named.items[0]?.title, 'Source receipt')
    const target = named.items[0].owner
    assert.equal((await ctx.trueNorthWorkflow.resolveResource(target))?.owner.id, source.output.id)
    assert.equal(
      await ctx.trueNorthWorkflow.resolveResource({ ...target, id: brandString<W.WorkflowOwnerResourceId>('missing') }),
      null,
    )
    await until(view => view.events.some(event => event.source?.uri === source.resource.uri))
    const created = await ctx.trueNorthWorkflow.createDefinition({
      title: 'Reviewed ledger update',
      graph: {
        schemaVersion: 1,
        start: { eventContributionId: contribution('transactionUpdated') },
        rollbackPolicy: 'confirmThenCompensate',
        nodes: [
          {
            key: 'review',
            kind: 'workspace',
            contributionId: contribution('draftTransaction'),
            config: { amount: 12.3, currency: 'USD', title: 'Reviewed action' },
          },
          { key: 'book', kind: 'command', contributionId: contribution('createTransaction') },
        ],
        edges: [
          { key: 'begin', from: 'start', to: 'review' },
          { key: 'pair', from: 'review', to: 'book' },
        ],
        bindings: [{ from: 'nodes.review.output', to: 'nodes.book.input' }],
      },
    })
    if (created.status !== 'updated') throw new Error(JSON.stringify(created))
    const published = await ctx.trueNorthWorkflow.publishDefinition(created.value.id, created.value.revision)
    if (published.status !== 'updated') throw new Error(JSON.stringify(published))
    const selection = {
      owner: { ...target, id: brandString<W.WorkflowOwnerResourceId>('missing') },
      expectedRevision: null,
      definitionId: created.value.id,
      versionPolicy: 'latest_published' as const,
      pinnedVersion: null,
      enabled: true,
    }
    assert.deepEqual(await ctx.trueNorthWorkflow.associate(selection), { status: 'notFound' })
    const unavailable = { ...selection, owner: { ...target, kind: 'retired' } }
    await assert.rejects(ctx.trueNorthWorkflow.associate(unavailable), {
      code: 'business-workflow/resource-unavailable',
    })
    const disabled = await ctx.trueNorthWorkflow.associate({ ...unavailable, enabled: false })
    assert.equal(disabled.status, 'updated')
    if (disabled.status !== 'updated' || !disabled.value) throw new Error('Expected disabled association')
    assert.equal(
      (
        await ctx.trueNorthWorkflow.associate({
          ...unavailable,
          enabled: false,
          definitionId: null,
          expectedRevision: disabled.value.revision,
        })
      ).status,
      'updated',
    )
    const association = await ctx.trueNorthWorkflow.associate({
      owner: {
        namespace: 'expense',
        kind: 'ledger',
        id: brandString<W.WorkflowOwnerResourceId>('personal'),
      },
      expectedRevision: null,
      definitionId: created.value.id,
      versionPolicy: 'latest_published',
      pinnedVersion: null,
      enabled: true,
    })
    if (association.status !== 'updated') throw new Error(JSON.stringify(association))
    report = { stage, definitions: 1, sourceCount: 1 }
  } else if (stage === 'seed') {
    const source = (await ctx.trueNorthExpense.snapshot({})).transactions[0]
    if (!source) throw new Error('Expected prepared receipt')
    const result = await ctx.trueNorthExpense.execute(
      {
        kind: 'updateTransaction',
        id: source.id,
        expectedRevision: source.revision,
        input: { description: 'Source reviewed' },
      },
      brandString<ExpenseCommandId>('source-update'),
    )
    if (result.status !== 'applied') throw new Error(JSON.stringify(result))
    const pending = await ctx.trueNorthExpense.pendingEvents(10)
    report = { stage, pending: pending.length, kind: pending[0]?.kind, revision: pending[0]?.revision }
  } else {
    let view = await until(value => value.plans.length === 1 && value.workspaces.length === 1)
    if (stage === 'replay') {
      const workspace = view.workspaces[0]!
      const result = await ctx.trueNorthWorkflow.confirmWorkspace(workspace.id, workspace.revision, workspace.state)
      if (result.status !== 'applied') throw new Error(JSON.stringify(result))
      view = await until(
        value =>
          value.plans[0]?.status === 'completed' &&
          value.events.some(
            event => event.type === contribution('transactionBooked') && event.correlationId === value.plans[0]?.id,
          ),
      )
      const plan = view.plans[0]!
      const inverse = await ctx.trueNorthWorkflow.rollback(plan.id, plan.revision, true)
      if (inverse.status !== 'applied') throw new Error(JSON.stringify(inverse))
      view = await until(
        value =>
          value.plans[0]?.status === 'rolled_back' &&
          value.events.some(
            event => event.type === contribution('transactionDeleted') && event.correlationId === plan.id,
          ),
      )
    }
    report = {
      stage,
      plans: view.plans.length,
      workspaces: view.workspaces.length,
      events: view.events.length,
      eventIds: new Set(view.events.map(event => event.id)).size,
      status: view.plans[0]?.status,
      sourceCount: (await ctx.trueNorthExpense.snapshot({})).transactions.length,
      problems: view.deliveryProblems.length,
      ...(stage === 'replay'
        ? { lineage: view.events.filter(event => event.correlationId === view.plans[0]?.id).length }
        : {}),
    }
  }
} finally {
  await ctx.fiber.dispose()
}
const database = new DatabaseSync(databasePath)
try {
  const pending = database.prepare('SELECT count(*) AS total FROM expense_event').get()?.total
  report = { ...report, retained: pending }
  if (stage === 'seed') database.exec('CREATE TABLE fixture_outbox_backup AS SELECT * FROM expense_event')
  if (stage === 'deliver') database.exec('INSERT INTO expense_event SELECT * FROM fixture_outbox_backup')
} finally {
  database.close()
}
console.log(`NATIVE_EXPENSE_EVENTS:${JSON.stringify(report)}`)
