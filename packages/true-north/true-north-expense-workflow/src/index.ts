/** Native ledger capabilities for published business workflows and reviewed workspaces. */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { z } from 'zod'
import schema from '@deepseek-ai/schemastery'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { todoCompleteExpenseConfirm } from './templates.ts'
import { ExpenseWorkflowRelay } from './relay.ts'
import type { RelayConfig } from './relay.ts'
import type {} from '@deepseek-ai/dsh-true-north-expense'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type {
  ExpenseCommandId,
  ExpenseCommandResult,
  ExpenseReceipt,
  ExpenseTransaction,
  TransactionId,
} from '@deepseek-ai/dsh-true-north-expense/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'

export const name = 'true-north-expense-workflow'
export const inject = ['trueNorthExpense', 'trueNorthWorkflow']

/** Bounded event batches and retry pacing for the continuing ledger relay. */
export interface Config extends RelayConfig {}
export const Config: schema<Config> = schema.object({
  eventBatchSize: schema.number().min(1).step(1).default(100),
  retryDelayMs: schema.number().min(1).step(1).default(1000),
})

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Pending ledger facts remain stored while their delivery cannot complete. */
    'expense/workflow-delivery': Record<string, never>
  }
}

const createInput = z
  .object({
    amount: z.number().positive(),
    currency: z.string().regex(/^[A-Z]{3}$/u),
    title: z.string().optional(),
    description: z.string().optional(),
    category: z.string().optional(),
    tags: z.array(z.string()).optional(),
    occurredAt: z.iso.datetime({ offset: true }).optional(),
    transactionType: z.enum(['income', 'expense']).optional(),
  })
  .strict()
const deleteInput = z.object({ uri: z.string().min(1), expectedRevision: z.string().regex(/^[1-9]\d*$/u) }).strict()
const contribution = (id: string): W.WorkflowContributionId => brandString<W.WorkflowContributionId>(`expense.${id}`)
const title = (key: string) => `trueNorthExpense.${key}`
const inputSchema = {
  type: 'object',
  properties: {
    amount: { type: 'number', exclusiveMinimum: 0, title: title('amount') },
    currency: { type: 'string', pattern: '^[A-Z]{3}$', title: title('currency') },
    title: { type: 'string', title: title('descriptionLabel') },
    description: { type: 'string', title: title('workflowNote') },
    category: { type: 'string', title: title('category') },
    tags: { type: 'array', items: { type: 'string' }, title: title('tags') },
    occurredAt: { type: 'string', title: title('date') },
    transactionType: {
      type: 'string',
      enum: ['income', 'expense'],
      default: 'expense',
      'x-enum-labels': { income: title('income'), expense: title('expense') },
      title: title('type'),
    },
  },
  required: ['amount', 'currency'],
  additionalProperties: false,
} satisfies W.JsonSchemaObject
const inverseSchema: W.JsonSchemaObject = {
  type: 'object',
  properties: {
    uri: { type: 'string', minLength: 1, title: title('workflowResource') },
    expectedRevision: { type: 'string', pattern: '^[1-9][0-9]*$', title: title('workflowRevision') },
  },
  required: ['uri', 'expectedRevision'],
  additionalProperties: false,
}

