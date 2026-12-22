/** Durable suggestions and confirmation results shared by business domains. */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { SessionProjectionSummaryExcluded } from '@deepseek-ai/dsh-session-projection/types'
import type { ContextFormed } from '@deepseek-ai/dsh-llm'
import type { SessionSeq } from '@deepseek-ai/dsh-session/types'

/** One registered suggestion kind, such as inventory.create-item. */
export type BusinessKindId = Branded<'TrueNorthBusinessKindId'>
/** Suggestion identity within its owning Session. */
export type BusinessProposalId = Branded<'TrueNorthBusinessProposalId'>
/** Identity persisted before a confirmed domain command starts. */
export type BusinessCommandId = Branded<'TrueNorthBusinessCommandId'>
/** Domain-owned, lossless JSON form fields. */
export type BusinessFields = Record<string, JsonValue>

/** Domain receipt returned only after its transaction commits. */
export type BusinessReceipt = {
  resource: { uri: string; revision: string }
  output: BusinessFields
} & ({ status: 'applied' } | { status: 'noop' })

/** Domain decisions which guarantee that no business changes committed. */
export type BusinessFailure =
  | { status: 'conflict'; expectedRevision: string; actualRevision: string }
  | { status: 'rejected'; code: string }
  | { status: 'notFound' }

/** Command result shared by confirmation and Workflow adapters. */
export type BusinessCommandResult = BusinessReceipt | BusinessFailure

/** Exact version of one suggestion shown to the user. */
export interface BusinessProposalRef { id: BusinessProposalId; revision: number }

/** Immutable identity and editable values carried by each complete snapshot. */
export interface BusinessProposalFields extends BusinessProposalRef {
  kind: BusinessKindId
  title: string
  turn: number
  input: BusinessFields
}

/** Every event contains the complete latest suggestion state. */
export type BusinessProposal = BusinessProposalFields & (
  | { phase: 'draft'; failure?: BusinessFailure | undefined }
  | {
    phase: 'committing'
    commandId: BusinessCommandId
    /** Exact prior committing revision explicitly re-reviewed without creating another command. */
    pendingReview?: { fromRevision: number } | undefined
  }
  | { phase: 'applied'; commandId: BusinessCommandId; receipt: BusinessReceipt }
  | { phase: 'dismissed' }
)

/** Client view; an invalid durable record disables subsequent mutations. */
export interface BusinessView {
  proposals: Record<string, BusinessProposal>
  failure: 'invalid-record' | null
}

/** Outcome of a user form action, separate from transport failures. */
export type BusinessActionResult =
  | { status: 'updated' | 'conflict' | 'unconfirmed'; proposal: BusinessProposal }
  | { status: 'unavailable'; reason: 'missing' | 'kind-unavailable' | 'closed' | 'read-only' | 'access-denied' }

/** Versioned business snapshot carried by the native Session log. */
export interface BusinessProposalChange {
  kind: 'business/proposal'
  version: 1
  proposal: BusinessProposal
}

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /** Follow-up requested by a committed business suggestion.
     * @persistenceAttribution
     */
    'true-north-followup': { kind: 'true-north-followup'; commandId: BusinessCommandId } & ContextFormed
    /** User-confirmed business receipts acknowledged by the next model request.
     * @persistenceAttribution
     */
    'true-north-business': { kind: 'true-north-business'; through: SessionSeq } & ContextFormed
  }
}

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /** Complete post-change suggestion, including the exact authorized command identity. */
    'business/proposal': BusinessProposalChange
  }
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /** Suggestions in the open Session; excluded from list-row summaries. */
    trueNorthBusiness: SessionProjectionSummaryExcluded<BusinessView>
  }
}

/** Summary of one verified local backup stored under the product data directory. */
export interface BusinessBackupSummary {
  name: string
  createdAt: string
  databases: string[]
  fileCount: number
  totalBytes: number
}

/** Current local storage maintenance state and recent verified backups. */
export interface BusinessMaintenanceOverview {
  available: boolean
  lastRunAt: string | null
  lastError: string | null
  lastDeleted: number | null
  backups: BusinessBackupSummary[]
}

/** Result of an explicitly triggered bounded history-retention pass. */
export type BusinessMaintenancePruneResult =
  | { status: 'ok'; totalDeleted: number; scannedDatabases: string[]; deletedByTable: Record<string, number> }
  | { status: 'unavailable'; reason: 'not-configured' | 'closed' | 'access-denied' }

/** Result of an explicitly triggered verified local backup. */
export type BusinessMaintenanceBackupResult =
  | { status: 'ok'; backup: BusinessBackupSummary }
  | { status: 'unavailable'; reason: 'not-configured' | 'closed' | 'access-denied' }

/** Host-side storage maintenance port bridged to the Settings UI through {@link TrueNorthBusiness}. */
export interface BusinessMaintenancePort {
  status(): {
    readonly lastSummary: {
      readonly scannedDatabases: readonly string[]
      readonly deletedByTable: Readonly<Record<string, number>>
      readonly totalDeleted: number
    } | null
    readonly lastRunAt: string | null
    readonly lastError: string | null
  }
  pruneNow(): Promise<{
    readonly scannedDatabases: readonly string[]
    readonly deletedByTable: Readonly<Record<string, number>>
    readonly totalDeleted: number
  }>
  createManagedBackup(): Promise<{
    readonly name: string
    readonly createdAt: string
    readonly databases: readonly string[]
    readonly fileCount: number
    readonly totalBytes: number
  }>
  listManagedBackups(limit?: number): Promise<{
    readonly name: string
    readonly createdAt: string
    readonly databases: readonly string[]
    readonly fileCount: number
    readonly totalBytes: number
  }[]>
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Domain fields failed validation before any business command ran. */
    'business/invalid-input': Record<string, never>
    /** Session history cannot be trusted for further confirmations. */
    'business/history-invalid': Record<string, never>
    /** A required Session durability checkpoint failed or is unavailable. */
    'business/persistence': Record<string, never>
  }
}
