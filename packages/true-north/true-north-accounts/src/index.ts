import { randomUUID } from 'node:crypto'
import { EventEmitter, on } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { dirname, isAbsolute } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { brandString } from '@deepseek-ai/dsh-brand'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { DataSource } from 'typeorm'
import { accountSchema, ACCOUNT_SCHEMA_SQL, type AccountEntity } from './database.ts'
import { parseCreateAccountInput, parseUpdateAccountInput } from './account-input.ts'
import type { AccountDetail, AccountFilter, AccountFilterOptions, AccountId, AccountList, AccountSummary, CreateAccountInput, UpdateAccountInput } from './types.ts'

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

  /**
   * @param ctx - Owning Cordis context.
   * @param config - Explicit product database location.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'trueNorthAccounts')
    if (!isAbsolute(config.databasePath)) throw new RemoteError('accounts/configuration', 'Account database path must be absolute', {})
    this.database = new DataSource({ type: 'sqlite', database: config.databasePath, entities: [accountSchema], synchronize: false })
    ctx.effect(() => async () => {
      if (this.database.isInitialized) await this.database.destroy()
    })
  }

  /** Initialize the owned database before the Loader reports the plugin ready. */
  async [Service.init](): Promise<void> {
    await mkdir(dirname(this.config.databasePath), { recursive: true, mode: 0o700 })
    await this.database.initialize()
    const versions: { user_version: number }[] = await this.database.query('PRAGMA user_version')
    const version = versions[0]?.user_version
    if (version === 1) return
    if (version !== 0) throw new RemoteError('accounts/schema-version', 'Account database uses an unsupported schema version', {})
    await this.database.transaction(async manager => {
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
  }

  /**
   * Follow metadata changes without putting recovery hints into the stream.
   * @param filter - Summary query retained for the stream lifetime.
   * @param signal - Cancels the observer when its resource is released.
   * @returns the current list followed by committed changes.
   */
  @Remote({ mode: 'stream' })
  async *watch(filter: AccountFilter, signal: AbortSignal): AsyncIterable<AccountList> {
    const changes = on(this.changes, 'changed', { signal })
    try {
      yield await this.list(filter)
      for await (const [] of changes) yield await this.list(filter)
    } catch (error) {
      if (!signal.aborted) throw error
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
    const rows = await this.database.getRepository(accountSchema).find()
    return {
      platforms: [...new Set(rows.map(row => row.platform))].sort((a, b) => a.localeCompare(b, 'zh-CN')),
      tags: [...new Set(rows.flatMap(row => row.tags))].sort((a, b) => a.localeCompare(b, 'zh-CN')),
    }
  }

  /**
   * Read one entry including its recovery hint after an explicit user action.
   * @param id - Local entry identity.
   * @returns selected entry and its optional hint.
   */
  @Remote
  async detail(id: AccountId): Promise<AccountDetail> {
    const row = await this.database.getRepository(accountSchema).createQueryBuilder('entry')
      .addSelect('entry.passwordHint').where('entry.id = :id', { id }).getOne()
    if (!row) throw new RemoteError('accounts/missing', 'accounts.error.missing', {})
    return { ...summary(row), ...(row.passwordHint ? { passwordHint: row.passwordHint } : {}) }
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
    const repository = this.database.getRepository(accountSchema)
    const row = await repository.save(repository.create({
      id: brandString<AccountId>(randomUUID()), platform: value.platform!, account: value.account!,
      loginUrl: value.loginUrl ?? null, tags: value.tags ?? [], passwordHint: value.passwordHint ?? null,
    }))
    this.changes.emit('changed')
    return summary(row)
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
    const repository = this.database.getRepository(accountSchema)
    const row = await repository.findOneBy({ id })
    if (!row) throw new RemoteError('accounts/missing', 'accounts.error.missing', {})
    const value = parsed.value
    if (value.platform !== undefined) row.platform = value.platform
    if (value.account !== undefined) row.account = value.account
    if (value.loginUrlProvided) row.loginUrl = value.loginUrl ?? null
    if (value.tagsProvided) row.tags = value.tags ?? []
    if (value.passwordHintProvided) row.passwordHint = value.passwordHint ?? null
    const saved = await repository.save(row)
    this.changes.emit('changed')
    return summary(saved)
  }

  /**
   * Soft-delete one local entry.
   * @param id - Local entry identity.
   * @returns whether an active entry was removed.
   */
  @Remote
  async delete(id: AccountId): Promise<boolean> {
    const result = await this.database.getRepository(accountSchema).softDelete(id)
    if (result.affected === 1) this.changes.emit('changed')
    return result.affected === 1
  }
}

export default TrueNorthAccounts
