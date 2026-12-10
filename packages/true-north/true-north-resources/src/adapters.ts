/** Domain-specific current reads preserve the original resource fields and real versions. */
import type Growth from '@deepseek-ai/dsh-true-north-growth'
import type Expense from '@deepseek-ai/dsh-true-north-expense'
import type Inventory from '@deepseek-ai/dsh-true-north-inventory'
import type Library from '@deepseek-ai/dsh-true-north-library'
import type Travel from '@deepseek-ai/dsh-true-north-travel'
import type { ResourceAdapter, ResourceRecord, ResourceTemplate } from './types.ts'

function template(domain: string, collection: string): ResourceTemplate {
  return {
    uriTemplate: `tn://${domain}/${collection}/{id}`,
    name: `${domain}.${collection}`,
    mimeType: 'application/json',
  }
}
function record(domain: string, collection: string, id: string, name: string, value: object): ResourceRecord {
  return { uri: `tn://${domain}/${collection}/${encodeURIComponent(id)}`, name, text: JSON.stringify(value) }
}

/**
 * Read active goals, tasks and todos through the organizer's committed snapshot.
 * @param service - Domain-owned read API, without command access.
 * @returns the original Growth collections with their actual current revisions.
 */
export function growthAdapter(service: Pick<Growth, 'snapshot'>): ResourceAdapter {
  return {
    templates: ['goals', 'tasks', 'todos'].map(collection => template('growth', collection)),
    async read(signal) {
      signal.throwIfAborted()
      const snapshot = await service.snapshot()
      signal.throwIfAborted()
      return (['goals', 'tasks', 'todos'] as const).flatMap(collection =>
        snapshot[collection].map(row =>
          record('growth', collection, row.id, row.name, {
            id: row.id,
            name: row.name,
            status: row.status,
            revision: row.revision,
          }),
        ),
      )
    },
  }
}

/**
 * Read current ledger entries with the original money fields.
 * @param service - Ledger snapshot reader, without mutation authority.
 * @returns complete transaction resource values and current revisions.
 */
export function expenseAdapter(service: Pick<Expense, 'snapshot'>): ResourceAdapter {
  return {
    templates: [template('expense', 'transactions')],
    async read(signal) {
      signal.throwIfAborted()
      const snapshot = await service.snapshot({})
      signal.throwIfAborted()
      return snapshot.transactions.map(row =>
        record('expense', 'transactions', row.id, row.description || row.category, {
          id: row.id,
          amount: row.amount,
          currency: row.currency,
          category: row.category,
          revision: row.revision,
        }),
      )
    },
  }
}

/**
 * Read current stock totals, versioned locations and immutable movement history.
 * @param service - Inventory snapshot reader, without command access.
 * @returns original physical-stock resource fields; movements retain their immutable identity.
 */
export function inventoryAdapter(service: Pick<Inventory, 'snapshot'>): ResourceAdapter {
  return {
    templates: ['items', 'locations', 'movements'].map(collection => template('inventory', collection)),
    async read(signal) {
      signal.throwIfAborted()
      const snapshot = await service.snapshot()
      signal.throwIfAborted()
      return [
        ...snapshot.items.map(row =>
          record('inventory', 'items', row.id, row.name, {
            id: row.id,
            name: row.name,
            unit: row.unit,
            minStock: row.minStock,
            targetStock: row.targetStock,
            totalQuantity: row.totalQuantity,
            restockQuantity: row.restockQuantity,
            lowStock: row.lowStock,
            revision: row.revision,
          }),
        ),
        ...snapshot.locations.map(row =>
          record('inventory', 'locations', row.id, row.name, {
            id: row.id,
            name: row.name,
            parentId: row.parentId,
            revision: row.revision,
          }),
        ),
        ...snapshot.movements.map(row =>
          record('inventory', 'movements', row.id, `${row.type} ${row.quantity}`, {
            id: row.id,
            itemId: row.itemId,
            locationId: row.locationId,
            type: row.type,
            quantity: row.quantity,
            beforeQty: row.beforeQty,
            afterQty: row.afterQty,
          }),
        ),
      ]
    },
  }
}

/**
 * Read saved bookmarks without opening files or collecting another page.
 * @param service - Current Library metadata reader.
 * @returns original bookmark title/URL fields plus the current metadata revision.
 */
export function libraryAdapter(service: Pick<Library, 'snapshot'>): ResourceAdapter {
  return {
    templates: [template('library', 'bookmarks')],
    async read(signal) {
      signal.throwIfAborted()
      const snapshot = await service.snapshot({ kind: 'bookmark' })
      signal.throwIfAborted()
      return snapshot.items.map(row =>
        record('library', 'bookmarks', row.id, row.title, {
          id: row.id,
          title: row.title,
          url: row.url,
          revision: row.revision,
        }),
      )
    },
  }
}

/**
 * Read itinerary metadata and each independently versioned child record.
 * @param service - Committed Travel aggregate reader.
 * @returns the original five Travel resources, including optional fields as JSON permits.
 */
export function travelAdapter(service: Pick<Travel, 'snapshot'>): ResourceAdapter {
  return {
    templates: ['trips', 'legs', 'activities', 'purchases', 'actions'].map(collection =>
      template('travel', collection),
    ),
    async read(signal) {
      signal.throwIfAborted()
      const snapshot = await service.snapshot()
      signal.throwIfAborted()
      return snapshot.trips.flatMap(({ legs, activities, purchases, actions, ...trip }) => [
        record('travel', 'trips', trip.id, trip.title, trip),
        ...legs.map(row => record('travel', 'legs', row.id, `${row.origin} → ${row.destination}`, row)),
        ...activities.map(row => record('travel', 'activities', row.id, row.title, row)),
        ...purchases.map(row => record('travel', 'purchases', row.id, row.title, row)),
        ...actions.map(row => record('travel', 'actions', row.id, row.title, row)),
      ])
    },
  }
}
