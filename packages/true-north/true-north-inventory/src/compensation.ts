/** Receipt-owned compensation keeps original movements and refuses independent later changes. */
import type { EntityManager } from 'typeorm'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import {
  balanceSchema,
  effectSchema,
  itemSchema,
  locationSchema,
  movementSchema,
  receiptSchema,
  type EffectRow,
  type ReceiptRow,
} from './database.ts'
import { saveInventoryMovement } from './movements.ts'
import type {
  InventoryCommand,
  InventoryCommandId,
  InventoryCommandResult,
  InventoryEffectOwner,
  InventoryFailure,
  InventoryReceipt,
} from './types.ts'

type Inverse = Extract<InventoryCommand, { kind: 'compensateItem' | 'compensateMovement' }>
const unavailable = (): InventoryFailure => ({ status: 'rejected', code: 'notCompensatable' })
function sameOwner(effect: EffectRow, owner: InventoryEffectOwner | null): boolean {
  return effect.ownerScope === (owner?.scope ?? null) && effect.ownerNodeKey === (owner?.nodeKey ?? null)
}
function receiptMatches(effect: EffectRow, receipt: ReceiptRow | undefined | null): boolean {
  return (
    !!receipt &&
    receipt.id === effect.commandId &&
    receipt.uri === effect.resourceUri &&
    receipt.revision === effect.resourceRevision &&
    receipt.outputId === (effect.kind === 'createItem' ? effect.itemId : effect.movementId) &&
    (effect.kind === 'createItem' || (receipt.itemId === effect.itemId && receipt.afterQty === effect.afterQty))
  )
}
function replay(receipt: ReceiptRow): InventoryReceipt {
  return {
    status: 'noop',
    resource: { uri: receipt.uri, revision: receipt.revision },
    output: {
      id: receipt.outputId,
      ...(receipt.name === null ? {} : { name: receipt.name }),
      ...(receipt.itemId === null ? {} : { itemId: receipt.itemId }),
      ...(receipt.afterQty === null ? {} : { afterQty: receipt.afterQty }),
    },
  }
}
async function neutralizedSince(manager: EntityManager, source: EffectRow, currentRevision: number): Promise<boolean> {
  if (currentRevision === source.itemRevision) return true
  if (currentRevision < source.itemRevision || !source.ownerScope) return false
  const movements = (await manager.getRepository(movementSchema).findBy({ itemId: source.itemId })).filter(
    row => row.itemRevision !== null && row.itemRevision > source.itemRevision,
  )
  if (movements.length !== currentRevision - source.itemRevision) return false
  const revisions = new Set(movements.map(row => row.itemRevision))
  for (let revision = source.itemRevision + 1; revision <= currentRevision; revision++)
    if (!revisions.has(revision)) return false
  const byId = new Map(movements.map(row => [row.id, row])),
    effects = await manager.getRepository(effectSchema).findBy({ itemId: source.itemId }),
    receipts = await manager.getRepository(receiptSchema).findBy({ itemId: source.itemId })
  for (const row of movements) {
    const forward = row.reversesMovementId ? byId.get(row.reversesMovementId) : row
    const inverse = row.reversesMovementId
      ? row
      : movements.find(candidate => candidate.reversesMovementId === row.id)
    if (
      !forward ||
      !inverse ||
      !forward.commandId ||
      !inverse.commandId ||
      forward.reversesMovementId ||
      inverse.locationId !== forward.locationId ||
      inverse.beforeQty !== forward.afterQty ||
      inverse.afterQty !== forward.beforeQty
    )
      return false
    const effect = effects.find(candidate => candidate.commandId === forward.commandId)
    if (
      !effect ||
      effect.kind !== 'recordMovement' ||
      effect.ownerScope !== source.ownerScope ||
      !effect.ownerNodeKey ||
      effect.inverseCommandId !== inverse.commandId ||
      effect.movementId !== forward.id
    )
      return false
    if (
      !receiptMatches(
        effect,
        receipts.find(receipt => receipt.id === effect.commandId),
      )
    )
      throw new RemoteError('inventory/storage', 'The intermediate stock effect has no matching forward receipt', {})
    const inverseReceipt = receipts.find(receipt => receipt.id === inverse.commandId)
    if (
      !inverseReceipt ||
      inverseReceipt.outputId !== inverse.id ||
      inverseReceipt.uri !== `tn://inventory/movements/${inverse.id}` ||
      inverseReceipt.revision !== inverse.balanceRevision ||
      inverseReceipt.itemId !== inverse.itemId ||
      inverseReceipt.afterQty !== inverse.afterQty
    )
      throw new RemoteError('inventory/storage', 'The intermediate stock reversal has no matching inverse receipt', {})
  }
  return true
}
/**
 * Append the verified inverse of one committed source effect, retaining both movements and all receipts.
 * @param manager - Current serial domain transaction.
 * @param command - Exact original item or movement resource and reviewed original revision.
 * @param commandId - Stable inverse retry identity.
 * @param owner - Native adapter-provided plan and node; wire callers have no owner.
 * @returns the inverse receipt, an unchanged replay or a no-write ownership/concurrency decision.
 */
