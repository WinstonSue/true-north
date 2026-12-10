/** Real SQLite ownership, immutable reversal audits and independent-change rejection. */
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it, onTestFinished } from 'vitest'
import Inventory from '../src/index.ts'
import type * as I from '../src/types.ts'
import { INVENTORY_SCHEMA_SQL } from '../src/database.ts'

const key = () => brandString<I.InventoryCommandId>(randomUUID())
const owner = (scope: string, nodeKey: string): I.InventoryEffectOwner => ({
  scope: brandString<I.InventoryEffectOwnerId>(scope),
  nodeKey,
})
function receipt(value: I.InventoryCommandResult): I.InventoryReceipt {
  if (value.status !== 'applied' && value.status !== 'noop') throw new Error(JSON.stringify(value))
  return value
}
async function fixture(prepare?: (path: string) => void, path?: string) {
  const root = await mkdtemp(join(tmpdir(), 'true-north-inventory-inverse-')),
    databasePath = path ?? join(root, 'inventory.sqlite'),
    ctx = new Context()
  if (prepare) prepare(databasePath)
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  const fiber = await ctx.plugin(Inventory, { databasePath })
  return { root, path: databasePath, ctx, fiber, service: ctx.trueNorthInventory }
}
async function seed(service: Inventory, execution: I.InventoryEffectOwner | null = null) {
  const id = key(),
    result = receipt(
      await service.executeOwned(
        { kind: 'createItem', input: { name: 'Audited stock', quantity: 10, locationName: 'Home' } },
        id,
        execution,
      ),
    ),
    snapshot = await service.snapshot()
  return { id, result, item: snapshot.items[0]!, location: snapshot.locations[0]!, initial: snapshot.movements[0]! }
}
async function move(
  service: Inventory,
  itemId: I.InventoryItemId,
  locationId: I.InventoryLocationId,
  type: I.MovementType,
  execution: I.InventoryEffectOwner | null = null,
) {
  return receipt(
    await service.executeOwned(
      {
        kind: 'recordMovement',
        itemId,
        locationId,
        type,
        ...(type === 'adjust' ? { targetQuantity: 4 } : { quantity: 3 }),
      },
      key(),
      execution,
    ),
  )
}
function inverse(result: I.InventoryReceipt): I.InventoryCommand {
  return {
    kind: 'compensateMovement',
    id: brandString<I.InventoryMovementId>(result.output.id),
    expectedRevision: result.resource.revision,
  }
}

