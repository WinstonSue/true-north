/** Process-local interruption over the native ledger and one-off queue owner. */
import { boot } from '@deepseek-ai/dsh-app-boot'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type {} from '@deepseek-ai/dsh-true-north-expense'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { ExpenseCommandId, ExpenseCommandResult, TransactionId } from '@deepseek-ai/dsh-true-north-expense/types'

const config = process.argv[2],
  stage = process.argv[3]
if (!config || !['seed', 'recover', 'rollback', 'replay'].includes(stage ?? ''))
  throw new Error('One-off queue fixture requires a config and seed/recover/rollback/replay stage')
const ctx = await boot('true-north-one-off-queue-fixture', config)
const compositionId = brandString<W.WorkflowCompositionId>('process-one-off-queue')
const command = brandString<W.WorkflowContributionId>('fixture.book')
const inverse = brandString<W.WorkflowContributionId>('fixture.undo')
const gate = brandString<W.WorkflowContributionId>('fixture.review')
const source = brandString<W.WorkflowWorkspaceSourceId>('fixture.proposal')
const inputSchema: W.JsonSchemaObject = {
  type: 'object',
  properties: { amount: { type: 'number' }, title: { type: 'string' }, description: { type: 'string' } },
  required: ['amount', 'title'],
  additionalProperties: false,
}
function receipt(
  value: ExpenseCommandResult,
): W.WorkflowCommandResult & { resource: W.ResourceRef; output: W.WorkflowFields } {
  if (value.status !== 'applied' && value.status !== 'noop') throw new Error(JSON.stringify(value))
  const shared = {
    resource: { uri: value.resource.uri, revision: String(value.resource.revision) },
    output: { ...value.output },
  }
  return value.status === 'noop'
    ? { ...shared, status: 'noop', reason: 'idempotentReplay' }
    : { ...shared, status: 'applied' }
}
const external = new Map<string, W.WorkflowSourceWorkspace>()
let sourceReads = 0
const booked: { key: string; amount: number; status: string }[] = []
const reversed: string[] = []

async function report(rollback: string | null = null): Promise<Record<string, unknown>> {
  const latest = await ctx.trueNorthWorkflow.snapshot(),
    ledger = await ctx.trueNorthExpense.snapshot({})
  const first = ledger.transactions.find(value => value.description === 'Queued first')
  const second = ledger.transactions.find(value => value.description.startsWith('Queued second'))
  return {
    stage,
    status: latest.plans[0]?.status,
    plans: latest.plans.length,
    definitions: latest.definitions.length,
    associations: latest.associations.length,
    events: latest.events.length,
    workspace: latest.workspaces[0]?.status,
    sourcesFrozen: latest.nodes.filter(value => value.sourceRevision === 3).length,
    sourceReads,
    ledgerCount: ledger.transactions.length,
    externalCount: ledger.transactions.filter(value => value.description.startsWith('External ')).length,
    firstAmount: first?.amount ?? null,
    secondAmount: second?.amount ?? null,
    previousReceiptBound: second ? second.description.includes(first?.id ?? 'missing') : null,
    booked,
    reversed,
    rollback,
  }
}

