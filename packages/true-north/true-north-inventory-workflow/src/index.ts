/** Native inventory commands, reviewed stock inverses and source-owned event delivery. */
import type { Context } from '@deepseek-ai/cordis'
import schema from '@deepseek-ai/schemastery'
import { brandString } from '@deepseek-ai/dsh-brand'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-true-north-inventory'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type * as I from '@deepseek-ai/dsh-true-north-inventory/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import {
  createInput,
  inverseInput,
  inverseSchema,
  itemOutput,
  itemSchema,
  movementInput,
  movementOutput,
  movementSchema,
  readInput,
  readSchema,
  title,
} from './schemas.ts'
import { InventoryWorkflowRelay, type RelayConfig } from './relay.ts'

export const name = 'true-north-inventory-workflow'
export const inject = ['trueNorthInventory', 'trueNorthWorkflow']
/** Bounded durable event delivery and visible failure retry pacing. */
export interface Config extends RelayConfig {}
/** Validated outbox consumer settings. */
export const Config: schema<Config> = schema.object({
  eventBatchSize: schema.number().min(1).step(1).default(100),
  retryDelayMs: schema.number().min(1).step(1).default(1000),
})
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Source inventory facts remain pending until Workflow delivery succeeds. */
    'inventory/workflow-delivery': Record<string, never>
  }
}
const contribution = (id: string) => brandString<W.WorkflowContributionId>(`inventory.${id}`)
function owner(context: W.WorkflowCommandContext): I.InventoryEffectOwner | null {
  return context.planId && context.nodeKey
    ? { scope: brandString<I.InventoryEffectOwnerId>(context.planId), nodeKey: context.nodeKey }
    : null
}
function receipt(value: I.InventoryCommandResult): value is I.InventoryReceipt {
  return value.status === 'applied' || value.status === 'noop'
}
function outcome(value: I.InventoryCommandResult): W.WorkflowCommandResult {
  switch (value.status) {
    case 'applied':
    case 'noop':
      return {
        ...(value.status === 'applied'
          ? { status: 'applied' as const }
          : { status: 'noop' as const, reason: 'idempotentReplay' as const }),
        resource: { uri: value.resource.uri, revision: String(value.resource.revision) },
        output: { ...value.output },
      }
    case 'conflict':
      return {
        status: 'conflict',
        reason: title('conflict'),
        expectedRevision: String(value.expectedRevision),
        actualRevision: String(value.actualRevision),
      }
    case 'notFound':
      return { status: 'notFound', uri: `tn://inventory/${value.collection}/${value.id}` }
    case 'rejected':
      return {
        status: 'rejected',
        code:
          value.code === 'idempotencyCollision'
            ? 'idempotencyCollision'
            : value.code === 'notCompensatable' || value.code === 'archived'
              ? 'precondition'
              : 'validation',
        reason: title(value.code === 'archived' ? 'archivedError' : value.code),
      }
    default:
      return assertNever(value)
  }
}
function idFromUri(uri: string, collection: 'items' | 'movements'): string | null {
  const prefix = `tn://inventory/${collection}/`
  if (!uri.startsWith(prefix)) return null
  const id = uri.slice(prefix.length)
  return id && !/[/?#\\]/u.test(id) ? id : null
}
function resource(row: I.InventoryItem | I.InventoryLocation | I.InventoryMovement): W.WorkflowResourceRecord {
  return {
    id: brandString<W.WorkflowOwnerResourceId>(row.id),
    title: 'itemName' in row ? `${row.itemName} · ${row.quantity}` : row.name,
  }
}
function resourceHandler(ctx: Context, kind: 'item' | 'location' | 'movement'): W.WorkflowResourceHandler {
  const rows = async () => {
    const snapshot = await ctx.trueNorthInventory.snapshot()
    return kind === 'item' ? snapshot.items : kind === 'location' ? snapshot.locations : snapshot.movements
  }
  return {
    async search(query, signal) {
      signal.throwIfAborted()
      const matches = (await rows())
        .map(resource)
        .filter(row => row.title.toLowerCase().includes(query.text.toLowerCase()))
      signal.throwIfAborted()
      const next = query.offset + query.limit
      return { items: matches.slice(query.offset, next), nextOffset: next < matches.length ? next : null }
    },
    async resolve(id, signal) {
      signal.throwIfAborted()
      const row = (await rows()).find(value => String(value.id) === id)
      signal.throwIfAborted()
      return row ? resource(row) : null
    },
  }
}
/**
 * Register complete domain capabilities and remove observers before draining their source worker.
 * @param ctx - Native domain, Workflow and lifecycle owner.
 * @param config - Validated event limits and pacing.
 */
export function apply(ctx: Context, config: Config): void {
  const create: W.WorkflowCommandContribution & W.WorkflowCommandHandler = {
    nameKey: title('workflowCreateItem'),
    inputSchema: itemSchema,
    outputSchema: itemOutput,
    compensate: contribution('compensateItem'),
    async execute(input, context) {
      const parsed = createInput.safeParse(input)
      if (!parsed.success) return { status: 'rejected', code: 'validation', reason: title('workflowInvalid') }
      const value = parsed.data,
        name = value.title ?? value.name
      if (!name) return { status: 'rejected', code: 'validation', reason: title('nameRequired') }
      const result = await ctx.trueNorthInventory.executeOwned(
        {
          kind: 'createItem',
          input: {
            name,
            ...(value.category === undefined ? {} : { category: value.category }),
            ...(value.unit === undefined ? {} : { unit: value.unit }),
            ...(value.minStock === undefined ? {} : { minStock: value.minStock }),
            ...(value.targetStock === undefined ? {} : { targetStock: value.targetStock }),
            ...(value.note === undefined ? {} : { note: value.note }),
            ...(value.quantity === undefined ? {} : { quantity: value.quantity }),
            ...(value.locationId === undefined
              ? {}
              : { locationId: brandString<I.InventoryLocationId>(value.locationId) }),
            ...(value.locationName === undefined ? {} : { locationName: value.locationName }),
          },
        },
        brandString<I.InventoryCommandId>(context.idempotencyKey),
        owner(context),
      )
      if (!receipt(result)) return outcome(result)
      if (result.output.name === undefined) return { status: 'unconfirmed', reason: 'invalid-result' }
      return {
        ...(result.status === 'applied'
          ? { status: 'applied' as const }
          : { status: 'noop' as const, reason: 'idempotentReplay' as const }),
        resource: { uri: result.resource.uri, revision: String(result.resource.revision) },
        output: { id: result.output.id, name: result.output.name },
      }
    },
    async readCurrent(uri) {
      const id = idFromUri(uri, 'items')
      if (!id) return null
      const item = (await ctx.trueNorthInventory.snapshot()).items.find(row => row.id === id)
      return item
        ? { resource: { uri, revision: String(item.revision) }, output: { id: item.id, name: item.name } }
        : null
    },
  }
  const stock = (type: I.MovementType, key: string): W.WorkflowCommandContribution & W.WorkflowCommandHandler => ({
    nameKey: title(key),
    inputSchema: movementSchema(type === 'adjust'),
    outputSchema: movementOutput,
    compensate: contribution('compensateMovement'),
    async execute(input, context) {
      const parsed = movementInput.safeParse(input)
      if (!parsed.success) return { status: 'rejected', code: 'validation', reason: title('workflowInvalid') }
      const value = parsed.data,
        revision = value.expectedRevision === undefined ? undefined : Number(value.expectedRevision)
      if (
        (revision !== undefined && !Number.isSafeInteger(revision)) ||
        (type === 'adjust' ? value.targetQuantity === undefined : value.quantity === undefined)
      )
        return { status: 'rejected', code: 'validation', reason: title('invalidQuantity') }
      return outcome(
        await ctx.trueNorthInventory.executeOwned(
          {
            kind: 'recordMovement',
            itemId: brandString<I.InventoryItemId>(value.itemId),
            type,
            ...(value.locationId === undefined
              ? {}
              : { locationId: brandString<I.InventoryLocationId>(value.locationId) }),
            ...(value.locationName === undefined ? {} : { locationName: value.locationName }),
            ...(value.quantity === undefined ? {} : { quantity: value.quantity }),
            ...(value.targetQuantity === undefined ? {} : { targetQuantity: value.targetQuantity }),
            ...(revision === undefined ? {} : { expectedRevision: revision }),
            ...(value.note === undefined ? {} : { note: value.note }),
          },
          brandString<I.InventoryCommandId>(context.idempotencyKey),
          owner(context),
        ),
      )
    },
    async readCurrent(uri) {
      const id = idFromUri(uri, 'movements')
      if (!id) return null
      const row = (await ctx.trueNorthInventory.snapshot()).movements.find(value => value.id === id)
      return row?.balanceRevision === null || !row
        ? null
        : {
          resource: { uri, revision: String(row.balanceRevision) },
          output: { id: row.id, itemId: row.itemId, afterQty: row.afterQty },
        }
    },
  })
  const inverse = (
    kind: 'compensateItem' | 'compensateMovement',
    key: string,
  ): W.WorkflowCommandContribution & W.WorkflowCommandHandler => ({
    nameKey: title(key),
    inputSchema: inverseSchema,
    outputSchema: kind === 'compensateItem' ? itemOutput : movementOutput,
    async execute(input, context) {
      const parsed = inverseInput.safeParse(input)
      if (!parsed.success) return { status: 'rejected', code: 'validation', reason: title('workflowInvalid') }
      const id = idFromUri(parsed.data.uri, kind === 'compensateItem' ? 'items' : 'movements'),
        expectedRevision = Number(parsed.data.expectedRevision)
      if (!id || !Number.isSafeInteger(expectedRevision))
        return { status: 'rejected', code: 'validation', reason: title('workflowInvalid') }
      const command: I.InventoryCommand =
        kind === 'compensateItem'
          ? { kind, id: brandString<I.InventoryItemId>(id), expectedRevision }
          : { kind, id: brandString<I.InventoryMovementId>(id), expectedRevision }
      const result = await ctx.trueNorthInventory.executeOwned(
        command,
        brandString<I.InventoryCommandId>(context.idempotencyKey),
        owner(context),
      )
      if (!receipt(result)) return outcome(result)
      const output =
        kind === 'compensateItem' && result.output.name !== undefined
          ? { id: result.output.id, name: result.output.name }
          : kind === 'compensateMovement' && result.output.itemId !== undefined && result.output.afterQty !== undefined
            ? { id: result.output.id, itemId: result.output.itemId, afterQty: result.output.afterQty }
            : null
      if (!output) return { status: 'unconfirmed', reason: 'invalid-result' }
      return {
        ...(result.status === 'applied'
          ? { status: 'applied' as const }
          : { status: 'noop' as const, reason: 'idempotentReplay' as const }),
        resource: { uri: result.resource.uri, revision: String(result.resource.revision) },
        output,
      }
    },
  })
  const read = (kind: 'item' | 'movement', key: string): W.WorkflowCommandContribution & W.WorkflowCommandHandler => ({
    nameKey: title(key),
    readOnly: true,
    inputSchema: readSchema,
    async execute(input) {
      const parsed = readInput.safeParse(input)
      if (!parsed.success) return { status: 'rejected', code: 'validation', reason: title('workflowInvalid') }
      const snapshot = await ctx.trueNorthInventory.snapshot()
      if (kind === 'item') {
        const item = snapshot.items.find(row => row.id === parsed.data.id)
        return item
          ? {
            status: 'applied',
            resource: { uri: `tn://inventory/items/${item.id}`, revision: String(item.revision) },
            output: { id: item.id, name: item.name, totalQuantity: item.totalQuantity, archived: item.archived },
          }
          : { status: 'notFound' }
      }
      const movement = snapshot.movements.find(row => row.id === parsed.data.id)
      return movement
        ? {
          status: 'applied',
          resource: {
            uri: `tn://inventory/movements/${movement.id}`,
            revision: movement.balanceRevision === null ? 'legacy' : String(movement.balanceRevision),
          },
          output: {
            id: movement.id,
            itemId: movement.itemId,
            beforeQty: movement.beforeQty,
            afterQty: movement.afterQty,
            commandId: movement.commandId,
            reversesMovementId: movement.reversesMovementId,
          },
        }
        : { status: 'notFound' }
    },
  })
  const event = (key: string, stockEvent: boolean): W.WorkflowEventContribution => ({
    nameKey: title(key),
    payloadSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', title: title('name') },
        ...(stockEvent ? { quantity: { type: 'number', title: title('quantity') } } : {}),
      },
      required: stockEvent ? ['title', 'quantity'] : ['title'],
      additionalProperties: false,
    },
  })
  const draftItem = { ...itemSchema }
  delete draftItem.anyOf
  ctx.effect(
    () =>
      ctx.trueNorthWorkflow.registerProvider({
        namespace: 'inventory',
        resources: {
          item: { nameKey: title('items'), ...resourceHandler(ctx, 'item') },
          location: { nameKey: title('locations'), ...resourceHandler(ctx, 'location') },
          movement: { nameKey: title('movements'), ...resourceHandler(ctx, 'movement') },
        },
        commands: {
          createItem: create,
          recordInbound: stock('inbound', 'workflowInbound'),
          recordOutbound: stock('outbound', 'workflowOutbound'),
          adjustStock: stock('adjust', 'workflowAdjust'),
          compensateItem: inverse('compensateItem', 'workflowCompensateItem'),
          compensateMovement: inverse('compensateMovement', 'workflowCompensateMovement'),
          readItem: read('item', 'workflowReadItem'),
          readMovement: read('movement', 'workflowReadMovement'),
        },
        events: {
          itemCreated: event('workflowItemCreated', false),
          itemUpdated: event('workflowItemUpdated', false),
          stockInbound: event('workflowStockInbound', true),
          stockOutbound: event('workflowStockOutbound', true),
          stockAdjusted: event('workflowStockAdjusted', true),
        },
        workspaces: {
          suggestItem: {
            nameKey: title('workflowReviewItem'),
            inputSchema: draftItem,
            producesCommand: contribution('createItem'),
          },
          ...Object.fromEntries(
            (
              [
                ['Inbound', 'recordInbound'],
                ['Outbound', 'recordOutbound'],
                ['Adjust', 'adjustStock'],
              ] as const
            ).map(([suffix, commandId]) => [
              `draft${suffix}`,
              {
                nameKey: title(`workflowReview${suffix}`),
                inputSchema: { ...movementSchema(commandId === 'adjustStock'), required: [] },
                producesCommand: contribution(commandId),
              },
            ]),
          ),
        },
      }),
    'inventory: native workflow capabilities',
  )
  ctx.effect(() => {
    const relay = new InventoryWorkflowRelay(
      {
        pending: limit => ctx.trueNorthInventory.pendingEvents(limit),
        acknowledge: id => ctx.trueNorthInventory.acknowledgeEvent(id),
        origin: key => ctx.trueNorthWorkflow.commandOrigin(key),
        emit: event => ctx.trueNorthWorkflow.emit(event),
        report: (error) => {
          ctx.logger.error(
            new RemoteError(
              'inventory/workflow-delivery',
              'Inventory event delivery is paused; pending facts are retained for retry',
              {},
              { cause: error },
            ),
          )
        },
      },
      config,
    )
    const unobserve = ctx.trueNorthInventory.observeChanges(() => {
      relay.notify()
    })
    relay.start()
    return async () => {
      unobserve()
      await relay.close()
    }
  }, 'inventory: durable source event delivery')
}
