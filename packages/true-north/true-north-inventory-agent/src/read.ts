/** Bounded model-facing stock summaries; full notes remain on the inventory page. */
import { boundedPage } from '@deepseek-ai/dsh-tools/pipeline'
import type { RecordPage } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { InventorySnapshot } from '@deepseek-ai/dsh-true-north-inventory/types'

/** Collection selected by the inventory read tool. */
export type Collection = 'items' | 'locations' | 'balances' | 'movements'

/** Complete emitted page, including pagination and oversized-record omissions. */
export type InventoryPage = RecordPage<Collection>

/**
 * Select committed summaries without notes or mutation capabilities.
 * @param snapshot - Consistent inventory read.
 * @param collection - Requested record category.
 * @param query - Optional case-insensitive name/id search.
 * @param includeArchived - Include archived physical items.
 * @returns stable-order JSON records carrying ids and current revisions.
 */
export function inventoryRecords(
  snapshot: InventorySnapshot,
  collection: Collection,
  query: string,
  includeArchived: boolean,
): { id: string; value: JsonValue }[] {
  const needle = query.trim().toLocaleLowerCase()
  const matches = (...values: string[]): boolean => !needle || values.some(value => value.toLocaleLowerCase().includes(needle))
  switch (collection) {
    case 'items': return snapshot.items.filter(row => (includeArchived || !row.archived) && matches(row.id, row.name, row.category ?? '')).map(row => ({ id: row.id, value: {
      id: row.id, name: row.name, category: row.category, unit: row.unit, revision: row.revision,
      archived: row.archived, minStock: row.minStock, targetStock: row.targetStock, totalQuantity: row.totalQuantity,
      lowStock: row.lowStock, restockQuantity: row.restockQuantity,
    } }))
    case 'locations': return snapshot.locations.filter(row => matches(row.id, row.name)).map(row => ({ id: row.id, value: {
      id: row.id, name: row.name, parentId: row.parentId, revision: row.revision,
    } }))
    case 'balances': return snapshot.balances.filter(row => matches(row.itemId, row.locationId)).map(row => ({ id: `${row.itemId}/${row.locationId}`, value: {
      itemId: row.itemId, locationId: row.locationId, quantity: row.quantity, revision: row.revision,
    } }))
    case 'movements': return snapshot.movements.filter(row => matches(row.id, row.itemId, row.itemName, row.locationName)).map(row => ({ id: row.id, value: {
      id: row.id, itemId: row.itemId, itemName: row.itemName, locationId: row.locationId, locationName: row.locationName,
      type: row.type, quantity: row.quantity, beforeQty: row.beforeQty, afterQty: row.afterQty, occurredAt: row.occurredAt,
    } }))
  }
}

/**
 * Fit the complete JSON result within its byte budget without splitting records.
 * @param records - Ordered selected records.
 * @param collection - Collection label included in the result.
 * @param offset - First selected index.
 * @param limit - Maximum records considered in this page.
 * @param maxBytes - UTF-8 budget including wrappers, pagination and omitted ids.
 * @returns bounded page; nextOffset advances past any explicitly omitted oversized record.
 */
export function inventoryPage(
  records: { id: string; value: JsonValue }[],
  collection: Collection,
  offset: number,
  limit: number,
  maxBytes: number,
): InventoryPage {
  return boundedPage(records, collection, offset, limit, maxBytes, 'inventory')
}
