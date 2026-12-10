/** Every stock effect appends an immutable movement and advances its balance together. */
import { randomUUID } from 'node:crypto'
import type { EntityManager } from 'typeorm'
import { brandString } from '@deepseek-ai/dsh-brand'
import { balanceSchema, movementSchema, type LocationRow, type MovementRow } from './database.ts'
import type { InventoryCommandId, InventoryItemId, InventoryMovementId, MovementType } from './types.ts'

/**
 * Write one audited quantity transition inside its caller's transaction.
 * @param manager - Current domain transaction.
 * @param input - Complete item, balance, command and optional reversal selection.
 * @returns the immutable movement recorded with the updated balance.
 */
export async function saveInventoryMovement(
  manager: EntityManager,
  input: {
    itemId: InventoryItemId
    itemName: string
    location: LocationRow
    type: MovementType
    beforeQty: number
    afterQty: number
    balanceRevision: number
    itemRevision: number
    commandId: InventoryCommandId
    reversesMovementId: InventoryMovementId | null
    note: string | null
  },
): Promise<MovementRow & { commandId: InventoryCommandId; itemRevision: number; balanceRevision: number }> {
  await manager.getRepository(balanceSchema).save({
    itemId: input.itemId,
    locationId: input.location.id,
    quantity: input.afterQty,
    revision: input.balanceRevision,
  })
  return manager.getRepository(movementSchema).save({
    id: brandString<InventoryMovementId>(randomUUID()),
    itemId: input.itemId,
    itemName: input.itemName,
    locationId: input.location.id,
    locationName: input.location.name,
    type: input.type,
    quantity: input.afterQty - input.beforeQty,
    beforeQty: input.beforeQty,
    afterQty: input.afterQty,
    note: input.note,
    occurredAt: new Date(),
    commandId: input.commandId,
    reversesMovementId: input.reversesMovementId,
    itemRevision: input.itemRevision,
    balanceRevision: input.balanceRevision,
  })
}
