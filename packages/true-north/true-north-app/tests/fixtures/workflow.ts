/** Test-only domain contribution over native services; source and built Loader paths share this driver. */
import { boot } from '@deepseek-ai/dsh-app-boot'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type {} from '@deepseek-ai/dsh-true-north-expense'
import type * as T from '@deepseek-ai/dsh-true-north-workflow/types'
import type { ExpenseCommandId, ExpenseCommandResult, TransactionId } from '@deepseek-ai/dsh-true-north-expense/types'

const configPath = process.argv[2],
  stage = process.argv[3]
if (!configPath || (stage !== 'seed' && stage !== 'read'))
  throw new Error('Workflow fixture requires config and seed/read stage')
const ctx = await boot('true-north-workflow-fixture', configPath)
const id = (value: string) => brandString<T.WorkflowContributionId>(`fixture.${value}`)
const amountSchema: T.JsonSchemaObject = {
  type: 'object',
  properties: { amount: { type: 'number' } },
  required: ['amount'],
  additionalProperties: false,
}
const owner: T.WorkflowResourceOwner = {
  namespace: 'fixture',
  kind: 'source',
  id: brandString<T.WorkflowOwnerResourceId>('first'),
}

function receipt(result: ExpenseCommandResult): T.WorkflowCommandResult {
  if (result.status !== 'applied' && result.status !== 'noop') throw new Error(JSON.stringify(result))
  return {
    status: result.status,
    ...(result.status === 'noop' ? { reason: 'idempotentReplay' as const } : {}),
    resource: { uri: result.resource.uri, revision: String(result.resource.revision) },
    output: { id: result.output.id ?? null },
  } as T.WorkflowCommandResult
}

try {
  ctx.effect(() =>
    ctx.trueNorthWorkflow.registerProvider({
      namespace: 'fixture',
      resources: {
        source: {
          nameKey: 'fixture.source',
          search: async () => ({ items: [{ id: owner.id, title: 'Fixture source' }], nextOffset: null }),
          resolve: async resourceId => (resourceId === owner.id ? { id: owner.id, title: 'Fixture source' } : null),
        },
      },
      events: { requested: { payloadSchema: amountSchema } },
      workspaces: { review: { inputSchema: amountSchema, producesCommand: id('book') } },
      commands: {
        book: {
          inputSchema: amountSchema,
          compensate: id('undo'),
          execute: async (input, context) => {
            const result = await ctx.trueNorthExpense.execute(
              {
                kind: 'createTransaction',
                input: {
                  type: 'expense',
                  amount: Number(input.amount),
                  currency: 'CNY',
                  description: 'Reviewed fixture',
                  category: 'dining',
                  transactionDateTime: '2026-10-01T04:00:00.000Z',
                },
              },
              brandString<ExpenseCommandId>(context.idempotencyKey),
            )
            const committed = receipt(result)
            return stage === 'seed' ? { status: 'unconfirmed', reason: 'execution' } : committed
          },
        },
        undo: {
          inputSchema: {
            type: 'object',
            properties: { uri: { type: 'string' }, expectedRevision: { type: 'string', pattern: '^[0-9]+$' } },
            required: ['uri', 'expectedRevision'],
            additionalProperties: false,
          },
          execute: async (input, context) =>
            receipt(
              await ctx.trueNorthExpense.execute(
                {
                  kind: 'deleteTransaction',
                  id: brandString<TransactionId>((input.uri as string).replace('tn://expense/transactions/', '')),
                  expectedRevision: Number(input.expectedRevision),
                },
                brandString<ExpenseCommandId>(context.idempotencyKey),
              ),
            ),
        },
      },
    }),
  )
  await ctx.trueNorthWorkflow.recover()
  if (stage === 'seed') {
    const graph: T.WorkflowDefinitionGraph = {
      schemaVersion: 1,
      start: { eventContributionId: id('requested') },
      rollbackPolicy: 'confirmThenCompensate',
      bindings: [],
      nodes: [
        { key: 'review', kind: 'workspace', contributionId: id('review'), config: { amount: 1 } },
        { key: 'book', kind: 'command', contributionId: id('book'), config: { amount: 1 } },
      ],
      edges: [
        { key: 'sr', from: 'start', to: 'review' },
        { key: 'rb', from: 'review', to: 'book' },
      ],
    }
    const draft = await ctx.trueNorthWorkflow.createDefinition({ title: 'Fixture expense', graph })
    if (draft.status !== 'updated') throw new Error(JSON.stringify(draft))
    const published = await ctx.trueNorthWorkflow.publishDefinition(draft.value.id, draft.value.revision)
    if (published.status !== 'updated') throw new Error(JSON.stringify(published))
    const associated = await ctx.trueNorthWorkflow.associate({
      owner,
      expectedRevision: null,
      definitionId: draft.value.id,
      versionPolicy: 'latest_published',
      pinnedVersion: null,
      enabled: true,
    })
    if (associated.status !== 'updated') throw new Error(JSON.stringify(associated))
    await ctx.trueNorthWorkflow.emit({
      id: brandString<T.WorkflowEventId>('requested-once'),
      type: id('requested'),
      owners: [owner],
      payload: { amount: 1 },
    })
    await ctx.trueNorthWorkflow.recover()
    const workspace = (await ctx.trueNorthWorkflow.snapshot()).workspaces[0]!
    const result = await ctx.trueNorthWorkflow.confirmWorkspace(workspace.id, workspace.revision, { amount: 12.3 })
    if (result.status !== 'unconfirmed') throw new Error(JSON.stringify(result))
  }
  const view = await ctx.trueNorthWorkflow.snapshot(),
    ledger = await ctx.trueNorthExpense.snapshot({})
  const plan = view.plans[0]!
  const report = {
    stage,
    before: plan.status,
    transactions: ledger.transactions.length,
    plans: view.plans.length,
    workspace: view.workspaces[0]?.status,
    total: ledger.totals[0]?.expense,
  }
  if (stage === 'read') {
    const rollback = await ctx.trueNorthWorkflow.rollback(plan.id, plan.revision, true)
    console.log(
      `TRUE_NORTH_WORKFLOW:${JSON.stringify({ ...report, rollback: rollback.status, after: (await ctx.trueNorthWorkflow.snapshot()).plans[0]?.status, remaining: (await ctx.trueNorthExpense.snapshot({})).transactions.length })}`,
    )
  } else console.log(`TRUE_NORTH_WORKFLOW:${JSON.stringify(report)}`)
} finally {
  await ctx.fiber.dispose()
}
