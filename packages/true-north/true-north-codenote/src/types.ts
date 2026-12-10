/** Client-safe project-operation records; execution and delivery evidence belong to CodeNote. */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Stable caller-owned identity for one immutable request. */
export type CodeNoteRequestId = Branded<'CodeNoteRequestId'>
/** CodeNote-owned persistent project identity. */
export type CodeNoteProjectId = Branded<'CodeNoteProjectId'>
/** CodeNote-owned persistent project operation. */
export type CodeNoteOperationId = Branded<'CodeNoteOperationId'>
/** CodeNote-owned durable change-stream position. */
export type CodeNoteCursor = Branded<'CodeNoteCursor'>
/** JSON result retained by the business operation, excluding a complete Agent transcript. */
export type CodeNoteJson = null | boolean | number | string | CodeNoteJson[] | { [key: string]: CodeNoteJson }
/** Local client requirements for the versioned CodeNote project protocol. */
export interface CodeNoteCapabilities {
  protocolVersion: number | null
  durableRequestIds: boolean
  durableCursor: boolean
  ready: boolean
  blockedReason: string | null
}
/** Input mapped by an installed adapter to the officially published protocol. */
export interface CodeNoteProjectTask {
  requestId: CodeNoteRequestId
  projectId: CodeNoteProjectId
  kind: 'implementation' | 'review' | 'delivery'
  task: string
}
/** Project progress is distinct from an individual external Agent turn. */
export interface CodeNoteOperation {
  id: CodeNoteOperationId
  status: 'accepted' | 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled' | 'unknown'
  summary: string
  link: string | null
  result: CodeNoteJson
}
/** One durable cursor advance delivered by CodeNote. */
export interface CodeNoteChange {
  cursor: CodeNoteCursor
  operation: CodeNoteOperation
}
/** Cancellation stops subsequent progress; interruption is an explicit separate choice. */
export interface CodeNoteCancelRequest {
  id: CodeNoteOperationId
  requestId: CodeNoteRequestId
  cancelExecution: boolean
}
/** Metadata from the existing local MCP endpoint; never includes its bearer token. */
export interface CodeNoteProbe {
  status: 'unconfigured' | 'unavailable' | 'connected'
  serverName: string | null
  serverVersion: string | null
  tools: string[]
  protocolReady: boolean
}
/**
 * An official protocol adapter owns wire validation and authentication. Methods must settle after signal abortion.
 * Request acceptance must survive transport sessions, and changes must resume from a persisted cursor.
 */
export interface CodeNoteAdapter {
  /** @param signal - Client lifetime and request deadline. @returns published protocol guarantees. */
  capabilities(signal: AbortSignal): Promise<CodeNoteCapabilities>
  /** @param input - Immutable caller request. @param signal - Request lifetime. @returns persistently accepted operation. */
  submitProjectTask(input: CodeNoteProjectTask, signal: AbortSignal): Promise<CodeNoteOperation>
  /** @param id - Persistent operation. @param signal - Request lifetime. @returns current authoritative progress. */
  getOperation(id: CodeNoteOperationId, signal: AbortSignal): Promise<CodeNoteOperation>
  /**
   * Resume the official operation change feed.
   * @param cursor - Last committed cursor, or null for the initial snapshot.
   * @param signal - Subscription lifetime.
   * @returns durable advances.
   */
  watchOperations(cursor: CodeNoteCursor | null, signal: AbortSignal): AsyncIterable<CodeNoteChange>
  /** @param input - Immutable cancellation intent. @param signal - Request lifetime. @returns authoritative progress after acceptance. */
  cancelOperation(input: CodeNoteCancelRequest, signal: AbortSignal): Promise<CodeNoteOperation>
}
