/** Read personal money records and prepare explicitly confirmed ledger commands. */
import type { Context } from '@deepseek-ai/cordis'
import configSchema from '@deepseek-ai/schemastery'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { brandString } from '@deepseek-ai/dsh-brand'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import { boundedPage } from '@deepseek-ai/dsh-tools/pipeline'
import type {} from '@deepseek-ai/dsh-true-north-expense'
import type {} from '@deepseek-ai/dsh-true-north-business'
import type { FundId, ExpenseCommandId, ExpenseCommandResult, ExpenseFilters } from '@deepseek-ai/dsh-true-north-expense/types'
import type { BusinessCommandResult, BusinessKindId } from '@deepseek-ai/dsh-true-north-business/types'
import { transactionInput } from './schemas.ts'
import { expenseRecords } from './read.ts'

export const name = 'true-north-expense-agent'
export const inject = ['trueNorthBusiness', 'trueNorthExpense', 'tools']

/** Deployment-owned budgets for complete financial query results. */
export interface Config {
  /** Maximum records considered by one read. */
  maxResults: number
  /** Maximum UTF-8 bytes including pagination and oversized-record omissions. */
  maxOutputBytes: number
}
/** Validated read limits for the expense tools. */
export const Config: configSchema<Config> = configSchema.object({
  maxResults: configSchema.number().min(1).max(1000).step(1).default(50),
  maxOutputBytes: configSchema.number().min(1024).step(1).default(16384),
})

function commandResult(value: ExpenseCommandResult): BusinessCommandResult {
  switch (value.status) {
    case 'applied': case 'noop': return { status: value.status, resource: { uri: value.resource.uri, revision: String(value.resource.revision) }, output: { ...value.output } }
    case 'conflict': return { status: 'conflict', expectedRevision: String(value.expectedRevision), actualRevision: String(value.actualRevision) }
    case 'notFound': return { status: 'notFound' }
    case 'rejected': return value
    default: return assertNever(value)
  }
}

/**
 * Register financial reads and proposal-only transaction creation.
 * @param ctx - Owner of reversible tool and confirmation-kind registrations.
 * @param config - Explicit complete-result budgets.
 */