it('archives only the receipt-owned creation and appends an audited inverse of its initial stock', async () => {
  const f = await fixture(),
    original = await seed(f.service),
    id = key(),
    command: I.InventoryCommand = { kind: 'compensateItem', id: original.item.id, expectedRevision: 1 }
  const reversed = receipt(await f.service.execute(command, id)),
    snapshot = await f.service.snapshot()
  expect(snapshot.items[0]).toMatchObject({ archived: true, totalQuantity: 0, revision: 2 })
  expect(snapshot.movements.find(row => row.id === original.initial.id)).toEqual(original.initial)
  expect(snapshot.movements.find(row => row.reversesMovementId === original.initial.id)).toMatchObject({
    type: 'outbound',
    beforeQty: 10,
    afterQty: 0,
    quantity: -10,
    commandId: id,
    itemRevision: 2,
    balanceRevision: 2,
  })
  expect(await f.service.execute(command, id)).toEqual({ ...reversed, status: 'noop' })
  expect(await f.service.execute(command, key())).toEqual({ ...reversed, status: 'noop' })
  expect((await f.service.snapshot()).movements).toHaveLength(2)
})
it.each(['inbound', 'outbound', 'adjust'] as const)(
  'compensates %s with another immutable movement and retains every original before/after receipt',
  async (type) => {
    const f = await fixture(),
      seeded = await seed(f.service),
      forward = await move(f.service, seeded.item.id, seeded.location.id, type),
      before = await f.service.snapshot(),
      id = key()
    receipt(await f.service.execute(inverse(forward), id))
    const after = await f.service.snapshot()
    expect(after.items[0]?.totalQuantity).toBe(10)
    expect(after.movements).toHaveLength(3)
    for (const movement of before.movements)
      expect(after.movements.find(row => row.id === movement.id)).toEqual(movement)
    expect(after.movements.find(row => row.commandId === id)).toMatchObject({
      reversesMovementId: forward.output.id,
      afterQty: 10,
      beforeQty: forward.output.afterQty,
    })
  },
)
it('requires the original native plan and node; a wire caller cannot impersonate plan compensation', async () => {
  const f = await fixture(),
    scope = owner('plan-one', 'create'),
    seeded = await seed(f.service, scope),
    command: I.InventoryCommand = { kind: 'compensateItem', id: seeded.item.id, expectedRevision: 1 }
  for (const execution of [null, owner('plan-two', 'create'), owner('plan-one', 'different-node')])
    expect(await f.service.executeOwned(command, key(), execution)).toEqual({
      status: 'rejected',
      code: 'notCompensatable',
    })
  expect(await f.service.executeOwned(command, key(), scope)).toMatchObject({ status: 'applied' })
})
it('allows reverse-order rollback only through complete receipt-owned pairs in the same native plan', async () => {
  const f = await fixture(),
    createOwner = owner('one-plan', 'create'),
    seeded = await seed(f.service, createOwner),
    firstOwner = owner('one-plan', 'first'),
    secondOwner = owner('one-plan', 'second')
  const first = await move(f.service, seeded.item.id, seeded.location.id, 'inbound', firstOwner),
    second = await move(f.service, seeded.item.id, seeded.location.id, 'outbound', secondOwner)
  expect(await f.service.executeOwned(inverse(second), key(), secondOwner)).toMatchObject({ status: 'applied' })
  expect(await f.service.executeOwned(inverse(first), key(), firstOwner)).toMatchObject({ status: 'applied' })
  expect(
    await f.service.executeOwned(
      { kind: 'compensateItem', id: seeded.item.id, expectedRevision: 1 },
      key(),
      createOwner,
    ),
  ).toMatchObject({ status: 'applied' })
  const snapshot = await f.service.snapshot()
  expect(snapshot.items[0]).toMatchObject({ totalQuantity: 0, archived: true, revision: 6 })
  expect(snapshot.movements).toHaveLength(6)
  expect(snapshot.movements.filter(row => row.reversesMovementId !== null)).toHaveLength(3)
})
it.each(['metadata', 'other-location', 'same-quantity', 'other-plan'] as const)(
  'refuses an old inverse after independent %s changes',
  async (change) => {
    const f = await fixture(),
      seeded = await seed(f.service),
      execution = owner('original-plan', 'original'),
      forward = await move(f.service, seeded.item.id, seeded.location.id, 'inbound', execution)
    switch (change) {
      case 'metadata':
        await f.service.execute(
          { kind: 'updateItem', id: seeded.item.id, expectedRevision: 2, input: { note: 'Independent edit' } },
          key(),
        )
        break
      case 'other-location':
        await f.service.execute(
          {
            kind: 'recordMovement',
            itemId: seeded.item.id,
            locationName: 'Another location',
            type: 'inbound',
            quantity: 1,
          },
          key(),
        )
        break
      case 'same-quantity':
        await f.service.execute(
          {
            kind: 'recordMovement',
            itemId: seeded.item.id,
            locationId: seeded.location.id,
            type: 'outbound',
            quantity: 1,
          },
          key(),
        )
        await f.service.execute(
          {
            kind: 'recordMovement',
            itemId: seeded.item.id,
            locationId: seeded.location.id,
            type: 'inbound',
            quantity: 1,
          },
          key(),
        )
        break
      case 'other-plan': {
        const other = owner('independent-plan', 'other'),
          result = await move(f.service, seeded.item.id, seeded.location.id, 'inbound', other)
        receipt(await f.service.executeOwned(inverse(result), key(), other))
        break
      }
    }
    const before = await f.service.snapshot(),
      events = await f.service.pendingEvents(100)
    expect(await f.service.executeOwned(inverse(forward), key(), execution)).toMatchObject({
      status: 'conflict',
      expectedRevision: 2,
    })
    expect(await f.service.snapshot()).toEqual(before)
    expect(await f.service.pendingEvents(100)).toEqual(events)
  },
)
it('serializes simultaneous inverse identities and records only one compensating movement', async () => {
  const f = await fixture(),
    seeded = await seed(f.service),
    forward = await move(f.service, seeded.item.id, seeded.location.id, 'inbound')
  expect(
    (await Promise.all([f.service.execute(inverse(forward), key()), f.service.execute(inverse(forward), key())])).map(
      row => row.status,
    ),
  ).toEqual(['applied', 'noop'])
  expect((await f.service.snapshot()).movements).toHaveLength(3)
})
it('rolls back the balance, movement, inverse ownership and receipt when outbox persistence fails', async () => {
  const f = await fixture(),
    seeded = await seed(f.service),
    forward = await move(f.service, seeded.item.id, seeded.location.id, 'inbound'),
    id = key(),
    before = await f.service.snapshot(),
    events = await f.service.pendingEvents(100),
    db = new DatabaseSync(f.path)
  try {
    db.exec(
      "CREATE TRIGGER reject_inverse_event BEFORE INSERT ON inventory_event WHEN NEW.local_id = 'stockOutbound' BEGIN SELECT RAISE(FAIL, 'interrupted durable fact'); END",
    )
    await expect(f.service.execute(inverse(forward), id)).rejects.toMatchObject({ code: 'inventory/storage' })
    expect(await f.service.snapshot()).toEqual(before)
    expect(await f.service.pendingEvents(100)).toEqual(events)
    db.exec('DROP TRIGGER reject_inverse_event')
  } finally {
    db.close()
  }
  receipt(await f.service.execute(inverse(forward), id))
  await f.fiber.dispose()
  const reopened = await fixture(undefined, f.path)
  expect(await reopened.service.execute(inverse(forward), id)).toMatchObject({ status: 'noop' })
  expect((await reopened.service.snapshot()).movements).toHaveLength(3)
  await reopened.fiber.dispose()
})
it('upgrades schema one additively and reports historical movement ownership as null', async () => {
  const f = await fixture((path) => {
    const db = new DatabaseSync(path)
    try {
      for (const sql of INVENTORY_SCHEMA_SQL) db.exec(sql)
      db.exec("INSERT INTO inventory_item (id, name, unit) VALUES ('legacy-item', 'Existing', 'unit')")
      db.exec("INSERT INTO inventory_location (id, name) VALUES ('legacy-location', 'Historical home')")
      db.exec(
        "INSERT INTO inventory_balance (item_id, location_id, quantity, revision) VALUES ('legacy-item', 'legacy-location', 3, 1)",
      )
      db.exec(
        "INSERT INTO inventory_movement (id, item_id, item_name, location_id, location_name, type, quantity, before_qty, after_qty, occurred_at) VALUES ('legacy-movement', 'legacy-item', 'Existing', 'legacy-location', 'Historical home', 'inbound', 3, 0, 3, datetime('now'))",
      )
      db.exec(
        "INSERT INTO inventory_receipt (id, input_hash, uri, revision, output_id, name) VALUES ('legacy-create', '9a660caadfa1bdf335b7a95e96f171217d3e6c9f36b47a8f09030d93c5013f33', 'tn://inventory/items/legacy-item', 1, 'legacy-item', 'Existing')",
      )
      db.exec('PRAGMA user_version = 1')
    } finally {
      db.close()
    }
  })
  const snapshot = await f.service.snapshot()
  expect(snapshot.items[0]?.totalQuantity).toBe(3)
  expect(snapshot.movements[0]).toMatchObject({
    commandId: null,
    reversesMovementId: null,
    itemRevision: null,
    balanceRevision: null,
  })
  expect(
    await f.service.execute(
      { kind: 'compensateMovement', id: brandString<I.InventoryMovementId>('legacy-movement'), expectedRevision: 1 },
      key(),
    ),
  ).toEqual({ status: 'rejected', code: 'notCompensatable' })
  expect(
    await f.service.execute(
      { kind: 'createItem', input: { name: 'Existing', unit: 'unit' } },
      brandString<I.InventoryCommandId>('legacy-create'),
    ),
  ).toMatchObject({ status: 'noop', output: { id: 'legacy-item', name: 'Existing' } })
  expect(await f.service.pendingEvents(100)).toEqual([])
  const db = new DatabaseSync(f.path)
  try {
    expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 2 })
  } finally {
    db.close()
  }
})

it('refuses a balanced same-plan chain whose claimed inverse has no matching durable receipt', async () => {
  const f = await fixture(),
    seeded = await seed(f.service),
    firstOwner = owner('same-plan', 'first'),
    secondOwner = owner('same-plan', 'second')
  const first = await move(f.service, seeded.item.id, seeded.location.id, 'inbound', firstOwner),
    second = await move(f.service, seeded.item.id, seeded.location.id, 'inbound', secondOwner),
    inverseId = key()
  receipt(await f.service.executeOwned(inverse(second), inverseId, secondOwner))
  const before = await f.service.snapshot(),
    db = new DatabaseSync(f.path)
  try {
    db.prepare('DELETE FROM inventory_receipt WHERE id = ?').run(inverseId)
  } finally {
    db.close()
  }
  await expect(f.service.executeOwned(inverse(first), key(), firstOwner)).rejects.toMatchObject({
    code: 'inventory/storage',
  })
  expect(await f.service.snapshot()).toEqual(before)
})