async function crashAfterCommit(): Promise<never> {
  const value = await report()
  return new Promise<never>((_resolve, reject) => {
    process.stdout.write(`NATIVE_COMPOSITION_QUEUE:${JSON.stringify(value)}\n`, (error) => {
      if (error) reject(error)
      else process.exit(42)
    })
  })
}
try {
  if (stage === 'seed')
    for (const [key, amount] of [
      ['first', 10],
      ['second', 20],
    ] as const) {
      const value = receipt(
        await ctx.trueNorthExpense.execute(
          {
            kind: 'createTransaction',
            input: {
              type: 'expense',
              amount,
              currency: 'CNY',
              description: `External ${key}`,
              category: 'dining',
              transactionDateTime: '2026-10-01T04:00:00Z',
            },
          },
          brandString<ExpenseCommandId>(`external-${key}`),
        ),
      )
      external.set(key, {
        title: `External ${key}`,
        kind: 'fixture.expense',
        revision: 3,
        phase: 'applied',
        input: { amount },
        receipt: { resource: value.resource, output: value.output },
      })
    }
  ctx.effect(() =>
    ctx.trueNorthWorkflow.registerProvider({
      namespace: 'fixture',
      workspaceSources: {
        proposal: {
          async resolve(key) {
            sourceReads++
            if (stage !== 'seed') throw new Error('Restart must retain adopted source receipts')
            return external.get(key) ?? null
          },
        },
      },
      workspaces: { review: { inputSchema, producesCommand: command } },
      commands: {
        book: {
          inputSchema,
          compensate: inverse,
          outputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
          async execute(input, context) {
            const result = receipt(
              await ctx.trueNorthExpense.execute(
                {
                  kind: 'createTransaction',
                  input: {
                    type: 'expense',
                    amount: Number(input.amount),
                    currency: 'CNY',
                    category: 'dining',
                    description: `${input.title as string}${input.description ? ` | ${input.description as string}` : ''}`,
                    transactionDateTime: '2026-10-01T04:00:00Z',
                  },
                },
                brandString<ExpenseCommandId>(context.idempotencyKey),
              ),
            )
            booked.push({ key: context.idempotencyKey, amount: input.amount as number, status: result.status })
            if (stage === 'seed') return crashAfterCommit()
            return result
          },
        },
        undo: {
          inputSchema: {
            type: 'object',
            properties: { uri: { type: 'string' }, expectedRevision: { type: 'string' } },
            required: ['uri', 'expectedRevision'],
          },
          async execute(input, context) {
            const result = receipt(
              await ctx.trueNorthExpense.execute(
                {
                  kind: 'deleteTransaction',
                  id: brandString<TransactionId>((input.uri as string).replace('tn://expense/transactions/', '')),
                  expectedRevision: Number(input.expectedRevision),
                },
                brandString<ExpenseCommandId>(context.idempotencyKey),
              ),
            )
            reversed.push(input.uri as string)
            return result
          },
        },
      },
    }),
  )
  await ctx.trueNorthWorkflow.recover()
  if (stage === 'seed') {
    const drafted = await ctx.trueNorthWorkflow.composeDraft(compositionId, {
      title: 'Process queue with reviewed first action',
      nodes: ['first', 'second'].map(key => ({
        key,
        workspace: { source, id: brandString<W.WorkflowSourceWorkspaceId>(key) },
      })),
      edges: [
        {
          key: 'receipts',
          from: 'first',
          to: 'second',
          interactionId: gate,
          commands: [
            {
              commandId: command,
              input: { title: 'Queued first' },
              bindings: [{ from: 'nodes.first.input.amount', to: 'input.amount' }],
            },
            {
              commandId: command,
              input: { title: 'Queued second', amount: 4 },
              bindings: [{ from: 'previous.output.id', to: 'input.description' }],
            },
          ],
        },
      ],
    })
    if (drafted.status !== 'updated') throw new Error(JSON.stringify(drafted))
    const activated = await ctx.trueNorthWorkflow.activateComposition(compositionId, 1, true)
    if (activated.status !== 'updated') throw new Error(JSON.stringify(activated))
    const workspace = (await ctx.trueNorthWorkflow.snapshot()).workspaces[0]
    if (!workspace) throw new Error('Expected a native confirmation before queue execution')
    await ctx.trueNorthWorkflow.confirmWorkspace(workspace.id, workspace.revision, {
      ...workspace.state,
      amount: 3,
    })
    throw new Error('The seed process must exit before the workflow can acknowledge its committed ledger effect')
  } else {
    const replay = await ctx.trueNorthWorkflow.activateComposition(compositionId, 1, true)
    if (replay.status !== 'updated') throw new Error(JSON.stringify(replay))
  }
  const view = await ctx.trueNorthWorkflow.snapshot(),
    plan = view.plans[0]
  if (!plan || plan.origin.kind !== 'composition') throw new Error('Expected one frozen one-off plan')
  let rollback: string | null = null
  if (stage === 'rollback') rollback = (await ctx.trueNorthWorkflow.rollback(plan.id, plan.revision, true)).status
  console.log(`NATIVE_COMPOSITION_QUEUE:${JSON.stringify(await report(rollback))}`)
} finally {
  await ctx.fiber.dispose()
}
