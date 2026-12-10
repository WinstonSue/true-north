import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { EventEmitter, on } from 'node:events'
import { chmod, mkdir, open, readFile } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { brandString } from '@deepseek-ai/dsh-brand'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { DataSource } from 'typeorm'
import { accountSchema, ACCOUNT_SCHEMA_SQL, type AccountEntity } from './database.ts'
import { parseCreateAccountInput, parseUpdateAccountInput } from './account-input.ts'
import type { AccountDetail, AccountFilter, AccountFilterOptions, AccountId, AccountList, AccountSummary, CreateAccountInput, UpdateAccountInput } from './types.ts'

const ENCRYPTED_HINT_PREFIX = 'enc:v1:'

async function loadOrCreateKey(databasePath: string): Promise<Buffer> {
  const keyPath = join(dirname(databasePath), '.accounts.key')
  const candidate = randomBytes(32)
  try {
    const handle = await open(keyPath, 'wx', 0o600)
    try {
      await handle.writeFile(candidate.toString('hex'), { encoding: 'utf8' })
      return candidate
    } finally {
      await handle.close()
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  const existing = Buffer.from((await readFile(keyPath, 'utf8')).trim(), 'hex')
  if (existing.byteLength !== 32) {
    throw new RemoteError('accounts/configuration', 'Account encryption key file is corrupted', {})
  }
  if (process.platform !== 'win32') await chmod(keyPath, 0o600).catch(() => undefined)
  return existing
}

function encryptHint(key: Buffer, plaintext: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${ENCRYPTED_HINT_PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`
}

function decryptHint(key: Buffer, stored: string): string {
  if (!stored.startsWith(ENCRYPTED_HINT_PREFIX)) return stored
  const parts = stored.slice(ENCRYPTED_HINT_PREFIX.length).split(':')
  if (parts.length !== 3) throw new RemoteError('accounts/storage', 'Stored recovery hint payload is malformed', {})
  const [ivHex, tagHex, dataHex] = parts
  if (!ivHex || !tagHex || !dataHex) {
    throw new RemoteError('accounts/storage', 'Stored recovery hint payload is malformed', {})
  }
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'))
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'))
  return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString('utf8')
}

/** Required product-owned SQLite location. */
export interface Config {
  /** Absolute path to the fresh True North account metadata SQLite file. */
  databasePath: string
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Local account-directory operations; not exposed to Agent tools. */
    trueNorthAccounts: TrueNorthAccounts
  }
}

function summary(row: AccountEntity): AccountSummary {
  return {
    id: row.id,
    platform: row.platform,
    account: row.account,
    ...(row.loginUrl === null ? {} : { loginUrl: row.loginUrl }),
    tags: [...row.tags],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

/** Persist local account metadata and serve the corresponding user-facing Remote API. */
export class TrueNorthAccounts extends TypertRemoteService {
  static Config = z.object({ databasePath: z.string().required() })
  private readonly database: DataSource
  private readonly changes = new EventEmitter()
  private readonly lifetime = new AbortController()
  private operations: Promise<unknown> = Promise.resolve()
  private hintKey: Buffer | null = null

  /**
   * @param ctx - Owning Cordis context.
   * @param config - Explicit product database location.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'trueNorthAccounts')
    if (!isAbsolute(config.databasePath)) throw new RemoteError('accounts/configuration', 'Account database path must be absolute', {})
    this.changes.setMaxListeners(0)
    this.database = new DataSource({ type: 'sqlite', database: config.databasePath, entities: [accountSchema], synchronize: false })
    ctx.effect(() => async () => {
      this.lifetime.abort()
      await this.operations.catch(() => undefined)
      if (this.database.isInitialized) await this.database.destroy()
    })
  }

  private run<T>(task: () => Promise<T>): Promise<T> {
    if (this.lifetime.signal.aborted) {
      return Promise.reject(new RemoteError('accounts/stopped', 'Account service is stopping', {}))
    }
    const next = this.operations.catch(() => undefined).then(() => {
      if (this.lifetime.signal.aborted) throw new RemoteError('accounts/stopped', 'Account service is stopping', {})
      return task()
    })
    this.operations = next
    return next
  }

  /** Initialize the owned database before the Loader reports the plugin ready. */
  async [Service.init](): Promise<void> {
    await mkdir(dirname(this.config.databasePath), { recursive: true, mode: 0o700 })
    await open(this.config.databasePath, 'wx', 0o600).then(h => h.close()).catch(() => undefined)
    if (process.platform !== 'win32') await chmod(this.config.databasePath, 0o600).catch(() => undefined)
    this.hintKey = await loadOrCreateKey(this.config.databasePath)
    await this.database.initialize()
    await this.database.query('PRAGMA journal_mode = WAL')
    await this.database.query('PRAGMA foreign_keys = ON')
    await this.database.query('PRAGMA busy_timeout = 5000')
    await this.database.query('PRAGMA synchronous = NORMAL')
    const versions: { user_version: number }[] = await this.database.query('PRAGMA user_version')
    const version = versions[0]?.user_version
    if (version === 1) return
    if (version !== 0) throw new RemoteError('accounts/schema-version', 'Account database uses an unsupported schema version', {})
    await this.database.transaction(async (manager) => {
      for (const sql of ACCOUNT_SCHEMA_SQL) await manager.query(sql)
      await manager.query('PRAGMA user_version = 1')
    })
  }

  /**
   * List metadata without loading or searching recovery hints.
   * @param filter - Platform, account text, tag and pagination.
   * @returns paginated summary records.
   */
  @Remote
  async list(filter: AccountFilter): Promise<AccountList> {
    return this.run(async () => {
      const query = this.database.getRepository(accountSchema).createQueryBuilder('entry')
      if (filter.platform?.trim()) query.andWhere('entry.platform = :platform', { platform: filter.platform.trim() })
      const rows = await query.orderBy('entry.updatedAt', 'DESC').addOrderBy('entry.id', 'DESC').getMany()
      const keyword = filter.keyword?.trim().toLowerCase()
      const tag = filter.tag?.trim()
      const matched = rows.filter(row => (!keyword || row.platform.toLowerCase().includes(keyword)
        || row.account.toLowerCase().includes(keyword)) && (!tag || row.tags.includes(tag)))
      const requestedSize = Number(filter.pageSize ?? 20)
      const pageSize = Number.isFinite(requestedSize) && requestedSize >= 1 ? Math.min(100, Math.floor(requestedSize)) : 20
      const requestedPage = Number(filter.page ?? 1)
      const page = Number.isFinite(requestedPage) ? Math.max(1, Math.floor(requestedPage)) : 1
      const start = (page - 1) * pageSize
      return { list: matched.slice(start, start + pageSize).map(summary), total: matched.length, page, pageSize }
    })
  }

  /**
   * Follow metadata changes without putting recovery hints into the stream.
   * @param filter - Summary query retained for the stream lifetime.
   * @param signal - Cancels the observer when its resource is released.
   * @returns the current list followed by committed changes.
   */
  @Remote({ mode: 'stream' })
  async *watch(filter: AccountFilter, signal: AbortSignal): AsyncIterable<AccountList> {
    const combined = AbortSignal.any([signal, this.lifetime.signal])
    const changes = on(this.changes, 'changed', { signal: combined })
    try {
      yield await this.list(filter)
      for await (const [] of changes) yield await this.list(filter)
    } catch (error) {
      if (!combined.aborted) throw error
    } finally {
      await changes.return?.()
    }
  }

  /**
   * Read existing platform names and tags without loading recovery hints.
   * @returns distinct filter values.
   */
  @Remote
  async options(): Promise<AccountFilterOptions> {
    return this.run(async () => {
      const rows = await this.database.getRepository(accountSchema).find()
      return {
        platforms: [...new Set(rows.map(row => row.platform))].sort((a, b) => a.localeCompare(b, 'zh-CN')),
        tags: [...new Set(rows.flatMap(row => row.tags))].sort((a, b) => a.localeCompare(b, 'zh-CN')),
      }
    })
  }

  /**
   * Read one entry including its recovery hint after an explicit user action.
   * @param id - Local entry identity.
   * @returns selected entry and its optional hint.
   */
  @Remote
  async detail(id: AccountId): Promise<AccountDetail> {
    return this.run(async () => {
      const row = await this.database.getRepository(accountSchema).createQueryBuilder('entry')
        .addSelect('entry.passwordHint').where('entry.id = :id', { id }).getOne()
      if (!row) throw new RemoteError('accounts/missing', 'accounts.error.missing', {})
      const hint = row.passwordHint && this.hintKey ? decryptHint(this.hintKey, row.passwordHint) : row.passwordHint
      return { ...summary(row), ...(hint ? { passwordHint: hint } : {}) }
    })
  }

  /**
   * Create an entry; credential fields outside the account-directory schema are rejected.
   * @param input - Validated user form fields.
   * @returns created metadata, without echoing a recovery hint.
   */
  @Remote
  async create(input: CreateAccountInput): Promise<AccountSummary> {
    const parsed = parseCreateAccountInput(input)
    if (!parsed.ok) throw new RemoteError('accounts/invalid-input', parsed.reason, {})
    const value = parsed.value
    return this.run(async () => {
      const repository = this.database.getRepository(accountSchema)
      const encodedHint = value.passwordHint && this.hintKey ? encryptHint(this.hintKey, value.passwordHint) : (value.passwordHint ?? null)
      const row = await repository.save(repository.create({
        id: brandString<AccountId>(randomUUID()), platform: value.platform ?? '', account: value.account ?? '',
        loginUrl: value.loginUrl ?? null, tags: value.tags ?? [], passwordHint: encodedHint,
      }))
      this.changes.emit('changed')
      return summary(row)
    })
  }

  /**
   * Update metadata while preserving an omitted hint; an empty hint clears it.
   * @param id - Local entry identity.
   * @param input - Changed form fields.
   * @returns updated metadata without echoing the hint.
   */
  @Remote
  async update(id: AccountId, input: UpdateAccountInput): Promise<AccountSummary> {
    const parsed = parseUpdateAccountInput(input)
    if (!parsed.ok) throw new RemoteError('accounts/invalid-input', parsed.reason, {})
    const value = parsed.value
    return this.run(async () => {
      const repository = this.database.getRepository(accountSchema)
      const row = await repository.findOneBy({ id })
      if (!row) throw new RemoteError('accounts/missing', 'accounts.error.missing', {})
      if (value.platform !== undefined) row.platform = value.platform
      if (value.account !== undefined) row.account = value.account
      if (value.loginUrlProvided) row.loginUrl = value.loginUrl ?? null
      if (value.tagsProvided) row.tags = value.tags ?? []
      if (value.passwordHintProvided) {
        row.passwordHint = value.passwordHint && this.hintKey ? encryptHint(this.hintKey, value.passwordHint) : null
      }
      const saved = await repository.save(row)
      this.changes.emit('changed')
      return summary(saved)
    })
  }

  /**
   * Soft-delete one local entry and wipe its stored recovery hint.
   * @param id - Local entry identity.
   * @returns whether an active entry was removed.
   */
  @Remote
  async delete(id: AccountId): Promise<boolean> {
    return this.run(async () => {
      const removed = await this.database.transaction(async (manager) => {
        const repository = manager.getRepository(accountSchema)
        const existing = await repository.findOneBy({ id })
        if (!existing) return false
        await repository.update({ id }, { passwordHint: null })
        const result = await repository.softDelete(id)
        return result.affected === 1
      })
      if (removed) this.changes.emit('changed')
      return removed
    })
  }
}

export default TrueNorthAccounts
