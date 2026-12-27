/** Native inventory service with atomic stock changes and durable retry receipts. */
import { createHash, randomUUID } from 'node:crypto'
import { EventEmitter, on } from 'node:events'
import { chmod, mkdir, open } from 'node:fs/promises'
import { dirname, isAbsolute } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { brandString } from '@deepseek-ai/dsh-brand'
import { Remote, RemoteError, remoteErrorOf, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { DataSource, type EntityManager } from 'typeorm'
import {
  balanceSchema,
  INVENTORY_SCHEMA_SQL,
  INVENTORY_SCHEMA_V2_SQL,
  INVENTORY_SCHEMA_VERSION,
  itemSchema,
  locationSchema,
  movementSchema,
  receiptSchema,
  effectSchema,
  eventSchema,
} from './database.ts'
import type { LocationRow, ReceiptRow } from './database.ts'
import { compensateInventory } from './compensation.ts'
import { recordInventoryEffects } from './effects.ts'
import { saveInventoryMovement } from './movements.ts'
import { applyQuantityDelta } from './stock.ts'
import type {
  InventoryCommand,
  InventoryCommandId,
  InventoryCommandResult,
  InventoryFailure,
  InventoryItemId,
  InventoryLocationId,
  InventoryReceipt,
  InventorySnapshot,
  InventoryEffectOwner,
  InventoryDomainEvent,
  InventoryEventId,
} from './types.ts'

/** Product-owned SQLite file; the path must be absolute. */
export interface Config {
  /** Absolute path to the fresh True North inventory SQLite file. */
  databasePath: string
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Physical household stock and human-confirmed business commands. */
    trueNorthInventory: TrueNorthInventory
    /** Cordis-owned per-file serializer for domains sharing one SQLite database. */
    trueNorthSqliteLock: { serialize<T>(databasePath: string, work: () => Promise<T>): Promise<T> }
  }
}

