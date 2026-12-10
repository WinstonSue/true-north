import type { Branded } from '@deepseek-ai/dsh-brand'

/** Identity of one locally stored account-directory entry. */
export type AccountId = Branded<'true-north.account'>

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The configured account database location is invalid. */
    'accounts/configuration': Record<string, never>
    /** The account database requires a newer application. */
    'accounts/schema-version': Record<string, never>
    /** The requested active account entry does not exist. */
    'accounts/missing': Record<string, never>
    /** Account form fields violate the local-directory rules. */
    'accounts/invalid-input': Record<string, never>
    /** Account storage or encrypted recovery hint payload is corrupted. */
    'accounts/storage': Record<string, never>
    /** Account service has stopped admitting operations. */
    'accounts/stopped': Record<string, never>
  }
}

/** Account metadata admitted to lists and search results. */
export interface AccountSummary {
  id: AccountId
  platform: string
  account: string
  loginUrl?: string | undefined
  tags: string[]
  createdAt: string
  updatedAt: string
}

/** Explicit detail read; hints are absent from summary and search operations. */
export interface AccountDetail extends AccountSummary {
  passwordHint?: string | undefined
}

/** Fields accepted when creating a local account-directory entry. */
export interface CreateAccountInput {
  platform: string
  account: string
  loginUrl?: string | undefined
  tags?: string[] | undefined
  passwordHint?: string | undefined
}

/** An omitted field preserves its stored value; an empty hint clears it. */
export type UpdateAccountInput = Partial<CreateAccountInput>

/** Summary-only list query; hints never participate in filtering. */
export interface AccountFilter {
  keyword?: string | undefined
  platform?: string | undefined
  tag?: string | undefined
  page?: number | undefined
  pageSize?: number | undefined
}

/** Paginated account metadata. */
export interface AccountList {
  list: AccountSummary[]
  total: number
  page: number
  pageSize: number
}

/** Existing platform names and tags available to the filter controls. */
export interface AccountFilterOptions {
  platforms: string[]
  tags: string[]
}
