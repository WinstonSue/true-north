/** A domain-neutral inbox owns persistent read state, suppression and exact user retries. */
import { createHash } from 'node:crypto'
import { EventEmitter, on } from 'node:events'
import { chmod, mkdir, open } from 'node:fs/promises'
import { dirname, isAbsolute } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { z as json } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { Remote, RemoteError, remoteErrorOf, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { DataSource, IsNull } from 'typeorm'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { NOTIFICATION_SCHEMA_SQL, muteSchema, notificationSchema, receiptSchema, type NotificationRow } from './database.ts'
import { Phone } from './ios.ts'
export { issueLocalCertificate } from './ios-tls.ts'
import type * as N from './types.ts'

/** Independent fresh storage and the maximum number of visible inbox rows. */
export interface Config {
  /** LAN listener port, allocated only after opt-in. */ iosPort?: number
  /** Absolute path to a fresh independent SQLite file. */ databasePath: string
  /** Maximum rows in one observed or historical page. */ maxInboxItems: number
  /** Maximum title characters accepted from a source. */ maxTitleLength: number
  /** Maximum body characters accepted from a source. */ maxBodyLength: number
  /** Maximum characters in source namespaces and deduplication keys. */ maxKeyLength: number
  /** Maximum characters in a target URI or panel identity. */ maxTargetLength: number
  /** Maximum UTF-8 bytes of the complete source input JSON. */ maxInputBytes: number
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Persistent inbox and source-scoped notification delivery. */
    trueNorthNotifications: TrueNorthNotifications
    /** Cordis-owned per-file serializer for domains sharing one SQLite database. */
    trueNorthSqliteLock: { serialize<T>(databasePath: string, work: () => Promise<T>): Promise<T> }
  }
}
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Fresh storage or inbox limits are invalid. */ 'notifications/configuration': Record<string, never>
    /** An unsupported database generation cannot be opened. */ 'notifications/schema-version': Record<string, never>
    /** Durable storage could not confirm the operation. */ 'notifications/storage': Record<string, never>
    /** Shutdown has stopped new operation admission. */ 'notifications/closed': Record<string, never>
    /** Input fields or a command retry identity are invalid. */ 'notifications/invalid-request': Record<string, never>
    /** A retry identity already belongs to different input. */ 'notifications/idempotency-collision': Record<string, never>
  }
}

const text = json.string().min(1), targetSchema = json.discriminatedUnion('kind', [
  json.object({ kind: json.literal('entity'), uri: text }).strict(),
  json.object({ kind: json.literal('panel'), panelId: text.transform(brandString<N.NotificationPanelId>) }).strict(),
])
const inputSchema = json.object({
  source: text, dedupeKey: text, muteKey: text.optional(), title: text, body: json.string(), target: targetSchema.nullable(),
}).strict()
const storedSchema = inputSchema.extend({ muteKey: text })
const resultSchema = json.object({ status: json.enum(['applied', 'notFound']), affected: json.number().int().nonnegative() }).strict()
const timeSchema = json.iso.datetime()
function identity(source: string, key: string): N.NotificationId {
  return brandString<N.NotificationId>(createHash('sha256').update(JSON.stringify([source, key])).digest('hex'))
}
function value(row: NotificationRow): N.NotificationRecord {
  const payload = storedSchema.parse(JSON.parse(row.payload))
  if (row.id !== identity(payload.source, payload.dedupeKey) || row.source !== payload.source || row.dedupeKey !== payload.dedupeKey || row.muteKey !== payload.muteKey) throw new Error('Notification identity differs from its persisted source keys.')
  return {
    ...payload, id: brandString<N.NotificationId>(row.id), createdAt: timeSchema.parse(row.createdAt),
    updatedAt: timeSchema.parse(row.updatedAt), readAt: row.readAt === null ? null : timeSchema.parse(row.readAt),
  }
}

