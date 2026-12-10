/** Native Travel service: itinerary aggregates, human-reviewed mutations and durable cross-domain facts. */
import { createHash, randomUUID } from 'node:crypto'
import { EventEmitter, on } from 'node:events'
import { isAbsolute } from 'node:path'
import { Context, Service, FiberState } from '@deepseek-ai/cordis'
import schema from '@deepseek-ai/schemastery'
import { brandString } from '@deepseek-ai/dsh-brand'
import { Remote, RemoteError, remoteErrorOf, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { applyTravelCommand } from './mutations.ts'
import { TravelStore } from './store.ts'
import type * as T from './types.ts'
export { actionDispatchKey, purchasePostingKey } from './keys.ts'
/** Deployment-owned fresh database and per-itinerary limits. */
export interface Config {
  /** Absolute path within the independent True North data home. */
  databasePath: string
  /** Maximum combined legs, activities, purchases and actions in one itinerary. */
  maxTripComponents: number
  /** Maximum immutable facts returned in one Workflow delivery batch. */
  eventBatchSize: number
}
declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Personal itineraries and reviewed travel business commands. */
    trueNorthTravel: TrueNorthTravel
    /** Cordis-owned per-file serializer for domains sharing one SQLite database. */
    trueNorthSqliteLock: { serialize<T>(databasePath: string, work: () => Promise<T>): Promise<T> }
  }
}
function hash(command: T.TravelCommand): string {
  return createHash('sha256').update(JSON.stringify(command, (_key, value: unknown) => value
        && typeof value === 'object'
        && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
    : value)).digest('hex')
}
/** Older receipts retain their original applied/noop decision even when their ownership marker is absent. */
function replayReceipt(receipt: T.TravelReceipt, command: T.TravelCommand): T.TravelReceipt {
  const ownsEffect = (command.kind === 'recordExternalLink' || command.kind === 'completeActionFromExternal')
    && receipt.output.effectApplied === undefined
  return { ...receipt, status: 'noop', output: ownsEffect
    ? { ...receipt.output, effectApplied: receipt.status === 'applied' }
    : receipt.output }
}
/** One lifecycle owner for travel data, queued transactions and change followers. */
export class TrueNorthTravel extends TypertRemoteService {
  static Config: schema<Config> = schema.object({
    databasePath: schema.string().required(),
    maxTripComponents: schema.number().min(1).step(1).default(1000),
    eventBatchSize: schema.number().min(1).step(1).default(100),
  })
  private readonly owner: Context['fiber']
  private readonly store: TravelStore
  private readonly lifetime = new AbortController()
  private readonly changes = new EventEmitter()
  private operations: Promise<void> = Promise.resolve()
  /**
   * @param ctx - Owner of database and following streams.
   * @param config - Explicit fresh database path and bounded itinerary policy.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'trueNorthTravel')
    this.changes.setMaxListeners(0)
    this.owner = ctx.fiber
    if (!isAbsolute(config.databasePath))
      throw new RemoteError('travel/configuration', 'Travel database path must be absolute', {})
    this.store = new TravelStore(config.databasePath, (work) => {
      const lock = this.ctx.get('trueNorthSqliteLock')
      return lock ? lock.serialize(config.databasePath, work) : work()
    })
    ctx.effect(() => async () => {
      this.lifetime.abort()
      await this.operations
      await this.store.close()
    }, 'travel: drain transactions and close database')
  }
  /** Initialize only the product-owned fresh Travel schema. */
  async [Service.init](): Promise<void> { await this.store.open() }
  private stopping(): boolean {
    if (this.lifetime.signal.aborted)
      return true
    for (let fiber = this.owner;; fiber = fiber.parent.fiber) {
      if (fiber.uid === null || fiber.state === FiberState.UNLOADING)
        return true
      if (fiber.parent.fiber === fiber)
        return false
    }
  }
  private run<Result>(operation: () => Promise<Result>): Promise<Result> {
    if (this.stopping())
      return Promise.reject(new RemoteError('travel/closed', 'Travel service is stopping', {}))
    const result = this.operations.then(operation).catch((error: unknown) => {
      if (remoteErrorOf(error))
        throw error
      throw new RemoteError('travel/storage', 'Travel operation failed; retry with the same command identity and input', {}, {
        cause: error,
      })
    })
    this.operations = result.then(() => { }, () => { })
    return result
  }
  /**
   * Read a consistent committed Travel view.
   * @returns complete committed itineraries with current component limits.
   */
  @Remote
  snapshot(): Promise<T.TravelSnapshot> {
    return this.run(async () => ({
      trips: await this.store.transaction(tx => tx.trips()),
      limits: {
        maxTripComponents: this.config.maxTripComponents,
      },
    }))
  }
  /**
   * Read travel deletion counts without changing any resource.
   * @param id - Existing itinerary identity.
   * @returns dependent-resource and external-link counts before deletion, or absence.
   */
  @Remote
  deletePreview(id: T.TravelId): Promise<T.TravelDeletePreview | null> {
    return this.run(() => this.store.transaction(async (tx) => {
      const trip = await tx.trip(id)
      return trip
        ? {
          legCount: trip.legs.length,
          activityCount: trip.activities.length,
          purchaseCount: trip.purchases.length,
          actionCount: trip.actions.length,
          linkedExternalCount: trip.actions.filter(row => row.externalUri).length + trip.purchases.filter(row => row.externalUri).length,
        }
        : null
    }))
  }
  /**
   * Observe committed Travel replacements until cancellation or removal.
   * @param signal - Caller-owned cancellation.
   * @returns an initial committed snapshot and later replacements until cancellation or service removal.
   */
  @Remote({ mode: 'stream' })
  async *watch(signal: AbortSignal): AsyncIterable<T.TravelSnapshot> {
    const combined = AbortSignal.any([signal, this.lifetime.signal]), changes = on(this.changes, 'changed', { signal: combined })
    try {
      yield await this.snapshot()
      for await (const [] of changes)
        yield await this.snapshot()
    }
    catch (error) {
      if (!combined.aborted)
        throw error
    }
    finally {
      await changes.return?.()
    }
  }
  /**
   * Apply one explicit decision; unchanged retries replay the committed receipt.
   * @param command - Human-confirmed form or Workflow command with exact reviewed versions.
   * @param commandId - Stable identity reused only with this exact command.
   * @returns an atomic receipt or a no-write rejection, missing resource or version conflict.
   */
  @Remote
  execute(command: T.TravelCommand, commandId: T.TravelCommandId): Promise<T.TravelCommandResult> {
    if (!commandId.trim())
      return Promise.reject(new RemoteError('travel/invalid-request', 'A stable travel command identity is required', {}))
    return this.run(async () => {
      const result = await this.store.transaction(async (tx): Promise<T.TravelCommandResult> => {
        const inputHash = hash(command), previous = await tx.receipt(commandId)
        if (previous)
          return previous.hash === inputHash
            ? replayReceipt(previous.result, command)
            : {
              status: 'rejected',
              code: 'idempotencyCollision',
              reason: 'This command identity already belongs to different reviewed input.',
            }
        const now = new Date().toISOString(), candidate = applyTravelCommand(await tx.trips(), command, this.config.maxTripComponents, now)
        if (!('receipt' in candidate)) {
          if (candidate.status === 'noop')
            await tx.saveReceipt(commandId, inputHash, candidate)
          return candidate
        }
        if (candidate.remove)
          await tx.remove(candidate.trip.id)
        else
          await tx.save(candidate.trip)
        await tx.saveReceipt(commandId, inputHash, candidate.receipt)
        await tx.event({
          id: brandString<T.TravelEventId>(randomUUID()),
          commandId,
          kind: candidate.event,
          resource: candidate.receipt.resource,
          payload: candidate.receipt.output,
          occurredAt: now,
        })
        return candidate.receipt
      })
      if (result.status === 'applied')
        this.changes.emit('changed')
      return result
    })
  }
  /**
   * Observe committed changes without duplicating aggregate state.
   * @param listener - Coalescing wake-up callback; it must not throw or perform synchronous domain work.
   * @returns a disposer to remove before its consumer releases delivery resources.
   */
  observeChanges(listener: () => void): () => void {
    if (this.stopping())
      throw new RemoteError('travel/closed', 'Travel service is stopping', {})
    this.changes.on('changed', listener)
    return () => { this.changes.off('changed', listener) }
  }
  /**
   * Read the oldest facts awaiting durable Workflow acceptance.
   * @returns the oldest unacknowledged domain facts, bounded by deployment policy.
   */
  pendingEvents(): Promise<T.TravelDomainEvent[]> {
    return this.run(() => this.store.transaction(tx => tx.pending(this.config.eventBatchSize)))
  }
  /**
   * Mark an immutable fact delivered without deleting its history.
   * @param id - Immutable fact already accepted durably by its Workflow consumer.
   */
  acknowledgeEvent(id: T.TravelEventId): Promise<void> { return this.run(() => this.store.transaction(tx => tx.acknowledge(id))) }
}
export default TrueNorthTravel
