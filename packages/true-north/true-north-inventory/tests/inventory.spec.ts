/** Transaction, retry and concurrency behavior against real isolated SQLite files. */
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { describe, expect, it, type TestContext } from 'vitest'
import TrueNorthInventory from '../src/index.ts'
import type { InventoryCommandId, InventoryItemId } from '../src/types.ts'

const commandId = () => brandString<InventoryCommandId>(randomUUID())

async function open(test: TestContext, existingPath?: string) {
  const root = await mkdtemp(join(tmpdir(), 'true-north-inventory-'))
  const path = existingPath ?? join(root, 'inventory.sqlite')
  const ctx = new Context()
  test.onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  const fiber = await ctx.plugin(TrueNorthInventory, { databasePath: path })
  return { ctx, fiber, path, service: ctx.trueNorthInventory }
}

async function seed(service: TrueNorthInventory) {
  const result = await service.execute({ kind: 'createItem', input: { name: '滤芯', minStock: 2, targetStock: 5, quantity: 3, locationName: '厨房' } }, commandId())
  expect(result.status).toBe('applied')
  const snapshot = await service.snapshot()
  return { item: snapshot.items[0]!, location: snapshot.locations[0]!, balance: snapshot.balances[0]! }
}

describe('native inventory', () => {
  it('commits initial stock, totals and immutable before/after movements together', async (test) => {
    const { service } = await open(test)
    const { item, location } = await seed(service)
    expect(item).toMatchObject({ totalQuantity: 3, restockQuantity: 2, lowStock: false })
    expect(await service.execute({ kind: 'recordMovement', itemId: item.id, locationId: location.id, type: 'outbound', quantity: 2, expectedRevision: 1 }, commandId()))
      .toMatchObject({ status: 'applied', output: { afterQty: 1 }, resource: { revision: 2 } })
    const snapshot = await service.snapshot()
    expect(snapshot.items[0]).toMatchObject({ totalQuantity: 1, restockQuantity: 4, lowStock: true })
    expect(snapshot.movements).toEqual(expect.arrayContaining([expect.objectContaining({ beforeQty: 3, afterQty: 1, quantity: -2 })]))
  })

  it('rejects invalid or stale stock changes without creating locations, balances or receipts', async (test) => {
    const { service } = await open(test)
    const { item, location } = await seed(service)
    const before = await service.snapshot()
    const retryKey = commandId()
    expect(await service.execute({ kind: 'recordMovement', itemId: item.id, locationName: '不应新建', type: 'outbound', quantity: 4 }, retryKey))
      .toEqual({ status: 'rejected', code: 'insufficientStock' })
    expect(await service.snapshot()).toEqual(before)
    expect(await service.execute({ kind: 'recordMovement', itemId: item.id, locationId: location.id, type: 'adjust', targetQuantity: 0, expectedRevision: 9 }, retryKey))
      .toEqual({ status: 'conflict', expectedRevision: 9, actualRevision: 1 })
    expect(await service.execute({ kind: 'recordMovement', itemId: item.id, locationId: location.id, type: 'adjust', targetQuantity: 0, expectedRevision: 1 }, retryKey))
      .toMatchObject({ status: 'applied', output: { afterQty: 0 } })
    expect(await service.execute({ kind: 'createItem', input: { name: '无效数量', quantity: Infinity } }, commandId()))
      .toEqual({ status: 'rejected', code: 'invalidQuantity' })
  })

  it('serializes simultaneous stock issues and applies each retry identity only once', async (test) => {
    const { service } = await open(test)
    const { item, location } = await seed(service)
    const command = { kind: 'recordMovement', itemId: item.id, locationId: location.id, type: 'outbound', quantity: 2 } as const
    const key = commandId()
    const results = await Promise.all([service.execute(command, key), service.execute(command, key), service.execute(command, commandId())])
    expect(results.map(result => result.status)).toEqual(['applied', 'noop', 'rejected'])
    expect((await service.snapshot()).items[0]?.totalQuantity).toBe(1)
    expect((await service.snapshot()).movements).toHaveLength(2)
    expect(await service.execute({ ...command, quantity: 1 }, key)).toEqual({ status: 'rejected', code: 'idempotencyCollision' })
  })

  it('retains command receipts after unload and process-equivalent database reopen', async (test) => {
    const first = await open(test)
    const key = commandId()
    const original = await first.service.execute({ kind: 'createItem', input: { name: '饮用水', unit: '瓶' } }, key)
    await first.fiber.dispose()
    expect(first.ctx.get('trueNorthInventory')).toBeUndefined()
    const second = await open(test, first.path)
    expect(await second.service.execute({ input: { unit: '瓶', name: '饮用水' }, kind: 'createItem' }, key))
      .toEqual({ ...original, status: 'noop' })
    expect((await second.service.snapshot()).items).toHaveLength(1)
    await expect(first.service.snapshot()).rejects.toMatchObject({ code: 'inventory/closed' })
  })

  it('advances a newly created balance beyond its absent revision for competing stock changes', async (test) => {
    const { service } = await open(test)
    const { item } = await seed(service)
    const command = { kind: 'recordMovement', itemId: item.id, locationName: '客厅', type: 'inbound', quantity: 1, expectedRevision: 0 } as const
    const results = await Promise.all([service.execute(command, commandId()), service.execute(command, commandId())])
    expect(results[0]).toMatchObject({ status: 'applied', resource: { revision: 1 } })
    expect(results[1]).toEqual({ status: 'conflict', expectedRevision: 0, actualRevision: 1 })
    expect((await service.snapshot()).items[0]?.totalQuantity).toBe(4)
  })

  it('finishes admitted mutations before unloading the database', async (test) => {
    const first = await open(test)
    const committing = first.service.execute({ kind: 'createItem', input: { name: '卸载期间已接收的入库', quantity: 2 } }, commandId())
    await first.fiber.dispose()
    expect(await committing).toMatchObject({ status: 'applied' })
    const second = await open(test, first.path)
    expect((await second.service.snapshot()).items[0]?.totalQuantity).toBe(2)
  })

  it('preserves location hierarchy and refuses occupied deletion or archived-item movement', async (test) => {
    const { service } = await open(test)
    const { item, location } = await seed(service)
    expect(await service.execute({ kind: 'deleteLocation', id: location.id, expectedRevision: 1 }, commandId()))
      .toEqual({ status: 'rejected', code: 'locationOccupied' })
    await service.execute({ kind: 'createLocation', input: { name: '橱柜', parentId: location.id } }, commandId())
    const child = (await service.snapshot()).locations.find(row => row.name === '橱柜')!
    expect(await service.execute({ kind: 'updateLocation', id: location.id, expectedRevision: 1, input: { parentId: child.id } }, commandId()))
      .toEqual({ status: 'rejected', code: 'locationCycle' })
    await service.execute({ kind: 'updateItem', id: item.id, expectedRevision: 1, input: { archived: true } }, commandId())
    expect(await service.execute({ kind: 'recordMovement', itemId: item.id, type: 'inbound', quantity: 1 }, commandId()))
      .toEqual({ status: 'rejected', code: 'archived' })
    expect(await service.execute({ kind: 'recordMovement', itemId: brandString<InventoryItemId>('missing'), type: 'inbound', quantity: 1 }, commandId()))
      .toMatchObject({ status: 'notFound', collection: 'items' })
  })

  it('keeps immutable location labels after deletion and ends an observer on unload', async (test) => {
    const { service, fiber } = await open(test)
    const { item, location } = await seed(service)
    const signal = new AbortController()
    const iterator = service.watch(signal.signal)[Symbol.asyncIterator]()
    await iterator.next()
    const next = iterator.next()
    await service.execute({ kind: 'recordMovement', itemId: item.id, locationId: location.id, type: 'adjust', targetQuantity: 0 }, commandId())
    expect(await next).toMatchObject({ value: { items: [{ totalQuantity: 0 }] } })
    expect(await service.execute({ kind: 'deleteLocation', id: location.id, expectedRevision: 1 }, commandId())).toMatchObject({ status: 'applied' })
    const snapshot = await service.snapshot()
    expect(snapshot.locations).toHaveLength(0)
    expect(snapshot.balances).toHaveLength(0)
    expect(snapshot.movements.every(row => row.locationName === '厨房')).toBe(true)
    const ending = iterator.next()
    await fiber.dispose()
    await ending
    expect(await iterator.next()).toMatchObject({ done: true })
  })

  it('normalizes fractional stock deltas without IEEE-754 precision drift', async () => {
    const { applyQuantityDelta } = await import('../src/stock.ts')
    const step1 = applyQuantityDelta(0.3, 'outbound', 0.1)
    expect(step1).toEqual({ delta: -0.1, next: 0.2 })
    const step2 = applyQuantityDelta('next' in step1 ? step1.next : 0, 'outbound', 0.2)
    expect(step2).toEqual({ delta: -0.2, next: 0 })
  })
})

it('moves stock between two reviewed balances atomically and replays one receipt',async (test)=>{
  const { service }=await open(test)
  const { item,location }=await seed(service)
  await service.execute({ kind:'createLocation',input:{ name:'抽屉',parentId:location.id } },commandId())
  const to=(await service.snapshot()).locations.find(row=>row.name==='抽屉')!.id
  const cmd={ kind:'transferStock' as const,itemId:item.id,from:location.id,to,quantity:2,fromRevision:1,toRevision:0 }
  const id=commandId()
  expect((await service.execute({ ...cmd,toRevision:2 },id)).status).toBe('conflict')
  expect((await service.snapshot()).movements).toHaveLength(1)
  expect((await service.execute(cmd,id)).status).toBe('applied')
  expect((await service.execute(cmd,id)).status).toBe('noop')
  const current=await service.snapshot()
  expect(current.movements).toHaveLength(3)
  expect(current.balances.find(row=>row.locationId===to)?.quantity).toBe(2)
  expect(current.balances.find(row=>row.locationId===location.id)?.quantity).toBe(1)
  expect(current.items[0]?.totalQuantity).toBe(3)
})
