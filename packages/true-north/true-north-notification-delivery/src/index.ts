/** Independent SQLite delivery receipts preserve notification outcomes and retries across Host restarts. */
import { createHash } from 'node:crypto'
import { EventEmitter, on } from 'node:events'
import { chmod, mkdir, open } from 'node:fs/promises'
import { dirname, isAbsolute } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { z as json } from 'zod'
import { DataSource } from 'typeorm'
import { brandString } from '@deepseek-ai/dsh-brand'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-credentials'
import { Remote, RemoteError, remoteErrorOf, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { httpDeliveryProvider, MAX_RETRY_AFTER_MS, validateNotificationEndpoint, webhookCredentialRef } from './providers.ts'
import type * as D from './types.ts'

/** Storage and deployment-varying delivery budgets. */
export interface Config {
  /** Absolute path to a fresh independent SQLite database. */ databasePath: string
  /** Maximum current history rows returned to a UI. */ maxHistoryItems: number
  /** Maximum UTF-8 bytes of one complete delivery request. */ maxInputBytes: number
  /** Maximum retained provider response bytes. */ maxResponseBytes: number
  /** Background scan interval. */ pollIntervalMs: number
  /** Delay after a provider confirms a retryable rejection. */ retryDelayMs: number
  /** Maximum send attempts before a confirmed rejection becomes failed. */ maxAttempts: number
  /** Deadline for one provider request. */ requestTimeoutMs: number
  /** Permit a user-configured local HTTP integration endpoint. */ allowLoopbackHttp: boolean
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Durable outbound notifications and explicit unknown-outcome recovery. */
    trueNorthNotificationDelivery: TrueNorthNotificationDelivery
    /** Cordis-owned per-file serializer for domains sharing one SQLite database. */
    trueNorthSqliteLock: { serialize<T>(databasePath: string, work: () => Promise<T>): Promise<T> }
  }
}
const nonempty = json.string().min(1)
const channelSchema = json
  .object({
    id: nonempty,
    provider: json.enum(['desktop', 'feishu', 'dingtalk', 'wecom', 'slack', 'discord']),
    endpoint: json.string(),
    credentialRef: json.string(),
    destination: json.string(),
    enabled: json.boolean(),
  })
  .strict()
const inputSchema = json
  .object({
    requestId: nonempty.transform(brandString<D.DeliveryRequestId>),
    channelId: nonempty,
    subjectKey: nonempty,
    title: nonempty,
    body: json.string(),
    url: nonempty.optional(),
    problemId: nonempty.optional(),
    problemVersion: json.number().int().nonnegative().optional(),
    target: json.string().nullable().optional(),
    replyUrl: nonempty.optional(),
  })
  .strict()
const recordSchema = json
  .object({
    id: nonempty.transform(brandString<D.DeliveryId>),
    input: inputSchema,
    status: json.enum(['pending', 'sending', 'sent', 'retry', 'failed', 'unknown', 'blocked']),
    attempt: json.number().int().nonnegative(),
    nextAttemptAt: json.iso.datetime().nullable(),
    messageId: json.string().nullable(),
    reason: json.string().nullable(),
    createdAt: json.iso.datetime(),
    updatedAt: json.iso.datetime(),
  })
  .strict()
interface JobRow {
  id: string
  channel_id: string
  subject_key: string
  status: string
  due_at: string | null
  payload: string
  channel: string
}
interface ChannelRow {
  payload: string
}
const identity = (requestId: string): D.DeliveryId =>
  brandString<D.DeliveryId>(createHash('sha256').update(requestId).digest('hex'))

/** Native providers use lifecycle registrations; HTTP delivery runs in the Host. */
export class TrueNorthNotificationDelivery extends TypertRemoteService {
  static inject = ['credentials']
  static Config: z<Config> = z.object({
    databasePath: z.string().required(),
    maxHistoryItems: z.number().min(1).step(1).default(100),
    maxInputBytes: z.number().min(1).step(1).default(65536),
    maxResponseBytes: z.number().min(1).step(1).default(65536),
    pollIntervalMs: z.number().min(1).step(1).default(5000),
    retryDelayMs: z.number().min(1).step(1).default(30000),
    maxAttempts: z.number().min(1).step(1).default(5),
    requestTimeoutMs: z.number().min(1).step(1).default(30000),
    allowLoopbackHttp: z.boolean().default(false),
  })
  private readonly database: DataSource
  private readonly lifetime = new AbortController()
  private readonly changes = new EventEmitter()
  private readonly providers = new Map<string, { provider: D.DeliveryProvider; lifetime: AbortController }>()
  private readonly http: D.DeliveryProvider
  private operations = Promise.resolve()
  private pumping: Promise<void> | undefined

