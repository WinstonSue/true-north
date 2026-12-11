/** Read physical stock and prepare human-reviewed inventory commands. */
import type { Context } from '@deepseek-ai/cordis'
import configSchema from '@deepseek-ai/schemastery'
import { brandString } from '@deepseek-ai/dsh-brand'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import type { BusinessCommandResult, BusinessKindId } from '@deepseek-ai/dsh-true-north-business/types'
import type {} from '@deepseek-ai/dsh-true-north-business'
import type {} from '@deepseek-ai/dsh-true-north-inventory'
import type { InventoryCommandId, InventoryCommandResult, InventoryItemId, InventoryLocationId } from '@deepseek-ai/dsh-true-north-inventory/types'
import { itemInput, movementInput } from './schemas.ts'
import { inventoryPage, inventoryRecords } from './read.ts'

export const name = 'true-north-inventory-agent'
export const inject = ['trueNorthBusiness', 'trueNorthInventory', 'tools']

/** Deployment-owned limits for inventory facts emitted to a model. */
export interface Config {
  /** Maximum records considered by one inventory read page. */
  maxResults: number
  /** Maximum UTF-8 bytes in the complete model-facing JSON read result. */
  maxOutputBytes: number
}
/** Validated read limits used by the native inventory tool. */
export const Config: configSchema<Config> = configSchema.object({
  maxResults: configSchema.number().min(1).max(1000).step(1).default(50),
  maxOutputBytes: configSchema.number().min(1024).step(1).default(16384),
})

function commandResult(value: InventoryCommandResult): BusinessCommandResult {
  switch (value.status) {
    case 'applied': case 'noop': return {
      status: value.status, resource: { uri: value.resource.uri, revision: String(value.resource.revision) }, output: { ...value.output },
    }
    case 'conflict': return { status: 'conflict', expectedRevision: String(value.expectedRevision), actualRevision: String(value.actualRevision) }
    case 'notFound': return { status: 'notFound' }
    case 'rejected': return value
  }
}

function validInput<T>(
  schema: { safeParse(value: unknown): { success: true; data: T } | { success: false; error: { message: string } } },
  value: unknown,
): T {
  const result = schema.safeParse(value)
  if (!result.success) throw new ToolArgsError([result.error.message])
  return result.data
}

const suggestionOutput = {
  schema: { type: 'object', additionalProperties: false, properties: {
    suggestionId: { type: 'string', required: true }, state: { type: 'string', const: 'awaiting_confirmation', required: true },
  } },
  render: (_args: unknown, value: { suggestionId: string; state: string }) => [{ type: 'text' as const, text: JSON.stringify(value) }],
} as const

/**
 * Register bounded reads and proposal-only tools with domain-owned command executors.
 * @param ctx - Owner of tool registrations and confirmation kinds.
 * @param config - Explicit model-output budgets.
 */
