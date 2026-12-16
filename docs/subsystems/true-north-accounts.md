# Account directory

English | [中文](true-north-accounts.zh.md)

Local account-directory types and service methods. The [package reference](../../packages/true-north/true-north-accounts/README.md) owns storage, filtering and explicit hint reads.

Declarations retain their original JSDoc; [`verify-type-equiv`](../development.md#documenting-types-verbatim-ts-type-equiv) checks them against source.

- [Types](#types)
- [Cordis API](#cordis-surface)

<a id="types"></a>
## Types

### `AccountId`

```ts type-equiv
/** Identity of one locally stored account-directory entry. */
type AccountId = Branded<'true-north.account'>
```

### `AccountSummary`

```ts type-equiv
/** Account metadata admitted to lists and search results. */
interface AccountSummary {
  id: AccountId
  platform: string
  account: string
  loginUrl?: string | undefined
  tags: string[]
  createdAt: string
  updatedAt: string
}
```

### `AccountDetail`

```ts type-equiv
/** Explicit detail read; hints are absent from summary and search operations. */
interface AccountDetail extends AccountSummary {
  passwordHint?: string | undefined
}
```

### `CreateAccountInput`

```ts type-equiv
/** Fields accepted when creating a local account-directory entry. */
interface CreateAccountInput {
  platform: string
  account: string
  loginUrl?: string | undefined
  tags?: string[] | undefined
  passwordHint?: string | undefined
}
```

### `UpdateAccountInput`

```ts type-equiv
/** An omitted field preserves its stored value; an empty hint clears it. */
type UpdateAccountInput = Partial<CreateAccountInput>
```

### `AccountFilter`

```ts type-equiv
/** Summary-only list query; hints never participate in filtering. */
interface AccountFilter {
  keyword?: string | undefined
  platform?: string | undefined
  tag?: string | undefined
  page?: number | undefined
  pageSize?: number | undefined
}
```

### `AccountList`

```ts type-equiv
/** Paginated account metadata. */
interface AccountList {
  list: AccountSummary[]
  total: number
  page: number
  pageSize: number
}
```

### `AccountFilterOptions`

```ts type-equiv
/** Existing platform names and tags available to the filter controls. */
interface AccountFilterOptions {
  platforms: string[]
  tags: string[]
}
```

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxtruenorthaccounts--truenorthaccounts"></a>

### `ctx.trueNorthAccounts` — `TrueNorthAccounts`

Persist local account metadata and serve the corresponding user-facing Remote API.

```ts cordis-catalog
/**
 * List metadata without loading or searching recovery hints.
 * @param filter - Platform, account text, tag and pagination.
 * @returns paginated summary records.
 */
@Remote async list(filter: AccountFilter): Promise<AccountList>

/**
 * Follow metadata changes without putting recovery hints into the stream.
 * @param filter - Summary query retained for the stream lifetime.
 * @param signal - Cancels the observer when its resource is released.
 * @returns the current list followed by committed changes.
 */
@Remote({ mode: 'stream' }) async *watch(filter: AccountFilter, signal: AbortSignal): AsyncIterable<AccountList>

/**
 * Read existing platform names and tags without loading recovery hints.
 * @returns distinct filter values.
 */
@Remote async options(): Promise<AccountFilterOptions>

/**
 * Read one entry including its recovery hint after an explicit user action.
 * @param id - Local entry identity.
 * @returns selected entry and its optional hint.
 */
@Remote async detail(id: AccountId): Promise<AccountDetail>

/**
 * Create an entry; credential fields outside the account-directory schema are rejected.
 * @param input - Validated user form fields.
 * @returns created metadata, without echoing a recovery hint.
 */
@Remote async create(input: CreateAccountInput): Promise<AccountSummary>

/**
 * Update metadata while preserving an omitted hint; an empty hint clears it.
 * @param id - Local entry identity.
 * @param input - Changed form fields.
 * @returns updated metadata without echoing the hint.
 */
@Remote async update(id: AccountId, input: UpdateAccountInput): Promise<AccountSummary>

/**
 * Soft-delete one local entry and wipe its stored recovery hint.
 * @param id - Local entry identity.
 * @returns whether an active entry was removed.
 */
@Remote async delete(id: AccountId): Promise<boolean>
```

Source: [`packages/true-north/true-north-accounts/src/index.ts`](../../packages/true-north/true-north-accounts/src/index.ts)
<!-- END GENERATED cordis-surface -->
