/** Inventory views and unfinished forms retain the versions the user reviewed. */
import type {
  InventoryItem,
  InventoryLocation,
  InventorySnapshot,
  InventoryLocationId,
  MovementType,
} from '@deepseek-ai/dsh-true-north-inventory/types'

/** The inventory collection selected for display. */
export type InventoryView = 'items' | 'locations' | 'movements'
/** An explicit user draft; opening a resource does not create or submit one. */
export type InventoryEditor =
  | {
    kind: 'item'
    item?: InventoryItem
    name: string
    category: string
    unit: string
    minStock: string
    targetStock: string
    note: string
    quantity: string
    locationName: string
  }
  | {
    kind: 'location'
    location?: InventoryLocation
    name: string
    parentId: InventoryLocationId | undefined
    note: string
  }
  | {
    kind: 'movement'
    item: InventoryItem
    type: MovementType
    locationId: InventoryLocationId | undefined
    quantity: string
    note: string
    expectedRevision: number
  }
  | { kind: 'deleteLocation'; location: InventoryLocation }
  | { kind: 'archive'; item: InventoryItem }

/**
 * Build editable fields for an existing item or a new draft.
 * @param item - Current saved item, when editing.
 * @returns A draft with the revision seen by the user.
 */
export function itemEditor(item?: InventoryItem): InventoryEditor {
  return {
    kind: 'item',
    ...(item ? { item } : {}),
    name: item?.name ?? '',
    category: item?.category ?? '',
    unit: item?.unit ?? '',
    minStock: item?.minStock == null ? '' : String(item.minStock),
    targetStock: item?.targetStock == null ? '' : String(item.targetStock),
    note: item?.note ?? '',
    quantity: '',
    locationName: '',
  }
}

/**
 * Build the existing location's editable fields.
 * @param location - Current location selected for editing.
 * @returns A draft with its current parent, notes and revision.
 */
export function locationEditor(location: InventoryLocation): InventoryEditor {
  return {
    kind: 'location', location, name: location.name, parentId: location.parentId ?? undefined, note: location.note ?? '',
  }
}

/**
 * Prepare an inbound stock movement without modifying inventory.
 * @param item - Current item selected for a stock movement.
 * @param snapshot - Snapshot containing locations and current balance revisions.
 * @returns A fresh movement draft for the first recorded location, if any.
 */
export function movementEditor(item: InventoryItem, snapshot: InventorySnapshot): InventoryEditor {
  const location = snapshot.locations[0]
  const balance = snapshot.balances.find(row => row.itemId === item.id && row.locationId === location?.id)
  return {
    kind: 'movement', item, type: 'inbound', locationId: location?.id, quantity: '', note: '',
    expectedRevision: balance?.revision ?? 0,
  }
}