export function apply(ctx: Context, config: Config): void {
  const itemKind = brandString<BusinessKindId>('inventory.create-item')
  const movementKind = brandString<BusinessKindId>('inventory.record-movement')
  ctx.effect(() => ctx.trueNorthBusiness.registerKind({ id: itemKind, schema: itemInput, async execute(input, id) {
    const { title, locationId, ...fields } = input
    return commandResult(await ctx.trueNorthInventory.execute({ kind: 'createItem', input: {
      ...fields, name: title, ...(locationId ? { locationId: brandString<InventoryLocationId>(locationId) } : {}),
    } }, brandString<InventoryCommandId>(id)))
  } }))
  ctx.effect(() => ctx.trueNorthBusiness.registerKind({ id: movementKind, schema: movementInput, async execute(input, id) {
    const { itemId, locationId, ...fields } = input
    return commandResult(await ctx.trueNorthInventory.execute({ kind: 'recordMovement', ...fields,
      itemId: brandString<InventoryItemId>(itemId), ...(locationId ? { locationId: brandString<InventoryLocationId>(locationId) } : {}),
    }, brandString<InventoryCommandId>(id)))
  } }))

  ctx.tools.register(defineTool({
    name: 'read_inventory', description: 'Read household physical stock, storage locations, balances or movement history. Search names or ids; use nextOffset to continue. Full notes and any oversized omitted records are available on the inventory page.',
    parameters: {
      collection: { type: 'string', enum: ['items', 'locations', 'balances', 'movements'], required: true },
      query: { type: 'string', description: 'Case-insensitive name or id search. Balance search accepts item or location ids.' },
      includeArchived: { type: 'boolean', description: 'Include archived items; false by default.' },
      offset: { type: 'integer', description: 'Zero-based result index; zero by default.' },
      limit: { type: 'integer', description: `Maximum records, from 1 to ${config.maxResults}; defaults to ${config.maxResults}.` },
    },
    output: { schema: { type: 'object', additionalProperties: false, properties: {
      collection: { type: 'string', required: true }, total: { type: 'integer', required: true }, offset: { type: 'integer', required: true },
      nextOffset: { oneOf: [{ type: 'integer' }, { type: 'null' }], required: true },
      records: { type: 'array', items: { type: 'json' }, required: true }, omittedIds: { type: 'array', items: { type: 'string' }, required: true },
    } }, render: (_args, result) => [{ type: 'text', text: JSON.stringify(result) }] },
    async execute(args) {
      const offset = args.offset ?? 0
      const limit = args.limit ?? config.maxResults
      if (offset < 0 || !Number.isSafeInteger(offset) || limit < 1 || limit > config.maxResults) throw new ToolArgsError([`offset must be a nonnegative safe integer and limit must be from 1 to ${config.maxResults}.`])
      const snapshot = await ctx.trueNorthInventory.snapshot()
      return inventoryPage(inventoryRecords(snapshot, args.collection, args.query ?? '', args.includeArchived ?? false), args.collection, offset, limit, config.maxOutputBytes)
    },
    presentCall: args => ({ card: 'generic', title: 'Read inventory', kind: 'read', rawInput: args.query ?? args.collection }),
    presentResult: () => ({ card: 'generic', title: 'Inventory records' }),
    isConcurrencySafe: () => true,
  }))
  ctx.tools.register(defineTool({
    name: 'suggest_item', description: 'Propose a measurable household physical item for the user to review and confirm. Use for stocked goods with quantities or storage locations. Tickets, services, subscriptions and purchase reminders belong to their respective tasks.',
    parameters: {
      title: { type: 'string', required: true, description: 'Physical item name.' }, category: { type: 'string' }, unit: { type: 'string' },
      minStock: { type: 'number', description: 'Nonnegative low-stock threshold.' }, targetStock: { type: 'number', description: 'Nonnegative restock target.' },
      quantity: { type: 'number', description: 'Optional current quantity, zero or greater.' },
      locationId: { type: 'string', description: 'Existing storage location id; omit locationName when supplied.' },
      locationName: { type: 'string', description: 'Storage location name; existing names are reused. Defaults to 家.' }, note: { type: 'string' },
    }, output: suggestionOutput,
    async execute(args, execution) {
      const input = validInput(itemInput, args)
      const proposal = await ctx.trueNorthBusiness.propose(itemKind, input.title, input, execution)
      return { suggestionId: proposal.id, state: 'awaiting_confirmation' as const }
    },
    presentCall: args => ({ card: 'generic', title: 'Suggest inventory item', kind: 'other', rawInput: args.title }),
    presentResult: () => ({ card: 'generic', title: 'Inventory suggestion ready for review' }),
  }))
  ctx.tools.register(defineTool({
    name: 'suggest_movement', description: 'Propose household stock received, used or counted for user review. Purchase amounts belong to expense records. Read existing inventory to identify the item and location.',
    parameters: {
      itemId: { type: 'string', required: true }, type: { type: 'string', enum: ['inbound', 'outbound', 'adjust'], required: true },
      quantity: { type: 'number', description: 'Positive amount for inbound or outbound; omit for adjust.' },
      targetQuantity: { type: 'number', description: 'Nonnegative counted quantity for adjust; omit for inbound or outbound.' },
      locationId: { type: 'string', description: 'Existing location id; omit locationName when supplied.' },
      locationName: { type: 'string', description: 'Storage location name; defaults to 家.' }, note: { type: 'string' },
    }, output: suggestionOutput,
    async execute(args, execution) {
      const snapshot = await ctx.trueNorthInventory.snapshot()
      const item = snapshot.items.find(row => row.id === args.itemId)
      if (!item || item.archived) throw new ToolArgsError(['Choose an existing active inventory item.'])
      const location = args.locationId ? snapshot.locations.find(row => row.id === args.locationId)
        : snapshot.locations.find(row => row.name === (args.locationName?.trim() || '家'))
      if (args.locationId && !location) throw new ToolArgsError(['Choose an existing storage location.'])
      const expectedRevision = snapshot.balances.find(row => row.itemId === item.id && row.locationId === location?.id)?.revision ?? 0
      const input = validInput(movementInput, { ...args, expectedRevision })
      const proposal = await ctx.trueNorthBusiness.propose(movementKind, item.name, input, execution)
      return { suggestionId: proposal.id, state: 'awaiting_confirmation' as const }
    },
    presentCall: args => ({ card: 'generic', title: 'Suggest stock movement', kind: 'other', rawInput: args.itemId }),
    presentResult: () => ({ card: 'generic', title: 'Stock suggestion ready for review' }),
  }))
}