export function apply(ctx: Context, config: Config): void {
  const kind = brandString<BusinessKindId>('expense.create-transaction')
  ctx.effect(() => ctx.trueNorthBusiness.registerKind({ id: kind, schema: transactionInput, async execute(input, id) {
    if (!input.currency) return { status: 'rejected', code: 'currencyRequired' }
    return commandResult(await ctx.trueNorthExpense.execute({ kind: 'createTransaction', input: {
      ...(input.accountId ? { accountId: brandString<FundId>(input.accountId) } : {}),
      type: input.transactionType, amount: input.amount, currency: input.currency, category: input.category,
      description: input.note ? `${input.title}\n${input.note}` : input.title, tags: input.tags, transactionDateTime: input.occurredAt,
    } }, brandString<ExpenseCommandId>(id)))
  } }))
  ctx.tools.register(defineTool({
    name: 'read_expenses', description: 'Read personal income, expenses, category budgets or currency-separated totals. Continue with nextOffset; inspect oversized omitted records in the ledger.',
    parameters: {
      collection: { type: 'string', enum: ['transactions', 'budgets', 'totals', 'categories'], required: true },
      currency: { type: 'string', description: 'Three-letter currency code, or unconfirmed for records without a currency; omit for all currencies.' },
      type: { type: 'string', enum: ['income', 'expense'], description: 'Filter transactions and totals.' },
      categories: { type: 'array', items: { type: 'string' }, description: 'Category ids from a categories read; filters transactions and totals.' },
      tags: { type: 'array', items: { type: 'string' }, description: 'Match any listed tag in transactions and totals.' },
      from: { type: 'string', description: 'Inclusive YYYY-MM-DD in mainland-China calendar time; filters transactions and totals.' },
      to: { type: 'string', description: 'Inclusive YYYY-MM-DD in mainland-China calendar time; filters transactions and totals.' },
      query: { type: 'string', description: 'Search transaction descriptions, categories and tags.' },
      offset: { type: 'integer', description: 'Zero-based result index; defaults to zero.' },
      limit: { type: 'integer', description: `Records from 1 to ${config.maxResults}; defaults to ${config.maxResults}.` },
    },
    output: { schema: { type: 'object', additionalProperties: false, properties: {
      collection: { type: 'string', required: true }, total: { type: 'integer', required: true }, offset: { type: 'integer', required: true },
      nextOffset: { oneOf: [{ type: 'integer' }, { type: 'null' }], required: true },
      records: { type: 'array', items: { type: 'json' }, required: true }, omittedIds: { type: 'array', items: { type: 'string' }, required: true },
    } }, render: (_args, result) => [{ type: 'text', text: JSON.stringify(result) }] },
    async execute(args) {
      const offset = args.offset ?? 0, limit = args.limit ?? config.maxResults
      if (offset < 0 || !Number.isSafeInteger(offset) || limit < 1 || limit > config.maxResults) throw new ToolArgsError([`offset must be a nonnegative safe integer and limit must be from 1 to ${config.maxResults}.`])
      const filter: ExpenseFilters = {
        ...(args.currency ? { currency: args.currency === 'unconfirmed' ? null : args.currency } : {}),
        ...(args.type ? { type: args.type } : {}),
        ...(args.categories ? { categories: args.categories } : {}),
        ...(args.tags ? { tags: args.tags } : {}),
        ...(args.from ? { from: args.from } : {}),
        ...(args.to ? { to: args.to } : {}),
        ...(args.query ? { query: args.query } : {}),
      }
      const snapshot = await ctx.trueNorthExpense.snapshot(filter)
      return boundedPage(expenseRecords(snapshot, args.collection), args.collection, offset, limit, config.maxOutputBytes, 'expense')
    },
    presentCall: args => ({ card: 'generic', title: 'Read expenses', kind: 'read', rawInput: args.query ?? args.collection }),
    presentResult: () => ({ card: 'generic', title: 'Ledger records' }), isConcurrencySafe: () => true,
  }))
  ctx.tools.register(defineTool({
    name: 'suggest_transaction', description: 'Propose an income or expense for user review and confirmation. Currency must come from explicit evidence; omit it when unknown so the user can select it.',
    parameters: {
      title: { type: 'string', required: true, description: 'Short transaction description.' },
      amount: { type: 'number', required: true, description: 'Positive amount in the stated currency, without conversion.' },
      currency: { type: 'string', description: 'Explicit three-letter currency code; never infer it from language or location.' },
      transactionType: { type: 'string', enum: ['income', 'expense'], required: true },
      category: { type: 'string', required: true, description: 'Category id from read_expenses, matching the transaction type.' },
      occurredAt: { type: 'string', description: 'ISO 8601 date and time with offset; omitted means proposal creation time.' },
      note: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } },
    },
    output: { schema: { type: 'object', additionalProperties: false, properties: {
      suggestionId: { type: 'string', required: true }, state: { type: 'string', const: 'awaiting_confirmation', required: true },
    } }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    async execute(args, execution) {
      const parsed = transactionInput.omit({ accountId: true }).safeParse({ currency:'CNY', ...args, occurredAt: args.occurredAt ?? new Date().toISOString() })
      if (!parsed.success) throw new ToolArgsError([parsed.error.message])
      const proposal = await ctx.trueNorthBusiness.propose(kind, parsed.data.title, parsed.data, execution)
      return { suggestionId: proposal.id, state: 'awaiting_confirmation' as const }
    },
    presentCall: args => ({ card: 'generic', title: 'Suggest transaction', kind: 'other', rawInput: args.title }),
    presentResult: () => ({ card: 'generic', title: 'Transaction ready for review' }),
  }))
}
