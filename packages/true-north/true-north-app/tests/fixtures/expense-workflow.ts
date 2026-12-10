/** Test-only interruption state over the production provider and its real SQLite files. */
import { DatabaseSync } from 'node:sqlite'
import { boot } from '@deepseek-ai/dsh-app-boot'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type {} from '@deepseek-ai/dsh-true-north-expense'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'

const config = process.argv[2],
  databasePath = process.argv[3],
  stage = process.argv[4]
if (!config || !databasePath || (stage !== 'seed' && stage !== 'read'))
  throw new Error('Expense workflow fixture requires config, database and stage')
const id = brandString<W.WorkflowCommandKey>('native-expense-create')
const ctx = await boot('expense-workflow-fixture', config)
let report: Record<string, unknown>
try {
  const result = await ctx.trueNorthWorkflow.runCommand({
    commandId: brandString<W.WorkflowContributionId>('expense.createTransaction'),
    idempotencyKey: id,
    input: { amount: 12.3, currency: 'USD', title: 'Native contribution', transactionType: 'expense' },
  })
  if ((result.status !== 'applied' && result.status !== 'noop') || !result.resource)
    throw new Error(JSON.stringify(result))
  const ledger = await ctx.trueNorthExpense.snapshot({}),
    row = ledger.transactions[0]
  const file = new DatabaseSync(databasePath, { readOnly: true })
  let createdAt: string
  try {
    const record = file.prepare('SELECT value FROM workflow_attempt WHERE key = ?').get(id)
    if (typeof record?.value !== 'string') throw new Error('Expected persisted workflow attempt')
    const attempt: unknown = JSON.parse(record.value)
    if (!attempt || typeof attempt !== 'object' || !('createdAt' in attempt) || typeof attempt.createdAt !== 'string')
      throw new Error('Expected durable admission time')
    createdAt = attempt.createdAt
  } finally {
    file.close()
  }
  report = {
    stage,
    status: result.status,
    count: ledger.transactions.length,
    defaultTimeMatches: row?.transactionDateTime === createdAt,
    currency: row?.currency,
    amount: row?.amount,
  }
  if (stage === 'read') {
    const removed = await ctx.trueNorthWorkflow.runCommand({
      commandId: brandString<W.WorkflowContributionId>('expense.deleteTransaction'),
      idempotencyKey: brandString<W.WorkflowCommandKey>('native-expense-delete'),
      input: { uri: result.resource.uri, expectedRevision: result.resource.revision },
    })
    report = {
      ...report,
      removed: removed.status,
      remaining: (await ctx.trueNorthExpense.snapshot({})).transactions.length,
    }
  }
} finally {
  await ctx.fiber.dispose()
}
if (stage === 'seed') {
  const file = new DatabaseSync(databasePath)
  try {
    file
      .prepare(
        "UPDATE workflow_attempt SET value = json_set(value, '$.status', 'running', '$.result', NULL) WHERE key = ?",
      )
      .run(id)
  } finally {
    file.close()
  }
}
console.log(`NATIVE_EXPENSE_WORKFLOW:${JSON.stringify(report)}`)