function transactionId(uri: string): TransactionId | null {
  const match = /^tn:\/\/expense\/transactions\/([^/?#]+)$/u.exec(uri)
  return match?.[1] ? brandString<TransactionId>(match[1]) : null
}
function isReceipt(value: ExpenseCommandResult): value is ExpenseReceipt {
  return value.status === 'applied' || value.status === 'noop'
}
function outcome(value: ExpenseReceipt): { status: 'applied' } | { status: 'noop'; reason: 'idempotentReplay' } {
  return value.status === 'applied' ? { status: 'applied' } : { status: 'noop', reason: 'idempotentReplay' }
}
function decision(result: Exclude<ExpenseCommandResult, ExpenseReceipt>, uri?: string): W.WorkflowCommandResult {
  switch (result.status) {
    case 'conflict':
      return {
        status: 'conflict',
        reason: 'trueNorthExpense.conflict',
        expectedRevision: String(result.expectedRevision),
        actualRevision: String(result.actualRevision),
        ...(uri ? { resource: { uri, revision: String(result.actualRevision) } } : {}),
      }
    case 'notFound':
      return { status: 'notFound', ...(uri ? { uri } : {}) }
    case 'rejected':
      return {
        status: 'rejected',
        code: result.code === 'idempotencyCollision' ? 'idempotencyCollision' : 'validation',
        reason: title(result.code),
      }
    default:
      return assertNever(result)
  }
}

function transactionResource(row: ExpenseTransaction): W.WorkflowResourceRecord {
  return {
    id: brandString<W.WorkflowOwnerResourceId>(row.id),
    title: row.description,
    ...(!row.description ? { titleKey: title('workflowUnnamedTransaction') } : {}),
    detail: `${row.amount} ${row.currency ?? ''} · ${row.transactionDateTime}`,
  }
}

/**
 * Register domain-owned ledger actions; the workflow service owns their orchestration only.
 * @param ctx - Owner of ledger persistence and reversible capability registration.
 * @param config - Bounded batch size and retry pacing for durable event delivery.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.effect(
    () =>
      ctx.trueNorthWorkflow.registerProvider({
        namespace: 'expense',
        templates: { todoCompleteExpenseConfirm },
        resources: {
          ledger: {
            nameKey: title('title'),
            search(query, signal) {
              signal.throwIfAborted()
              const text = query.text.toLowerCase()
              const matches =
                !text ||
                ['personal', 'ledger', '个人', '账本'].some(word => word.includes(text) || text.includes(word))
              return Promise.resolve({
                items:
                  query.offset === 0 && matches
                    ? [
                      {
                        id: brandString<W.WorkflowOwnerResourceId>('personal'),
                        title: '',
                        titleKey: title('workflowLedger'),
                      },
                    ]
                    : [],
                nextOffset: null,
              })
            },
            resolve(id, signal) {
              signal.throwIfAborted()
              return Promise.resolve(id === 'personal' ? { id, title: '', titleKey: title('workflowLedger') } : null)
            },
          },
          transaction: {
            nameKey: title('transactions'),
            async search(query, signal) {
              signal.throwIfAborted()
              const page = await ctx.trueNorthExpense.searchTransactions(query.text, query.offset, query.limit)
              return { items: page.items.map(transactionResource), nextOffset: page.nextOffset }
            },
            async resolve(id, signal) {
              signal.throwIfAborted()
              const row = await ctx.trueNorthExpense.transaction(brandString<TransactionId>(id))
              return row ? transactionResource(row) : null
            },
          },
        },
        events: {
          transactionBooked: {
            nameKey: title('workflowBooked'),
            payloadSchema: {
              type: 'object',
              properties: { title: { type: 'string', title: title('descriptionLabel') } },
              required: ['title'],
              additionalProperties: false,
            },
          },
          transactionDeleted: {
            nameKey: title('workflowDeleted'),
            payloadSchema: {
              type: 'object',
              properties: { entityId: { type: 'string', title: title('workflowRecord') } },
              required: ['entityId'],
              additionalProperties: false,
            },
          },
          transactionUpdated: {
            nameKey: title('workflowUpdated'),
            payloadSchema: {
              type: 'object',
              properties: { title: { type: 'string', title: title('descriptionLabel') } },
              required: ['title'],
              additionalProperties: false,
            },
          },
        },
        workspaces: {
          draftTransaction: {
            nameKey: title('workflowReview'),
            descriptionKey: title('workflowReviewDescription'),
            producesCommand: contribution('createTransaction'),
            inputSchema: { ...inputSchema, properties:{ ...inputSchema.properties,currency:{ type:'string',pattern:'^[A-Z]{3}$',title:title('currency'),default:'CNY' } },required: [] },
          },
        },
        commands: {
          createTransaction: {
            nameKey: title('workflowCreate'),
            descriptionKey: title('workflowCreateDescription'),
            inputSchema,
            outputSchema: {
              type: 'object',
              properties: { id: { type: 'string', title: title('workflowRecord') } },
              required: ['id'],
              additionalProperties: false,
            },
            compensate: contribution('deleteTransaction'),
            async execute(input, context) {
              const parsed = createInput.safeParse(input)
              if (!parsed.success)
                return { status: 'rejected', code: 'validation', reason: 'trueNorthExpense.workflowReviewDescription' }
              const value = parsed.data,
                type = value.transactionType ?? 'expense'
              const result = await ctx.trueNorthExpense.execute(
                {
                  kind: 'createTransaction',
                  input: {
                    type,
                    amount: value.amount,
                    currency: value.currency,
                    category: value.category ?? (type === 'income' ? 'other_income' : 'other_expense'),
                    description: [value.title, value.description].filter(text => text?.length).join('\n'),
                    tags: value.tags ?? [],
                    transactionDateTime: value.occurredAt ?? context.occurredAt,
                  },
                },
                brandString<ExpenseCommandId>(context.idempotencyKey),
              )
              if (!isReceipt(result)) return decision(result)
              if (!result.output.id) return { status: 'unconfirmed', reason: 'invalid-result' }
              const resource = { uri: result.resource.uri, revision: String(result.resource.revision) }
              return {
                ...outcome(result),
                resource,
                output: { id: result.output.id },
              }
            },
            async readCurrent(uri) {
              const id = transactionId(uri)
              if (!id) return null
              const row = await ctx.trueNorthExpense.transaction(id)
              return row ? { resource: { uri, revision: String(row.revision) }, output: { id: row.id } } : null
            },
          },
          deleteTransaction: {
            nameKey: title('workflowDelete'),
            descriptionKey: title('workflowDeleteDescription'),
            inputSchema: inverseSchema,
            outputSchema: {
              type: 'object',
              properties: { id: { type: 'string', title: title('workflowRecord') } },
              additionalProperties: false,
            },
            async execute(input, context) {
              const parsed = deleteInput.safeParse(input)
              if (!parsed.success)
                return { status: 'rejected', code: 'validation', reason: 'trueNorthExpense.workflowRevision' }
              const id = transactionId(parsed.data.uri),
                revision = Number(parsed.data.expectedRevision)
              if (!id || !Number.isSafeInteger(revision))
                return { status: 'rejected', code: 'validation', reason: 'trueNorthExpense.workflowResource' }
              const result = await ctx.trueNorthExpense.execute(
                { kind: 'deleteTransaction', id, expectedRevision: revision },
                brandString<ExpenseCommandId>(context.idempotencyKey),
              )
              if (!isReceipt(result)) return decision(result, parsed.data.uri)
              const resource = { uri: result.resource.uri, revision: String(result.resource.revision) }
              return {
                ...outcome(result),
                resource,
                output: { id },
              }
            },
          },
        },
      }),
    'expense: workflow capabilities',
  )
  ctx.effect(() => {
    const relay = new ExpenseWorkflowRelay(
      {
        pending: limit => ctx.trueNorthExpense.pendingEvents(limit),
        acknowledge: id => ctx.trueNorthExpense.acknowledgeEvent(id),
        origin: key => ctx.trueNorthWorkflow.commandOrigin(key),
        emit: event => ctx.trueNorthWorkflow.emit(event),
        report: (error) => {
          ctx.logger.error(
            new RemoteError(
              'expense/workflow-delivery',
              'Ledger event delivery is paused; pending facts are retained and will be retried',
              {},
              { cause: error },
            ),
          )
        },
      },
      config,
    )
    const unobserve = ctx.trueNorthExpense.observeChanges(() => {
      relay.notify()
    })
    relay.start()
    return async () => {
      unobserve()
      await relay.close()
    }
  }, 'expense: durable workflow event delivery')
}