export async function compensateInventory(
  manager: EntityManager,
  command: Inverse,
  commandId: InventoryCommandId,
  owner: InventoryEffectOwner | null,
): Promise<InventoryCommandResult> {
  const uri = `tn://inventory/${command.kind === 'compensateItem' ? 'items' : 'movements'}/${command.id}`,
    effects = manager.getRepository(effectSchema),
    source = await effects.findOneBy({ resourceUri: uri })
  if (
    !source ||
    source.kind !== (command.kind === 'compensateItem' ? 'createItem' : 'recordMovement') ||
    !sameOwner(source, owner)
  )
    return unavailable()
  const sourceReceipt = await manager.getRepository(receiptSchema).findOneBy({ id: source.commandId })
  if (!receiptMatches(source, sourceReceipt))
    throw new RemoteError('inventory/storage', 'The source compensation receipt is inconsistent', {})
  if (command.expectedRevision !== source.resourceRevision)
    return { status: 'conflict', expectedRevision: command.expectedRevision, actualRevision: source.resourceRevision }
  if (source.inverseCommandId) {
    const receipt = await manager.getRepository(receiptSchema).findOneBy({ id: source.inverseCommandId })
    if (!receipt) throw new RemoteError('inventory/storage', 'The source effect has no committed inverse receipt', {})
    return replay(receipt)
  }
  const items = manager.getRepository(itemSchema),
    item = await items.findOneBy({ id: source.itemId })
  if (!item) return { status: 'notFound', collection: 'items', id: source.itemId }
  if (!(await neutralizedSince(manager, source, item.revision)))
    return { status: 'conflict', expectedRevision: source.itemRevision, actualRevision: item.revision }
  if (item.archived) return { status: 'rejected', code: 'archived' }
  let reversed: Awaited<ReturnType<typeof saveInventoryMovement>> | null = null
  if (source.movementId) {
    if (source.balanceRevision === null) return unavailable()
    const movement = await manager.getRepository(movementSchema).findOneBy({ id: source.movementId })
    if (
      !movement ||
      movement.commandId !== source.commandId ||
      movement.itemRevision !== source.itemRevision ||
      movement.balanceRevision !== source.balanceRevision ||
      movement.afterQty !== source.afterQty ||
      movement.beforeQty !== source.beforeQty
    )
      return unavailable()
    const location = await manager.getRepository(locationSchema).findOneBy({ id: movement.locationId })
    if (!location) return { status: 'notFound', collection: 'locations', id: movement.locationId }
    const balance = await manager.getRepository(balanceSchema).findOneBy({ itemId: item.id, locationId: location.id })
    if (!balance || balance.quantity !== movement.afterQty)
      return { status: 'conflict', expectedRevision: source.balanceRevision, actualRevision: balance?.revision ?? 0 }
    reversed = await saveInventoryMovement(manager, {
      itemId: item.id,
      itemName: item.name,
      location,
      type: movement.type === 'inbound' ? 'outbound' : movement.type === 'outbound' ? 'inbound' : 'adjust',
      beforeQty: balance.quantity,
      afterQty: movement.beforeQty,
      balanceRevision: balance.revision + 1,
      itemRevision: item.revision + 1,
      commandId,
      reversesMovementId: movement.id,
      note: null,
    })
  }
  if (command.kind === 'compensateItem') item.archived = true
  item.revision++
  await items.save(item)
  source.inverseCommandId = commandId
  await effects.save(source)
  if (command.kind === 'compensateItem')
    return {
      status: 'applied',
      resource: { uri, revision: item.revision },
      output: { id: item.id, name: item.name, itemId: item.id },
    }
  if (!reversed) throw new RemoteError('inventory/storage', 'The source movement has no auditable inverse', {})
  return {
    status: 'applied',
    resource: { uri: `tn://inventory/movements/${reversed.id}`, revision: reversed.balanceRevision },
    output: { id: reversed.id, itemId: item.id, afterQty: reversed.afterQty },
  }
}
