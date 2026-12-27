/** Forward receipt ownership and Workflow facts share the inventory commit. */
import { randomUUID } from 'node:crypto'
import type { EntityManager } from 'typeorm'
import { brandString } from '@deepseek-ai/dsh-brand'
import { effectSchema, eventSchema, itemSchema, movementSchema } from './database.ts'
import type {
  InventoryCommand,
  InventoryCommandId,
  InventoryDomainEvent,
  InventoryEffectOwner,
  InventoryEventId,
  InventoryItemId,
  InventoryReceipt,
} from './types.ts'

/**
 * Retain the complete source stock selection and native node beside its successful receipt.
 * @param manager - Current domain transaction after the source receipt is stored.
 * @param command - Committed mutation.
 * @param id - Original durable command identity.
 * @param owner - Native plan/node owner; ordinary callers supply null.
 * @param receipt - Successful result from this transaction.
 * @returns after the source effect and domain facts are stored atomically.
 */
export async function recordInventoryEffects(
  manager: EntityManager,
  command: InventoryCommand,
  id: InventoryCommandId,
  owner: InventoryEffectOwner | null,
  receipt: InventoryReceipt,
): Promise<void> {
  const movements = await manager.getRepository(movementSchema).findBy({ commandId: id })
  if (command.kind === 'createItem' || command.kind === 'recordMovement') {
    const itemId = command.kind === 'createItem' ? brandString<InventoryItemId>(receipt.output.id) : command.itemId
    const item = await manager.getRepository(itemSchema).findOneByOrFail({ id: itemId }),
      movement = movements[0]
    await manager.getRepository(effectSchema).save({
      commandId: id,
      kind: command.kind,
      resourceUri: receipt.resource.uri,
      resourceRevision: receipt.resource.revision,
      itemId,
      itemRevision: item.revision,
      movementId: movement?.id ?? null,
      locationId: movement?.locationId ?? null,
      balanceRevision: movement?.balanceRevision ?? null,
      beforeQty: movement?.beforeQty ?? null,
      afterQty: movement?.afterQty ?? null,
      ownerScope: owner?.scope ?? null,
      ownerNodeKey: owner?.nodeKey ?? null,
      inverseCommandId: null,
    })
  }
  const publish = async (
    localId: InventoryDomainEvent['localId'],
    itemId: InventoryItemId,
    title: string,
    quantity: number | null,
    sourceUri: string,
    sourceRevision: number,
  ): Promise<void> => {
    await manager.getRepository(eventSchema).save({
      id: brandString<InventoryEventId>(randomUUID()),
      commandId: id,
      localId,
      itemId,
      title,
      quantity,
      sourceUri,
      sourceRevision,
      occurredAt: new Date(),
      delivered: false,
    })
  }
  if (command.kind === 'createItem' || command.kind === 'updateItem' || command.kind === 'compensateItem') {
    const item = await manager
      .getRepository(itemSchema)
      .findOneByOrFail({ id: brandString<InventoryItemId>(receipt.output.id) })
    await publish(
      command.kind === 'createItem' ? 'itemCreated' : 'itemUpdated',
      item.id,
      item.name,
      null,
      `tn://inventory/items/${item.id}`,
      item.revision,
    )
  }
  if (command.kind === 'transferStock' || command.kind === 'recordMovement' || command.kind === 'compensateMovement' || command.kind === 'compensateItem')
    for (const movement of movements)
      await publish(
        movement.type === 'inbound' ? 'stockInbound' : movement.type === 'outbound' ? 'stockOutbound' : 'stockAdjusted',
        movement.itemId,
        movement.itemName,
        movement.quantity,
        `tn://inventory/items/${movement.itemId}`,
        movement.itemRevision ?? receipt.resource.revision,
      )
}