  /** @param ctx - Owner of provider registrations, timers and SQLite. @param config - Storage and deployment limits. */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'trueNorthNotificationDelivery')
    this.changes.setMaxListeners(0)
    if (!isAbsolute(config.databasePath))
      throw new RemoteError(
        'notification-delivery/configuration',
        'Notification delivery requires an absolute independent database path.',
        {},
      )
    this.database = new DataSource({ type: 'sqlite', database: config.databasePath, entities: [], synchronize: false })
    this.http = httpDeliveryProvider({
      credentials: ctx.credentials,
      maxResponseBytes: config.maxResponseBytes,
      allowLoopbackHttp: config.allowLoopbackHttp,
    })
    ctx.effect(
      () => async () => {
        this.lifetime.abort()
        await this.pumping
        await this.operations
        if (this.database.isInitialized) await this.database.destroy()
      },
      'notification delivery: settle requests and close SQLite',
    )
  }

  private withDbLock<R>(work: () => Promise<R>): Promise<R> {
    const lock = this.ctx.get('trueNorthSqliteLock')
    return lock ? lock.serialize(this.config.databasePath, work) : work()
  }

  /** Open fresh storage and retain in-flight sends as unknown after a restart. */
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
      const allTables: { name: string }[] = await this.database.query(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
      )
      if (allTables.some(row => row.name === 'true_north_domain_meta')) {
        const metaRows: { domain: string; version: number }[] = await this.database.query(
          'SELECT domain, version FROM true_north_domain_meta',
        )
        shared = metaRows.some(row => row.domain !== 'notification-delivery')
        if (shared) version = metaRows.find(row => row.domain === 'notification-delivery')?.version ?? 0
      }
      if (version === 0) {
        if (!shared && allTables.some(row => row.name !== 'true_north_domain_meta'))
          throw new RemoteError(
            'notification-delivery/configuration',
            'Notification delivery requires a fresh independent SQLite database.',
            {},
          )
        await this.database.transaction(async (manager) => {
          await manager.query(
            'CREATE TABLE IF NOT EXISTS true_north_domain_meta (domain TEXT PRIMARY KEY NOT NULL, version INTEGER NOT NULL)',
          )
          await manager.query('CREATE TABLE delivery_channel (id text PRIMARY KEY NOT NULL, payload text NOT NULL)')
          await manager.query(
            'CREATE TABLE delivery_job (id text PRIMARY KEY NOT NULL, channel_id text NOT NULL, subject_key text NOT NULL, '
              + 'status text NOT NULL, due_at text NULL, payload text NOT NULL, channel text NOT NULL)',
          )
          await manager.query('CREATE INDEX delivery_due ON delivery_job (status, due_at)')
          await manager.query(
            'CREATE INDEX delivery_channel_subject_status ON delivery_job (channel_id, subject_key, status)',
          )
          await manager.query(
            "INSERT OR REPLACE INTO true_north_domain_meta (domain, version) VALUES ('notification-delivery', 1)",
          )
          if (!shared) await manager.query('PRAGMA user_version = 1')
        })
      } else if (version !== 1)
        throw new RemoteError(
          'notification-delivery/configuration',
          'Notification delivery database generation is unsupported.',
          {},
        )
      await this.database.query(
        'CREATE INDEX IF NOT EXISTS delivery_channel_subject_status ON delivery_job (channel_id, subject_key, status)',
      )
      const interrupted: JobRow[] = await this.database.query("SELECT * FROM delivery_job WHERE status = 'sending'")
      for (const row of interrupted)
        await this.save({
          ...recordSchema.parse(JSON.parse(row.payload)),
          status: 'unknown',
          reason: 'host-restarted-before-receipt',
          nextAttemptAt: null,
          updatedAt: new Date().toISOString(),
        })
    })
    this.ctx.effect(() => {
      const timer = setInterval(() => {
        void this.processPending().catch((error: unknown) => {
          this.ctx.logger.warn('Notification delivery scan failed.', error)
        })
      }, this.config.pollIntervalMs)
      return () => {
        clearInterval(timer)
      }
    }, 'notification delivery: background scan')
  }

  /**
   * Register a native destination implementation such as Electron desktop notifications.
   * @param id - Provider identifier, normally `desktop`, or a channel id override.
   * @param provider - Implementation that settles after signal abortion.
   * @returns disposer withdrawing the provider; pending requests settle before its resources are released.
   */
  registerProvider(id: string, provider: D.DeliveryProvider): () => Promise<void> {
    return this.ctx.effect(() => {
      if (this.providers.has(id))
        throw new RemoteError(
          'notification-delivery/invalid-request',
          'A notification provider is already registered for this identifier.',
          {},
        )
      const lifetime = new AbortController()
      this.providers.set(id, { provider, lifetime })
      return async () => {
        this.providers.delete(id)
        lifetime.abort()
        await this.pumping
      }
    }, 'notification delivery: native provider')
  }

  /**
   * Persist a user-configured destination; webhook URLs are captured into the credential store.
   * @param input - Human-authorized destination and credential reference; Feishu destinations are chat ids.
   * @returns non-secret channel metadata. Existing accepted jobs keep their original destination.
   */
  @Remote
  configureChannel(input: D.DeliveryChannel): Promise<D.DeliveryChannel> {
    return this.run(async () => {
      const data = channelSchema.parse(input)
      if (data.provider !== 'desktop' && data.provider !== 'feishu') {
        const original =
          data.endpoint ||
          (data.credentialRef
            ? (await this.ctx.credentials.resolve(credentialRef(data.credentialRef)))?.value
            : undefined)
        if (!original)
          throw new RemoteError(
            'notification-delivery/invalid-request',
            'Store the referenced Webhook URL before configuring this notification channel.',
            {},
          )
        try {
          validateNotificationEndpoint(original, this.config.allowLoopbackHttp)
        } catch (error) {
          throw new RemoteError(
            'notification-delivery/invalid-request',
            'Notification webhooks require HTTPS without URL user information or private hosts, or explicitly enabled loopback HTTP.',
            {},
            { cause: error },
          )
        }
        data.credentialRef = webhookCredentialRef(data.id, original)
        await this.ctx.credentials.set(credentialRef(data.credentialRef), original)
        data.endpoint = ''
      }
      if (data.provider !== 'desktop' && !data.credentialRef)
        throw new RemoteError(
          'notification-delivery/invalid-request',
          'The notification destination requires a credential reference.',
          {},
        )
      if (data.credentialRef) credentialRef(data.credentialRef)
      if (data.provider === 'feishu') {
        if (!data.destination)
          throw new RemoteError('notification-delivery/invalid-request', 'Feishu requires a destination chat id.', {})
        const selectedOrigin = data.endpoint || 'https://open.feishu.cn'
        let origin: URL
        try {
          origin = validateNotificationEndpoint(selectedOrigin, this.config.allowLoopbackHttp)
        } catch (error) {
          throw new RemoteError(
            'notification-delivery/invalid-request',
            'Feishu requires an HTTPS API origin without user information, private hosts, paths or query parameters.',
            {},
            { cause: error },
          )
        }
        if (origin.origin !== selectedOrigin)
          throw new RemoteError(
            'notification-delivery/invalid-request',
            'Feishu requires an HTTPS API origin without user information, paths or query parameters.',
            {},
          )
        data.endpoint = origin.origin
      }
      await this.database.query(
        'INSERT INTO delivery_channel (id,payload) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload',
        [data.id, JSON.stringify(data)],
      )
      this.changes.emit('changed')
      return data
    })
  }

  /**
   * Commit notification acceptance before contacting its provider.
   * @param input - Immutable source request and stable subject used for message updates.
   * @returns durable acceptance, before sending.
   */
  enqueue(input: D.DeliveryInput): Promise<D.DeliveryRecord> {
    return this.run(async () => {
      const data = inputSchema.parse(input),
        payload = JSON.stringify(data),
        id = identity(data.requestId)
      if (Buffer.byteLength(payload) > this.config.maxInputBytes)
        throw new RemoteError(
          'notification-delivery/invalid-request',
          'Notification request exceeds the configured complete-input byte limit.',
          {},
        )
      const previous = await this.find(id)
      if (previous) {
        if (JSON.stringify(previous.input) !== payload)
          throw new RemoteError(
            'notification-delivery/idempotency-collision',
            'This notification request identity belongs to different input.',
            {},
          )
        return previous
      }
      const channel = await this.channel(data.channelId)
      if (!channel)
        throw new RemoteError('notification-delivery/not-found', 'The notification channel is not configured.', {})
      const now = new Date().toISOString(),
        record: D.DeliveryRecord = {
          id,
          input: data,
          status: 'pending',
          attempt: 0,
          nextAttemptAt: now,
          messageId: null,
          reason: null,
          createdAt: now,
          updatedAt: now,
        }
      await this.database.query(
        'INSERT INTO delivery_job (id,channel_id,subject_key,status,due_at,payload,channel) VALUES (?,?,?,?,?,?,?)',
        [id, data.channelId, data.subjectKey, record.status, now, JSON.stringify(record), JSON.stringify(channel)],
      )
      this.changes.emit('changed')
      return record
    })
  }

  /**
   * Read one committed notification receipt.
   * @param id - Durable delivery identity.
   * @returns persisted receipt or null.
   */
  @Remote
  get(id: D.DeliveryId): Promise<D.DeliveryRecord | null> {
    return this.run(() => this.find(id))
  }
  /**
   * Read current history and configured destinations without secrets.
   * @returns bounded newest delivery history and non-secret channels.
   */
  @Remote
  snapshot(): Promise<D.DeliverySnapshot> {
    return this.run(async () => {
      const jobs: JobRow[] = await this.database.query('SELECT * FROM delivery_job ORDER BY rowid DESC LIMIT ?', [
        this.config.maxHistoryItems,
      ])
      const channels: ChannelRow[] = await this.database.query('SELECT payload FROM delivery_channel ORDER BY id')
      return {
        items: jobs.map(row => recordSchema.parse(JSON.parse(row.payload))),
        channels: channels.map(row => channelSchema.parse(JSON.parse(row.payload))),
      }
    })
  }
  /**
   * Read recent delivery receipts.
   * @returns bounded newest delivery records.
   */
  @Remote
  async list(): Promise<D.DeliveryRecord[]> {
    return (await this.snapshot()).items
  }
  /**
   * Read one business operation's notification history, including its named notices.
   * @param operationId - Exact business operation key used as the subject or notice-key prefix.
   * @param before - Continuation returned by the previous page, or null for the newest page.
   * @param filter - All receipts or only unresolved unknown outcomes; changing filters starts with a null continuation.
   * @returns a bounded page, continuation, and the complete operation's unknown count.
   */
  @Remote
  forOperation(operationId: string, before: string | null, filter: 'all' | 'unknown'): Promise<D.DeliveryPage> {
    return this.run(async () => {
      if (
        !operationId ||
        Buffer.byteLength(operationId) > this.config.maxInputBytes ||
        (before !== null && (!/^[1-9]\d*$/u.test(before) || !Number.isSafeInteger(Number(before))))
      )
        throw new RemoteError(
          'notification-delivery/invalid-request',
          'Choose an operation and its returned notification continuation.',
          {},
        )
      const selection = json.enum(['all', 'unknown']).parse(filter)
      const condition = `${selection === 'unknown' ? " AND status = 'unknown'" : ''}${
        before === null ? '' : ' AND rowid < ?'
      }`
      const keys = [operationId, operationId, `${operationId}:`]
      const totals: { count: number }[] = await this.database.query(
        "SELECT count(*) AS count FROM delivery_job WHERE (subject_key = ? OR substr(subject_key,1,length(?) + 1) = ?) AND status = 'unknown'",
        keys,
      )
      const rows: { cursor: number; payload: string }[] = await this.database.query(
        `SELECT rowid AS cursor,payload FROM delivery_job WHERE (subject_key = ? OR substr(subject_key,1,length(?) + 1) = ?)${condition} ORDER BY rowid DESC LIMIT ?`,
        [...keys, ...(before === null ? [] : [Number(before)]), this.config.maxHistoryItems + 1],
      )
      const page = rows.slice(0, this.config.maxHistoryItems)
      const last = page.at(-1)
      return {
        items: page.map(row => recordSchema.parse(JSON.parse(row.payload))),
        nextCursor: rows.length > page.length && last ? String(last.cursor) : null,
        unknownCount: totals[0]?.count ?? 0,
      }
    })
  }
  /**
   * Observe only committed notification state.
   * @param signal - UI subscription lifetime.
   * @returns initial and committed delivery state.
   */
  @Remote({ mode: 'stream' })
  async *watch(signal: AbortSignal): AsyncIterable<D.DeliverySnapshot> {
    const combined = AbortSignal.any([signal, this.lifetime.signal]),
      changes = on(this.changes, 'changed', { signal: combined })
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
   * Admit a manual retry after a confirmed rejection or unavailable destination.
   * @param id - Confirmed rejection or disabled destination.
   * @returns durable manual retry; unknown and active sends are refused.
   */
  @Remote
  retry(id: D.DeliveryId): Promise<D.DeliveryRecord> {
    return this.run(async () => {
      const record = await this.required(id)
      if (record.status === 'unknown' || record.status === 'sending')
        throw new RemoteError(
          'notification-delivery/reconciliation-required',
          'Confirm the notification outcome before retrying.',
          {},
        )
      if (record.status === 'sent') return record
      return this.save({
        ...record,
        status: 'pending',
        reason: null,
        nextAttemptAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
    })
  }
  /**
   * Record explicit evidence for an unknown transport outcome without sending another message.
   * @param request - Exact reviewed attempt, confirmed presence or absence, and supporting evidence.
   * @returns reconciled durable receipt; absence permits an explicit later retry.
   */
  @Remote
  reconcileUnknown(request: D.DeliveryReconciliation): Promise<D.DeliveryRecord> {
    return this.run(async () => {
      const input = json
        .object({
          id: nonempty.transform(brandString<D.DeliveryId>),
          expectedAttempt: json.number().int().nonnegative(),
          expectedUpdatedAt: json.iso.datetime(),
          outcome: json.enum(['sent', 'not-sent']),
          evidence: nonempty,
          messageId: json.string().nullable(),
        })
        .strict()
        .parse(request)
      const record = await this.required(input.id)
      if (
        record.status !== 'unknown' ||
        record.attempt !== input.expectedAttempt ||
        record.updatedAt !== input.expectedUpdatedAt
      )
        throw new RemoteError(
          'notification-delivery/conflict',
          'This notification attempt changed. Refresh its receipt before recording recovery evidence.',
          {},
        )
      if (!input.evidence.trim() || Buffer.byteLength(input.evidence) > this.config.maxInputBytes)
        throw new RemoteError(
          'notification-delivery/invalid-request',
          'Reconciliation requires bounded supporting evidence.',
          {},
        )
      return this.save({
        ...record,
        status: input.outcome === 'sent' ? 'sent' : 'failed',
        reason: input.evidence,
        messageId: input.messageId,
        nextAttemptAt: null,
        updatedAt: new Date().toISOString(),
      })
    })
  }

  /**
   * Process due notification work with one runner per service.
   * @returns after currently due sends settle; concurrent scans share one runner.
   */
  processPending(): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.resolve()
    this.pumping ??= this.pump().finally(() => {
      this.pumping = undefined
    })
    return this.pumping
  }
  private async pump(): Promise<void> {
    while (!this.lifetime.signal.aborted) {
      const candidate = await this.run(async () => {
        const rows: JobRow[] = await this.database.query(
          "SELECT * FROM delivery_job j WHERE status IN ('pending','retry') AND due_at <= ? AND NOT EXISTS (SELECT 1 FROM delivery_job earlier WHERE earlier.rowid < j.rowid AND earlier.channel_id = j.channel_id AND earlier.subject_key = j.subject_key AND earlier.status IN ('pending','retry','sending')) ORDER BY rowid LIMIT 1",
          [new Date().toISOString()],
        )
        const row = rows[0]
        if (!row) return null
        const record = recordSchema.parse(JSON.parse(row.payload)),
          target = channelSchema.parse(JSON.parse(row.channel)),
          current = await this.channel(target.id)
        const registered = this.providers.get(target.id) ?? this.providers.get(target.provider)
        const provider = registered?.provider ?? (target.provider === 'desktop' ? undefined : this.http)
        if (!current?.enabled || !provider) {
          await this.save({
            ...record,
            status: 'blocked',
            reason: !current?.enabled ? 'channel-disabled' : 'provider-unavailable',
            nextAttemptAt: null,
          })
          return { blocked: true } as const
        }
        const unknown: JobRow[] = await this.database.query(
          "SELECT * FROM delivery_job WHERE channel_id = ? AND subject_key = ? AND status = 'unknown' LIMIT 1",
          [target.id, record.input.subjectKey],
        )
        if (unknown.length) {
          await this.save({
            ...record,
            status: 'blocked',
            reason: 'earlier-message-outcome-unknown',
            nextAttemptAt: null,
          })
          return { blocked: true } as const
        }
        const previous: JobRow[] = await this.database.query(
          "SELECT * FROM delivery_job WHERE channel_id = ? AND subject_key = ? AND status = 'sent' AND channel = ? ORDER BY rowid DESC LIMIT 1",
          [target.id, record.input.subjectKey, row.channel],
        )
        const messageId = previous[0] ? recordSchema.parse(JSON.parse(previous[0].payload)).messageId : null
        const sending = await this.save({
          ...record,
          status: 'sending',
          attempt: record.attempt + 1,
          nextAttemptAt: null,
          updatedAt: new Date().toISOString(),
        })
        return {
          blocked: false,
          record: sending,
          channel: target,
          provider,
          messageId,
          providerSignal: registered?.lifetime.signal,
        } as const
      })
      if (!candidate) return
      if (candidate.blocked) continue
      const signal = AbortSignal.any([
        this.lifetime.signal,
        AbortSignal.timeout(this.config.requestTimeoutMs),
        ...(candidate.providerSignal ? [candidate.providerSignal] : []),
      ])
      let outcome: D.DeliveryOutcome
      try {
        outcome =
          candidate.messageId && candidate.provider.update
            ? await candidate.provider.update(candidate.messageId, candidate.record.input, candidate.channel, signal)
            : await candidate.provider.send(candidate.record.input, candidate.channel, signal)
      } catch (_error) {
        outcome = { status: 'unknown', reason: 'provider-outcome-unconfirmed' }
      }
      // Admission ended at shutdown, but the in-flight receipt must commit before SQLite closes.
      await this.enqueueWork(async () => {
        const record = candidate.record,
          now = new Date().toISOString()
        if (outcome.status === 'sent')
          await this.save({
            ...record,
            status: 'sent',
            messageId: outcome.messageId ?? candidate.messageId,
            reason: null,
            updatedAt: now,
          })
        else if (outcome.status === 'retry' && record.attempt < this.config.maxAttempts) {
          const requestedDelay = outcome.retryAfterMs ?? this.config.retryDelayMs
          const boundedDelay = Number.isFinite(requestedDelay) && requestedDelay >= 0
            ? Math.min(requestedDelay, MAX_RETRY_AFTER_MS)
            : this.config.retryDelayMs
          await this.save({
            ...record,
            status: 'retry',
            reason: outcome.reason,
            nextAttemptAt: new Date(Date.now() + boundedDelay).toISOString(),
            updatedAt: now,
          })
        }
        else
          await this.save({
            ...record,
            status: outcome.status === 'retry' ? 'failed' : outcome.status,
            reason: outcome.reason,
            updatedAt: now,
          })
      })
    }
  }
  private async channel(id: string): Promise<D.DeliveryChannel | null> {
    const rows: ChannelRow[] = await this.database.query('SELECT payload FROM delivery_channel WHERE id = ?', [id])
    return rows[0] ? channelSchema.parse(JSON.parse(rows[0].payload)) : null
  }
  private async find(id: D.DeliveryId): Promise<D.DeliveryRecord | null> {
    const rows: JobRow[] = await this.database.query('SELECT * FROM delivery_job WHERE id = ?', [id])
    return rows[0] ? recordSchema.parse(JSON.parse(rows[0].payload)) : null
  }
  private async required(id: D.DeliveryId): Promise<D.DeliveryRecord> {
    const record = await this.find(id)
    if (!record) throw new RemoteError('notification-delivery/not-found', 'Notification delivery was not found.', {})
    return record
  }
  private async save(record: D.DeliveryRecord): Promise<D.DeliveryRecord> {
    await this.database.query('UPDATE delivery_job SET status = ?, due_at = ?, payload = ? WHERE id = ?', [
      record.status,
      record.nextAttemptAt,
      JSON.stringify(record),
      record.id,
    ])
    this.changes.emit('changed')
    return record
  }
  private run<R>(work: () => Promise<R>): Promise<R> {
    if (this.lifetime.signal.aborted)
      return Promise.reject(new RemoteError('notification-delivery/closed', 'Notification delivery is stopping.', {}))
    return this.enqueueWork(work)
  }
  private enqueueWork<R>(work: () => Promise<R>): Promise<R> {
    const result = this.operations.then(() => this.withDbLock(work)).catch((error: unknown) => {
      if (remoteErrorOf(error)) throw error
      if (error instanceof json.ZodError || error instanceof TypeError)
        throw new RemoteError(
          'notification-delivery/invalid-request',
          'Notification request fields are invalid.',
          {},
          { cause: error },
        )
      throw new RemoteError(
        'notification-delivery/storage',
        'Notification storage could not confirm this operation. Keep its original request identity.',
        {},
        { cause: error },
      )
    })
    this.operations = result.then(
      () => {},
      () => {},
    )
    return result
  }
}
export default TrueNorthNotificationDelivery