/** A source may disappear without deleting notifications, acknowledgements or mute preferences. */
export class TrueNorthNotifications extends TypertRemoteService {
  static Config: z<Config> = z.object({ iosPort:z.number().min(1024).max(65535).step(1).default(38443),
    databasePath: z.string().required(), maxInboxItems: z.number().min(1).step(1).default(80),
    maxTitleLength: z.number().min(1).step(1).default(240), maxBodyLength: z.number().min(1).step(1).default(16384),
    maxKeyLength: z.number().min(1).step(1).default(512),
    maxTargetLength: z.number().min(1).step(1).default(2048), maxInputBytes: z.number().min(1).step(1).default(65536),
  })
  private readonly database: DataSource
  private readonly lifetime = new AbortController()
  private readonly changes = new EventEmitter()
  private credentialScope: Context | undefined
  private readonly phone: Phone
  private delivery=Promise.resolve()
  private operations = Promise.resolve()

  /** @param ctx - Owner of database, streams and admitted operations. @param config - Fresh storage and visible-page limit. */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'trueNorthNotifications')
    this.phone = new Phone(() => {
      if (!this.credentialScope) throw new RemoteError('notifications/configuration', 'Credential provider unavailable.', {})
      return this.credentialScope.credentials
    }, config.databasePath, config.iosPort ?? 38443)
    this.changes.setMaxListeners(0)
    if (!isAbsolute(config.databasePath)) throw new RemoteError('notifications/configuration', 'Notification database path must be absolute.', {})
    this.database = new DataSource({ type: 'sqlite', database: config.databasePath, entities: [notificationSchema, muteSchema, receiptSchema], synchronize: false })
    ctx.effect(() => async () => { this.lifetime.abort(); await this.operations; await this.delivery; await this.phone.close(); if (this.database.isInitialized) await this.database.destroy() }, 'notifications: drain operations and close storage')
  }

  private withDbLock<R>(work: () => Promise<R>): Promise<R> {
    const lock = this.ctx.get('trueNorthSqliteLock')
    return lock ? lock.serialize(this.config.databasePath, work) : work()
  }

  /** Open only the current database generation or create a fresh one. */
  async [Service.init](): Promise<void> {
    try {
      await this.withDbLock(async()=>{
        await this.openDatabase()
        await this.database.query('CREATE TABLE IF NOT EXISTS notification_ios (id TEXT PRIMARY KEY, category TEXT NOT NULL, device TEXT NOT NULL, status TEXT NOT NULL)')
      })
      this.ctx.inject(['credentials'], (scope)=>{
        scope.effect(()=>{
          this.credentialScope = scope
          void this.phone.command('status').then(() => { this.drain() }, () => { this.phone.failed = true })
          return async () => {
            this.credentialScope = undefined
            await this.phone.close()
          }
        },'Restore local iOS preferences')
      })
    }
    catch (error) {
      if (remoteErrorOf(error)) throw error
      throw new RemoteError('notifications/storage', 'Notification storage could not be opened.', {}, { cause: error })
    }
  }

  private async openDatabase(): Promise<void> {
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
    const allTables: { name: string }[] = await this.database.query(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    )
    if (allTables.some(row => row.name === 'true_north_domain_meta')) {
      const metaRows: { domain: string; version: number }[] = await this.database.query(
        'SELECT domain, version FROM true_north_domain_meta',
      )
      shared = metaRows.some(row => row.domain !== 'notifications')
      if (shared) version = metaRows.find(row => row.domain === 'notifications')?.version ?? 0
    }
    if (version === 1) return
    if (version !== 0)
      throw new RemoteError('notifications/schema-version', 'Notification database generation is unsupported.', {})
    if (!shared && allTables.some(row => row.name !== 'true_north_domain_meta'))
      throw new RemoteError('notifications/configuration', 'Notifications require a fresh independent database.', {})
    await this.database.transaction(async (manager) => {
      await manager.query(
        'CREATE TABLE IF NOT EXISTS true_north_domain_meta (domain TEXT PRIMARY KEY NOT NULL, version INTEGER NOT NULL)',
      )
      for (const sql of NOTIFICATION_SCHEMA_SQL) await manager.query(sql)
      await manager.query(
        "INSERT OR REPLACE INTO true_north_domain_meta (domain, version) VALUES ('notifications', 1)",
      )
      if (!shared) await manager.query('PRAGMA user_version = 1')
    })
  }

  /** Register the organizer's read-only feed.
   * @param read - Resolve one current calendar.
   * @returns Registration disposer.
   */
  registerCalendar(read:()=>Promise<string>):()=>void{
    this.phone.calendar=read
    return ()=>{if(this.phone.calendar===read)delete this.phone.calendar}
  }

  /** Manage LAN access from desktop Settings.
   * @param action - Requested settings operation.
   * @returns Public pairing and preference state.
   */
  @Remote
  async phoneSettings(action:string):Promise<N.PhoneStatus>{
    const operation = json.union([
      json.enum(['status','enable','export','stop','calendar','revoke','pair','confirm','unlink','test']),
      json.string().regex(/^(on|off):(todo|task|habit|expense|automation|workflow|other)$/),
    ])
    if (!operation.safeParse(action).success || this.lifetime.signal.aborted)
      throw new RemoteError('notifications/invalid-request','Invalid phone operation.',{})
    try{return await this.phone.command(action)}
    catch(error){throw new RemoteError('notifications/configuration','Check network, credentials and local certificate settings.',{},{ cause:error })}
  }

  private drain(){
    this.delivery=this.delivery.then(async()=>{
      while(!this.lifetime.signal.aborted){
        const row=await this.run(async()=>{
          const rows:{ id:string;category:string;device:string;payload:string }[]=await this.database.query(
            "SELECT q.id,q.category,q.device,n.payload FROM notification_ios q JOIN notification n ON q.id=n.id WHERE q.status='pending' ORDER BY q.rowid LIMIT 1")
          const item=rows[0]
          if(!item)return
          const data=storedSchema.parse(JSON.parse(item.payload))
          const muted=await this.database.getRepository(muteSchema).findOneBy({ id:identity(data.source,data.muteKey) })
          await this.database.query("UPDATE notification_ios SET status='uncertain' WHERE id=?",[item.id])
          return { ...item,data,muted }
        })
        if(!row)return
        if(!row.muted&&row.device===this.phone.destination(row.category)){
          try{await this.phone.send(row.category,row.id,row.data.title,row.data.body,row.device)}
          catch(_error){this.phone.failed=true;continue}
        }
        await this.run(async()=>{await this.database.query('DELETE FROM notification_ios WHERE id=?',[row.id])})
      }
    }).catch(()=>{this.phone.failed=true})
  }

  private run<R>(work: () => Promise<R>): Promise<R> {
    if (this.lifetime.signal.aborted) return Promise.reject(new RemoteError('notifications/closed', 'The notification inbox is stopping.', {}))
    const result = this.operations.then(() => this.withDbLock(work)).catch((error: unknown) => {
      if (remoteErrorOf(error)) throw error
      throw new RemoteError('notifications/storage', 'Notification storage could not confirm this operation. Retry with the unchanged identity.', {}, { cause: error })
    })
    this.operations = result.then(() => {}, () => {})
    return result
  }

  /**
   * Store the current source presentation while preserving original creation and read state.
   * @param growthKind - Domain classification of an organizer reminder.
   * @param input - Complete source-owned presentation and stable deduplication key.
   * @returns durable acceptance, including suppressed delivery for a muted key.
   */
  upsert(input: N.NotificationInput, growthKind?:'todo'|'habit'|'task'): Promise<N.NotificationUpsertResult> {
    const parsed = inputSchema.safeParse(input)
    if (!parsed.success) return Promise.reject(new RemoteError('notifications/invalid-request', 'Notification fields are invalid.', {}))
    const data = {
      source: parsed.data.source, dedupeKey: parsed.data.dedupeKey, muteKey: parsed.data.muteKey ?? parsed.data.dedupeKey,
      title: parsed.data.title, body: parsed.data.body, target: parsed.data.target,
    }
    const target = data.target === null ? '' : data.target.kind === 'entity' ? data.target.uri : data.target.panelId
    if (!data.source.trim() || !data.dedupeKey.trim() || !data.muteKey.trim() || !data.title.trim() || data.source.length > this.config.maxKeyLength || data.dedupeKey.length > this.config.maxKeyLength || data.muteKey.length > this.config.maxKeyLength || data.title.length > this.config.maxTitleLength || data.body.length > this.config.maxBodyLength || target.length > this.config.maxTargetLength || Buffer.byteLength(JSON.stringify(data), 'utf8') > this.config.maxInputBytes)
      return Promise.reject(new RemoteError('notifications/invalid-request', 'Notification fields exceed the configured limits.', {}))
    return this.run(async () => {
      const id = identity(data.source, data.dedupeKey)
      const result = await this.database.transaction(async (manager) => {
        const repo = manager.getRepository(notificationSchema), previous = await repo.findOneBy({ id }), payload = JSON.stringify(data)
        if (previous && value(previous).muteKey !== data.muteKey) throw new RemoteError('notifications/invalid-request', 'A notification cannot change its original mute key.', {})
        if (await manager.getRepository(muteSchema).findOneBy({ id: identity(data.source, data.muteKey) })) return { status: 'muted' as const, id, changed: false }
        if (previous?.payload !== payload) {
          const now = new Date().toISOString()
          await repo.save({
            id, source: data.source, dedupeKey: data.dedupeKey, muteKey: data.muteKey, payload,
            createdAt: previous?.createdAt ?? now, updatedAt: now, readAt: previous?.readAt ?? null,
          })
        }
        const category=data.source==='growth'?growthKind:data.source.startsWith('automation')?'automation':
          ['expense','workflow'].includes(data.source)?data.source:'other'
        const device=!previous&&category&&category!=='habit'&&this.phone.destination(category)
        if(device)await manager.query("INSERT INTO notification_ios(id,category,device,status) VALUES(?,?,?,'pending')",[id,category,device])
        return { status: 'stored' as const, id, changed: previous?.payload !== payload, queued:!!device }
      })
      if (result.changed) this.changes.emit('changed')
      if(result.status==='stored'&&result.queued)this.drain()
      return { status: result.status, id: result.id }
    })
  }

  /**
   * Acknowledge an existing notification after its owning source settles the underlying work.
   * @param source - Owning source namespace.
   * @param dedupeKey - Original delivery identity within that source.
   * @returns the number of newly read rows; an absent delivery creates neither a row nor a retry receipt.
   */
  markSourceRead(source: string, dedupeKey: string): Promise<number> {
    return this.run(async () => {
      const result = await this.database.getRepository(notificationSchema).update(
        { id: identity(source, dedupeKey), readAt: IsNull() },
        { readAt: new Date().toISOString() },
      )
      const affected = result.affected ?? 0
      if (affected) this.changes.emit('changed')
      return affected
    })
  }

  /**
   * Read the bounded unread-first inbox without changing user state.
   * @returns current rows and the total unread count.
   */
  @Remote
  snapshot(): Promise<N.InboxSnapshot> { return this.page(0) }

  /**
   * Read one historical page.
   * @param offset - Nonnegative row offset in unread-first order.
   * @returns bounded rows with current total and continuation availability.
   */
  @Remote
  page(offset: number): Promise<N.InboxSnapshot> {
    if (!Number.isSafeInteger(offset) || offset < 0) return Promise.reject(new RemoteError('notifications/invalid-request', 'Notification page offset must be a nonnegative integer.', {}))
    return this.run(async () => {
      const repo = this.database.getRepository(notificationSchema)
      const rows: NotificationRow[] = await repo.createQueryBuilder('n').orderBy('CASE WHEN n.read_at IS NULL THEN 0 ELSE 1 END', 'ASC').addOrderBy('n.created_at', 'DESC').addOrderBy('n.id', 'ASC').skip(offset).take(this.config.maxInboxItems).getMany()
      const total = await repo.count()
      return {
        items: rows.map(value), unreadCount: await repo.countBy({ readAt: IsNull() }), offset,
        pageSize: this.config.maxInboxItems, total, hasMore: offset + rows.length < total,
      }
    })
  }

  /**
   * Follow committed inbox state.
   * @param signal - Caller cancellation.
   * @returns initial state and later committed snapshots.
   */
  @Remote({ mode: 'stream' })
  async *watch(signal: AbortSignal): AsyncIterable<N.InboxSnapshot> {
    const combined = AbortSignal.any([signal, this.lifetime.signal]), changes = on(this.changes, 'changed', { signal: combined })
    try { yield await this.snapshot(); for await (const [] of changes) yield await this.snapshot() }
    catch (error) { if (!combined.aborted) throw error }
    finally { await changes.return?.() }
  }

  /**
   * Mark one reviewed notification read.
   * @param id - Notification selected by the user.
   * @param commandId - Exact retry identity.
   * @returns durable mutation receipt.
   */
  @Remote
  markRead(id: N.NotificationId, commandId: N.NotificationCommandId): Promise<N.NotificationReceipt> { return this.mutate({ kind: 'markRead', id }, commandId) }
  /**
   * Mark every currently unread notification read in one transaction.
   * @param commandId - Exact retry identity; replay never reads notifications arriving after the original commit.
   * @returns durable mutation receipt.
   */
  @Remote
  markAllRead(commandId: N.NotificationCommandId): Promise<N.NotificationReceipt> { return this.mutate({ kind: 'markAllRead' }, commandId) }
  /**
   * Read and permanently suppress this source key.
   * @param id - Selected notification.
   * @param commandId - Exact retry identity.
   * @returns durable mutation receipt.
   */
  @Remote
  ignore(id: N.NotificationId, commandId: N.NotificationCommandId): Promise<N.NotificationReceipt> { return this.mutate({ kind: 'ignore', id }, commandId) }
  /**
   * Suppress a source key even before its first delivery.
   * @param source - Source namespace.
   * @param muteKey - Source-owned suppression group.
   * @param commandId - Exact retry identity.
   * @returns durable mutation receipt.
   */
  @Remote
  mute(source: string, muteKey: string, commandId: N.NotificationCommandId): Promise<N.NotificationReceipt> { return this.mutate({ kind: 'mute', source, muteKey }, commandId) }

  private mutate(command: N.NotificationCommand, commandId: N.NotificationCommandId): Promise<N.NotificationReceipt> {
    if (!commandId.trim() || commandId.length > this.config.maxKeyLength || ((command.kind === 'markRead' || command.kind === 'ignore') && (!command.id.trim() || command.id.length > this.config.maxKeyLength)) || (command.kind === 'mute' && (!command.source.trim() || !command.muteKey.trim() || command.source.length > this.config.maxKeyLength || command.muteKey.length > this.config.maxKeyLength))) return Promise.reject(new RemoteError('notifications/invalid-request', 'A valid notification selection and retry identity are required.', {}))
    return this.run(async () => {
      const hash = createHash('sha256').update(JSON.stringify(command)).digest('hex')
      const result = await this.database.transaction(async (manager) => {
        const receipts = manager.getRepository(receiptSchema), previous = await receipts.findOneBy({ id: commandId })
        if (previous) {
          if (previous.hash !== hash) throw new RemoteError('notifications/idempotency-collision', 'This notification operation identity belongs to different input.', {})
          return { receipt: resultSchema.parse(JSON.parse(previous.result)), changed: false }
        }
        const repo = manager.getRepository(notificationSchema), now = new Date().toISOString()
        let rows: NotificationRow[]
        switch (command.kind) {
          case 'markAllRead': rows = []; break
          case 'markRead': case 'ignore': rows = await repo.findBy({ id: command.id }); break
          case 'mute': rows = await repo.findBy({ source: command.source, muteKey: command.muteKey }); break
          default: return assertNever(command)
        }
        for (const row of rows) if (row.readAt === null) await repo.update(row.id, { readAt: now })
        const affected = command.kind === 'markAllRead' ? (await repo.update({ readAt: IsNull() }, { readAt: now })).affected ?? 0 : rows.filter(row => row.readAt === null).length
        if (command.kind === 'ignore' || command.kind === 'mute') {
          const key = command.kind === 'mute' ? command : rows[0]
          if (key) {
            const id = identity(key.source, key.muteKey), mutes = manager.getRepository(muteSchema)
            if (!await mutes.findOneBy({ id })) await mutes.insert({ id, source: key.source, muteKey: key.muteKey, mutedAt: now })
          }
        }
        const result: N.NotificationReceipt = { status: rows.length || command.kind === 'mute' || command.kind === 'markAllRead' ? 'applied' : 'notFound', affected }
        await receipts.insert({ id: commandId, hash, result: JSON.stringify(result) })
        return { receipt: result, changed: true }
      })
      if (result.changed) this.changes.emit('changed')
      return result.receipt
    })
  }
}
export default TrueNorthNotifications
