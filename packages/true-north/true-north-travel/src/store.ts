/** Fresh, instance-owned SQLite travel aggregates, retry receipts and durable event delivery. */
import { chmod, mkdir, open } from 'node:fs/promises'
import { dirname } from 'node:path'
import { DataSource, type EntityManager } from 'typeorm'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { eventSchema, receiptSchema, tripSchema } from './schema.ts'
import type { TravelCommandId, TravelDomainEvent, TravelEventId, TravelId, TravelReceipt, TravelTripDetail } from './types.ts'
function decodeTrip(row: { id: string; value: string }): TravelTripDetail {
  const trip = tripSchema.parse(JSON.parse(row.value))
  if (row.id !== trip.id) throw new Error('Travel aggregate identity differs from its SQLite key')
  return trip
}
/** One SQLite transaction; external domain handlers run after it commits. */
export class TravelTransaction {
  constructor(private readonly manager: EntityManager) { }
  /**
   * Read all validated itinerary aggregates in transaction order.
   * @returns complete validated aggregates in insertion order.
   */
  async trips(): Promise<TravelTripDetail[]> {
    const rows: {
      id: string
      value: string
    }[] = await this.manager.query('SELECT id, value FROM travel_trip ORDER BY rowid')
    return rows.map(decodeTrip)
  }
  /**
   * Read one validated itinerary aggregate.
   * @param id - Durable aggregate identity.
   * @returns its complete validated value, or absence.
   */
  async trip(id: TravelId): Promise<TravelTripDetail | null> {
    const rows: {
      id: string
      value: string
    }[] = await this.manager.query('SELECT id, value FROM travel_trip WHERE id = ?', [id])
    return rows[0] ? decodeTrip(rows[0]) : null
  }
  /**
   * Replace one complete validated itinerary aggregate.
   * @param trip - Complete detached aggregate whose effects and revisions commit together.
   */
  async save(trip: TravelTripDetail): Promise<void> {
    const json = JSON.stringify(trip)
    tripSchema.parse(JSON.parse(json))
    await this.manager.query('INSERT INTO travel_trip (id, value) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value', [
      trip.id,
      json,
    ])
  }
  /**
   * Remove the reviewed travel aggregate while retaining receipts and facts.
   * @param id - Aggregate already checked against the caller's reviewed revision.
   */
  async remove(id: TravelId): Promise<void> {
    await this.manager.query('DELETE FROM travel_trip WHERE id = ?', [id])
  }
  /**
   * Read the durable receipt of one unchanged command identity.
   * @param id - Stable command identity.
   * @returns the committed input hash and successful receipt.
   */
  async receipt(id: TravelCommandId): Promise<{
    hash: string
    result: TravelReceipt
  } | null> {
    const rows: {
      input_hash: string
      value: string
    }[] = await this.manager.query('SELECT input_hash, value FROM travel_receipt WHERE id = ?', [
      id,
    ])
    return rows[0] ? { hash: rows[0].input_hash, result: receiptSchema.parse(JSON.parse(rows[0].value)) } : null
  }
  /**
   * Commit the successful outcome and reviewed input hash.
   * @param id - Stable command identity.
   * @param hash - Canonical reviewed input hash.
   * @param result - Atomic mutation receipt.
   */
  async saveReceipt(id: TravelCommandId, hash: string, result: TravelReceipt): Promise<void> {
    await this.manager.query('INSERT INTO travel_receipt (id, input_hash, value) VALUES (?, ?, ?)', [
      id,
      hash,
      JSON.stringify(receiptSchema.parse(result)),
    ])
  }
  /**
   * Retain an immutable fact for durable downstream delivery.
   * @param event - Immutable domain fact committed with its mutation and receipt.
   */
  async event(event: TravelDomainEvent): Promise<void> {
    await this.manager.query('INSERT INTO travel_event (id, value, delivered) VALUES (?, ?, 0)', [
      event.id,
      JSON.stringify(eventSchema.parse(event)),
    ])
  }
  /**
   * Read a bounded batch of undelivered facts.
   * @param limit - Validated delivery batch size.
   * @returns oldest unacknowledged facts.
   */
  async pending(limit: number): Promise<TravelDomainEvent[]> {
    const rows: {
      value: string
    }[] = await this.manager.query('SELECT value FROM travel_event WHERE delivered = 0 ORDER BY rowid LIMIT ?', [
      limit,
    ])
    return rows.map(row => eventSchema.parse(JSON.parse(row.value)))
  }
  /**
   * Record durable downstream acceptance of a retained fact.
   * @param id - Fact whose registered consumer has durably accepted it.
   */
  async acknowledge(id: TravelEventId): Promise<void> {
    await this.manager.query('DELETE FROM travel_event WHERE id = ?', [id])
  }
}
/** SQLite resource lifetime; the service owns admission, serialization and draining. */
export class TravelStore {
  private readonly database: DataSource
  constructor(
    private readonly path: string,
    private readonly serialize?: <T>(work: () => Promise<T>) => Promise<T>,
  ) {
    this.database = new DataSource({ type: 'sqlite', database: path, entities: [], synchronize: false })
  }
  private withLock<T>(work: () => Promise<T>): Promise<T> {
    return this.serialize ? this.serialize(work) : work()
  }
  /** Open only the product's new database and reject unknown schema generations. */
  async open(): Promise<void> {
    await this.withLock(async () => {
      await mkdir(dirname(this.path), { recursive: true, mode: 0o700 })
      await open(this.path, 'wx', 0o600).then(h => h.close()).catch(() => undefined)
      if (process.platform !== 'win32') await chmod(this.path, 0o600).catch(() => undefined)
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
        shared = metaRows.some(row => row.domain !== 'travel')
        if (shared) version = metaRows.find(row => row.domain === 'travel')?.version ?? 0
      }
      if (version === 1) {
        await this.database.query('CREATE INDEX IF NOT EXISTS travel_event_delivered ON travel_event(delivered)')
        return
      }
      if (version !== 0)
        throw new RemoteError('travel/schema-version', 'Travel database uses an unsupported schema generation', {})
      await this.database.transaction(async (manager) => {
        await manager.query(
          'CREATE TABLE IF NOT EXISTS true_north_domain_meta (domain TEXT PRIMARY KEY NOT NULL, version INTEGER NOT NULL)',
        )
        await manager.query('CREATE TABLE travel_trip (id varchar PRIMARY KEY NOT NULL, value text NOT NULL)')
        await manager.query(
          'CREATE TABLE travel_receipt (id varchar PRIMARY KEY NOT NULL, input_hash varchar NOT NULL, value text NOT NULL)',
        )
        await manager.query(
          'CREATE TABLE travel_event (id varchar PRIMARY KEY NOT NULL, value text NOT NULL, '
            + 'delivered integer NOT NULL DEFAULT 0 CHECK(delivered IN (0, 1)))',
        )
        await manager.query('CREATE INDEX IF NOT EXISTS travel_event_delivered ON travel_event(delivered)')
        await manager.query("INSERT OR REPLACE INTO true_north_domain_meta (domain, version) VALUES ('travel', 1)")
        if (!shared) await manager.query('PRAGMA user_version = 1')
      })
    })
  }
  /**
   * Run owned work in one SQLite transaction.
   * @param operation - Work confined to one SQLite transaction.
   * @returns its committed result.
   */
  transaction<T>(operation: (transaction: TravelTransaction) => Promise<T>): Promise<T> {
    return this.withLock(() => this.database.transaction(manager => operation(new TravelTransaction(manager))))
  }
  /** Close after the owning service has stopped admission and drained every admitted call. */
  async close(): Promise<void> {
    if (this.database.isInitialized)
      await this.database.destroy()
  }
}