function hashCommand(command: InventoryCommand, owner: InventoryEffectOwner | null): string {
  const text = JSON.stringify(owner ? { command, owner } : command, (_key, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
      : value,
  )
  return createHash('sha256').update(text).digest('hex')
}

function replay(row: ReceiptRow, status: 'applied' | 'noop'): InventoryReceipt {
  return {
    status,
    resource: { uri: row.uri, revision: row.revision },
    output: {
      id: row.outputId,
      ...(row.name === null ? {} : { name: row.name }),
      ...(row.itemId === null ? {} : { itemId: row.itemId }),
      ...(row.afterQty === null ? {} : { afterQty: row.afterQty }),
    },
  }
}

function validThreshold(value: number | null | undefined): boolean {
  return value == null || (Number.isFinite(value) && value >= 0)
}

function conflict(expectedRevision: number | undefined, actualRevision: number): InventoryFailure | undefined {
  return expectedRevision !== undefined && expectedRevision !== actualRevision
    ? { status: 'conflict', expectedRevision, actualRevision }
    : undefined
}

function applied(
  collection: string,
  id: string,
  revision: number,
  output: InventoryReceipt['output'],
): InventoryReceipt {
  return { status: 'applied', resource: { uri: `tn://inventory/${collection}/${id}`, revision }, output }
}

/** Inventory mutations and summary streams inside the native DSH runtime. */
export class TrueNorthInventory extends TypertRemoteService {
  static Config = z.object({ databasePath: z.string().required() })
  private readonly database: DataSource
  private readonly changes = new EventEmitter()
  private readonly lifetime = new AbortController()
  private operations = Promise.resolve()

  /**
   * @param ctx - Cordis owner of the database and stream lifetime.
   * @param config - Explicit fresh product database location.
   */
  constructor(
    ctx: Context,
    private readonly config: Config,
  ) {
    super(ctx, 'trueNorthInventory')
    if (!isAbsolute(config.databasePath))
      throw new RemoteError('inventory/configuration', 'Inventory database path must be absolute', {})
    this.changes.setMaxListeners(0)
    this.database = new DataSource({
      type: 'sqlite',
      database: config.databasePath,
      entities: [itemSchema, locationSchema, balanceSchema, movementSchema, receiptSchema, effectSchema, eventSchema],
      synchronize: false,
    })
    ctx.effect(() => async () => {
      this.lifetime.abort()
      await this.operations
      if (this.database.isInitialized) await this.database.destroy()
    })
  }

  private withDbLock<T>(work: () => Promise<T>): Promise<T> {
    const lock = this.ctx.get('trueNorthSqliteLock')
    return lock ? lock.serialize(this.config.databasePath, work) : work()
  }

  /** Initialize native inventory storage and monotonically add receipt ownership to generation one. */
  async [Service.init](): Promise<void> {
    await this.withDbLock(async () => {
      await mkdir(dirname(this.config.databasePath), { recursive: true, mode: 0o700 })
      await open(this.config.databasePath, 'wx', 0o600).then(h => h.close()).catch(() => undefined)
      if (process.platform !== 'win32') await chmod(this.config.databasePath, 0o600).catch(() => undefined)
      await this.database.initialize()
      await this.database.query('PRAGMA busy_timeout = 5000')
      await this.database.query('PRAGMA journal_mode = WAL')
      await this.database.query('PRAGMA foreign_keys = ON')
      await this.database.query('PRAGMA synchronous = NORMAL')
      let shared = false
      const versions: { user_version: number }[] = await this.database.query('PRAGMA user_version')
      let version = versions[0]?.user_version
      const metaTables: { name: string }[] = await this.database.query(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'true_north_domain_meta'",
      )
      if (metaTables.length) {
        const metaRows: { domain: string; version: number }[] = await this.database.query(
          'SELECT domain, version FROM true_north_domain_meta',
        )
        shared = metaRows.some(row => row.domain !== 'inventory')
        if (shared) version = metaRows.find(row => row.domain === 'inventory')?.version ?? 0
      }
      if (version === INVENTORY_SCHEMA_VERSION) {
        await this.database.query('CREATE INDEX IF NOT EXISTS inventory_event_delivered ON inventory_event(delivered)')
        return
      }
      if (version !== 0 && version !== 1)
        throw new RemoteError('inventory/schema-version', 'Inventory database uses an unsupported schema version', {})
      await this.database.transaction(async (manager) => {
        await manager.query(
          'CREATE TABLE IF NOT EXISTS true_north_domain_meta (domain TEXT PRIMARY KEY NOT NULL, version INTEGER NOT NULL)',
        )
        if (version === 0) for (const sql of INVENTORY_SCHEMA_SQL) await manager.query(sql)
        for (const sql of INVENTORY_SCHEMA_V2_SQL) await manager.query(sql)
        await manager.query('CREATE INDEX IF NOT EXISTS inventory_event_delivered ON inventory_event(delivered)')
        await manager.query(
          `INSERT OR REPLACE INTO true_north_domain_meta (domain, version) VALUES ('inventory', ${INVENTORY_SCHEMA_VERSION})`,
        )
        if (!shared) await manager.query(`PRAGMA user_version = ${INVENTORY_SCHEMA_VERSION}`)
      })
    })
  }

  private run<T>(work: () => Promise<T>): Promise<T> {
    if (this.lifetime.signal.aborted)
      return Promise.reject(new RemoteError('inventory/closed', 'Inventory service is stopping', {}))
    const result = this.operations.then(() => this.withDbLock(work))
    this.operations = result.then(
      () => {},
      () => {},
    )
    return result
  }

  /**
   * Read committed items, locations, current balances and immutable movement history.
   * @returns a consistent inventory snapshot, including archived items.
   */
  @Remote
  async snapshot(): Promise<InventorySnapshot> {
    return this.run(async () => {
      const items = await this.database.getRepository(itemSchema).find({ order: { updatedAt: 'DESC', id: 'ASC' } })
      const locations = await this.database.getRepository(locationSchema).find({ order: { name: 'ASC', id: 'ASC' } })
      const balances = await this.database.getRepository(balanceSchema).find()
      const movements = await this.database
        .getRepository(movementSchema)
        .find({ order: { occurredAt: 'DESC', id: 'ASC' } })
      const totals = new Map<InventoryItemId, number>()
      for (const row of balances) totals.set(row.itemId, (totals.get(row.itemId) ?? 0) + row.quantity)
      const activeLocations = new Set(locations.map(location => location.id))
      return {
        items: items.map((row) => {
          const totalQuantity = totals.get(row.id) ?? 0
          return {
            ...row,
            createdAt: row.createdAt.toISOString(),
            updatedAt: row.updatedAt.toISOString(),
            totalQuantity,
            restockQuantity: row.targetStock === null ? 0 : Math.max(0, row.targetStock - totalQuantity),
            lowStock: row.minStock !== null && totalQuantity < row.minStock,
          }
        }),
        locations: locations.map(({ deletedAt: _deletedAt, ...row }) => ({
          ...row,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
        })),
        canTransfer:true,
        balances: balances.filter(row => activeLocations.has(row.locationId)),
        movements: movements.map(row => ({ ...row, occurredAt: row.occurredAt.toISOString() })),
      }
    })
  }

  /**
   * Follow committed inventory without exposing intermediate transaction state.
   * @param signal - Caller-owned stream cancellation.
   * @returns initial snapshot followed by successful mutations, until cancellation or unload.
   */
  @Remote({ mode: 'stream' })
  async *watch(signal: AbortSignal): AsyncIterable<InventorySnapshot> {
    const combined = AbortSignal.any([signal, this.lifetime.signal])
    const changes = on(this.changes, 'changed', { signal: combined })
    try {
      yield await this.snapshot()
      for await (const [] of changes) yield await this.snapshot()
    } catch (error) {
      if (!combined.aborted) throw error
    } finally {
      await changes.return?.()
    }
  }

  /**
   * Apply an explicitly confirmed mutation with its durable retry identity.
   * @param command - Requested item, location or stock change.
   * @param commandId - Nonempty identity reused for retries of exactly this command.
   * @returns an atomic receipt, idempotent replay, or business rejection with no committed changes.
   */
  @Remote
  async execute(command: InventoryCommand, commandId: InventoryCommandId): Promise<InventoryCommandResult> {
    return this.executeOwned(command, commandId, null)
  }

  /**
   * Apply a code-owned Workflow effect without exposing plan authority over the wire.
   * @param command - Validated forward or paired inverse mutation.
   * @param commandId - Stable native action retry identity.
   * @param owner - Actual native Workflow plan and authored node, or null for an ordinary action.
   * @returns the atomic domain receipt or a no-write business decision.
   */
  executeOwned(
    command: InventoryCommand,
    commandId: InventoryCommandId,
    owner: InventoryEffectOwner | null,
  ): Promise<InventoryCommandResult> {
    if (!commandId.trim()) throw new RemoteError('inventory/invalid-request', 'A command identity is required', {})
    return this.run(async () => {
      try {
        const inputHash = hashCommand(command, owner)
        const result = await this.database.transaction(async (manager) => {
          const receipts = manager.getRepository(receiptSchema)
          const existing = await receipts.findOneBy({ id: commandId })
          if (existing)
            return existing.inputHash === inputHash
              ? replay(existing, 'noop')
              : ({ status: 'rejected', code: 'idempotencyCollision' } as const)
          const decision = await this.applyCommand(manager, command, commandId, owner)
          if (decision.status !== 'applied' && decision.status !== 'noop') return decision
          await receipts.save({
            id: commandId,
            inputHash,
            uri: decision.resource.uri,
            revision: decision.resource.revision,
            outputId: decision.output.id,
            name: decision.output.name ?? null,
            itemId: decision.output.itemId ?? null,
            afterQty: decision.output.afterQty ?? null,
          })
          if (decision.status === 'applied') await recordInventoryEffects(manager, command, commandId, owner, decision)
          return decision
        })
        if (result.status === 'applied') this.changes.emit('changed')
        return result
      } catch (error) {
        if (remoteErrorOf(error)) throw error
        throw new RemoteError(
          'inventory/storage',
          'Inventory operation failed; retry with the same command identity',
          {},
          { cause: error },
        )
      }
    })
  }

  /**
   * Observe committed changes to wake a source-outbox consumer.
   * @param listener - Coalesced consumer wakeup after commit.
   * @returns disposer to release before draining the consumer.
   */
  observeChanges(listener: () => void): () => void {
    this.changes.on('changed', listener)
    return () => {
      this.changes.off('changed', listener)
    }
  }

  /**
   * Read committed source facts in durable insertion order.
   * @param limit - Positive bounded batch size chosen by the native consumer.
   * @returns pending facts that retain their original identities and occurrence times.
   */
  pendingEvents(limit: number): Promise<InventoryDomainEvent[]> {
    return this.run(async () =>
      (
        await this.database
          .getRepository(eventSchema)
          .createQueryBuilder('event')
          .where('event.delivered = :delivered', { delivered: false })
          .orderBy('event.rowid', 'ASC')
          .take(limit)
          .getMany()
      ).map(row => ({
        id: row.id,
        commandId: row.commandId,
        localId: row.localId,
        itemId: row.itemId,
        title: row.title,
        quantity: row.quantity,
        occurredAt: row.occurredAt.toISOString(),
        source: { uri: row.sourceUri, revision: row.sourceRevision },
      })),
    )
  }

  /**
   * Mark a source fact delivered after durable Workflow acceptance.
   * @param id - Fact accepted durably by Workflow.
   * @returns whether this acknowledgement changed a pending fact.
   */
  acknowledgeEvent(id: InventoryEventId): Promise<boolean> {
    return this.run(
      async () =>
        !!(await this.database.getRepository(eventSchema).delete({ id, delivered: false })).affected,
    )
  }

  private async resolveLocation(
    manager: EntityManager,
    input: { locationId?: InventoryLocationId; locationName?: string },
  ): Promise<LocationRow | InventoryFailure> {
    const repository = manager.getRepository(locationSchema)
    if (input.locationId) {
      return (
        (await repository.findOneBy({ id: input.locationId })) ?? {
          status: 'notFound',
          collection: 'locations',
          id: input.locationId,
        }
      )
    }
    const name = input.locationName?.trim() || '家'
    return (
      (await repository.findOneBy({ name })) ??
      repository.create({
        id: brandString<InventoryLocationId>(randomUUID()),
        name,
        parentId: null,
        note: null,
        revision: 1,
      })
    )
  }

  private async validateParent(
    manager: EntityManager,
    id: InventoryLocationId | undefined,
    parentId: InventoryLocationId | null | undefined,
  ): Promise<InventoryFailure | undefined> {
    let ancestor = parentId
    const visited = new Set<InventoryLocationId>()
    while (ancestor) {
      if (ancestor === id || visited.has(ancestor)) return { status: 'rejected', code: 'locationCycle' }
      visited.add(ancestor)
      const row = await manager.getRepository(locationSchema).findOneBy({ id: ancestor })
      if (!row) return { status: 'notFound', collection: 'locations', id: ancestor }
      ancestor = row.parentId
    }
    return undefined
  }

  private async applyCommand(
    manager: EntityManager,
    command: InventoryCommand,
    commandId: InventoryCommandId,
    owner: InventoryEffectOwner | null,
  ): Promise<InventoryCommandResult> {
    switch (command.kind) {
      case 'compensateItem':
      case 'compensateMovement':
        return compensateInventory(manager, command, commandId, owner)
      case 'createItem': {
        const input = command.input
        if (!input.name.trim()) return { status: 'rejected', code: 'nameRequired' }
        if (![input.minStock, input.targetStock, input.quantity].every(validThreshold))
          return { status: 'rejected', code: 'invalidQuantity' }
        const location = input.quantity ? await this.resolveLocation(manager, input) : undefined
        if (location && 'status' in location) return location
        const repository = manager.getRepository(itemSchema)
        const item = await repository.save(
          repository.create({
            id: brandString<InventoryItemId>(randomUUID()),
            name: input.name.trim(),
            category: input.category?.trim() || null,
            unit: input.unit?.trim() || '个',
            minStock: input.minStock ?? null,
            targetStock: input.targetStock ?? null,
            note: input.note ?? null,
            archived: false,
            revision: 1,
          }),
        )
        if (location && input.quantity) {
          await manager.getRepository(locationSchema).save(location)
          await saveInventoryMovement(manager, {
            itemId: item.id,
            itemName: item.name,
            location,
            type: 'inbound',
            beforeQty: 0,
            afterQty: input.quantity,
            balanceRevision: 1,
            itemRevision: item.revision,
            commandId,
            reversesMovementId: null,
            note: null,
          })
        }
        return applied('items', item.id, item.revision, { id: item.id, name: item.name })
      }
      case 'updateItem': {
        const repository = manager.getRepository(itemSchema)
        const row = await repository.findOneBy({ id: command.id })
        if (!row) return { status: 'notFound', collection: 'items', id: command.id }
        const stale = conflict(command.expectedRevision, row.revision)
        if (stale) return stale
        const input = command.input
        if (input.name !== undefined && !input.name.trim()) return { status: 'rejected', code: 'nameRequired' }
        if (![input.minStock, input.targetStock].every(validThreshold))
          return { status: 'rejected', code: 'invalidQuantity' }
        if (input.name !== undefined) row.name = input.name.trim()
        if (input.unit !== undefined) row.unit = input.unit.trim() || '个'
        if (input.category !== undefined) row.category = input.category?.trim() || null
        if (input.minStock !== undefined) row.minStock = input.minStock
        if (input.targetStock !== undefined) row.targetStock = input.targetStock
        if (input.note !== undefined) row.note = input.note
        if (input.archived !== undefined) row.archived = input.archived
        row.revision++
        await repository.save(row)
        return applied('items', row.id, row.revision, { id: row.id, name: row.name })
      }
      case 'createLocation':
      case 'updateLocation': {
        const repository = manager.getRepository(locationSchema)
        const row =
          command.kind === 'updateLocation'
            ? await repository.findOneBy({ id: command.id })
            : repository.create({
              id: brandString<InventoryLocationId>(randomUUID()),
              name: '',
              parentId: null,
              note: null,
              revision: 0,
            })
        if (!row)
          return {
            status: 'notFound',
            collection: 'locations',
            id: command.kind === 'updateLocation' ? command.id : '',
          }
        if (command.kind === 'updateLocation') {
          const stale = conflict(command.expectedRevision, row.revision)
          if (stale) return stale
        }
        const input = command.input
        if (input.name !== undefined) row.name = input.name.trim()
        if (!row.name) return { status: 'rejected', code: 'nameRequired' }
        const parentFailure = await this.validateParent(manager, row.id, input.parentId)
        if (parentFailure) return parentFailure
        if (input.parentId !== undefined) row.parentId = input.parentId
        if (input.note !== undefined) row.note = input.note
        row.revision++
        await repository.save(row)
        return applied('locations', row.id, row.revision, { id: row.id, name: row.name })
      }
      case 'deleteLocation': {
        const repository = manager.getRepository(locationSchema)
        const row = await repository.findOneBy({ id: command.id })
        if (!row) return { status: 'notFound', collection: 'locations', id: command.id }
        const stale = conflict(command.expectedRevision, row.revision)
        if (stale) return stale
        const balances = await manager.getRepository(balanceSchema).findBy({ locationId: row.id })
        if (balances.some(balance => balance.quantity !== 0)) return { status: 'rejected', code: 'locationOccupied' }
        if (await repository.countBy({ parentId: row.id })) return { status: 'rejected', code: 'locationHasChildren' }
        row.revision++
        await repository.save(row)
        await repository.softDelete(row.id)
        return applied('locations', row.id, row.revision, { id: row.id, name: row.name })
      }
      case 'transferStock': {
        if (command.from === command.to) return { status:'rejected',code:'invalidQuantity' }
        const item=await manager.getRepository(itemSchema).findOneBy({ id:command.itemId })
        if(!item)return { status:'notFound',collection:'items',id:command.itemId }
        if(item.archived)return { status:'rejected',code:'archived' }
        const steps=[]
        for(const type of ['outbound','inbound'] as const){
          const locationId=type==='outbound'?command.from:command.to
          const location=await manager.getRepository(locationSchema).findOneBy({ id:locationId })
          if(!location||location.deletedAt)return { status:'notFound',collection:'locations',id:locationId }
          const balance=await manager.getRepository(balanceSchema).findOneBy({ itemId:item.id,locationId })
          const previous=balance?.revision??0
          const stale=conflict(type==='outbound'?command.fromRevision:command.toRevision,previous)
          if(stale)return stale
          const beforeQty=balance?.quantity??0
          const quantity=applyQuantityDelta(beforeQty,type,command.quantity)
          if('error' in quantity)return { status:'rejected',code:quantity.error }
          steps.push({ location,type,beforeQty,afterQty:quantity.next,balanceRevision:previous+1 })
        }
        item.revision++
        await manager.getRepository(itemSchema).save(item)
        for (const step of steps) await saveInventoryMovement(manager, {
          ...step, itemId: item.id, itemName: item.name, itemRevision: item.revision, commandId, reversesMovementId: null, note: null,
        })
        return applied('items',item.id,item.revision,{ id:item.id,name:item.name })
      }
      case 'recordMovement': {
        const item = await manager.getRepository(itemSchema).findOneBy({ id: command.itemId })
        if (!item) return { status: 'notFound', collection: 'items', id: command.itemId }
        if (item.archived) return { status: 'rejected', code: 'archived' }
        const location = await this.resolveLocation(manager, command)
        if ('status' in location) return location
        const balance = await manager
          .getRepository(balanceSchema)
          .findOneBy({ itemId: item.id, locationId: location.id })
        const stale = conflict(command.expectedRevision, balance?.revision ?? 0)
        if (stale) return stale
        const current = balance?.quantity ?? 0
        const quantity = applyQuantityDelta(current, command.type, command.quantity, command.targetQuantity)
        if ('error' in quantity) return { status: 'rejected', code: quantity.error }
        await manager.getRepository(locationSchema).save(location)
        const revision = balance ? balance.revision + 1 : 1
        item.revision++
        await manager.getRepository(itemSchema).save(item)
        const movement = await saveInventoryMovement(manager, {
          itemId: item.id,
          itemName: item.name,
          location,
          type: command.type,
          beforeQty: current,
          afterQty: quantity.next,
          balanceRevision: revision,
          itemRevision: item.revision,
          commandId,
          reversesMovementId: null,
          note: command.note ?? null,
        })
        return applied('movements', movement.id, revision, {
          id: movement.id,
          itemId: item.id,
          afterQty: quantity.next,
        })
      }
      default: {
        const exhaustive: never = command
        throw new Error(`Unsupported inventory command: ${String(exhaustive)}`)
      }
    }
  }
}

export default TrueNorthInventory
