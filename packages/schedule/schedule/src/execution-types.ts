/** Registered executions run without a Session or a reminder message. */
import { brandString, type Branded } from '@deepseek-ai/dsh-brand'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { ScheduleCatalogEntry, ScheduleId, ScheduleRecord, ScheduleTiming } from './types.ts'

type WithoutPrompt<T> = T extends ScheduleRecord ? Omit<T, 'prompt'> : never
/** Pure timing fields shared with reminder occurrence arithmetic. */
export type ScheduleRule = WithoutPrompt<ScheduleRecord>
/** Persisted identity shared by all attempts to admit one execution. */
export type ScheduleInvocationId = Branded<'ScheduleInvocationId'>
/** Client retry identity of an explicitly requested immediate execution. */
export type ScheduleRequestId = Branded<'ScheduleRequestId'>
/**
 * Brand a caller-retained creation or immediate-run identity.
 * @param value - Nonempty identity supplied at the external request.
 * @returns Typed retry identity.
 */
export const ScheduleRequestId = (value: string): ScheduleRequestId => brandString<ScheduleRequestId>(value)
/** Code-owned execution kind and its validated JSON parameters. */
export interface ScheduleExecution {
  kind: string
  payload: JsonValue
}
/** Execution arguments retained before crossing into a registered provider. */
export interface ScheduleInvocation {
  id: ScheduleInvocationId
  taskId: ScheduleId
  scheduledAt: string
  execution: ScheduleExecution
}
/** Acknowledgment of a committed business execution, independent of its completion. */
export interface ScheduleExecutionReceipt {
  id: ScheduleInvocationId
  scheduledAt: string
  deliveredAt: string
  reference: string
  requestId?: ScheduleRequestId
}
/** An execution provider's reversible validation and durable admission capability. */
export interface ScheduleExecutor {
  /** Validate and normalize parameters before a task is armed; must not reenter Schedule mutations. */
  resolve: (input: JsonValue, signal: AbortSignal) => Promise<JsonValue>
  /** Resolve only after durable admission; runs inside the management FIFO and must not reenter Schedule mutations. */
  execute: (invocation: ScheduleInvocation, signal: AbortSignal) => Promise<{ reference: string }>
}
/** A registered-execution task visible through the shared management API. */
export type ScheduleExecutionEntry = ScheduleRule & {
  execution: ScheduleExecution
  status: 'active' | 'paused' | 'ended'
  createdAt: string
  updatedAt: string
  lastDelivery?: ScheduleExecutionReceipt
  problem?: string
  pending?: true
  pendingInvocationId?: ScheduleInvocationId
  pendingRequestId?: ScheduleRequestId
}
/** Message and registered-execution tasks share one catalog. */
export type ScheduleEntry = ScheduleCatalogEntry | ScheduleExecutionEntry
/** Create a non-message execution without placeholder prompts or destinations. */
export interface ScheduleExecutionCreateRequest {
  /** Exact client creation identity retained until acknowledgment. */
  requestId?: ScheduleRequestId
  title: string
  timing: ScheduleTiming
  execution: ScheduleExecution
}
/** Saved acknowledgments of registered executions. */
export interface ScheduleExecutionHistory {
  id: ScheduleId
  execution: true
  records: ScheduleExecutionReceipt[]
  earlierRecordsPruned: boolean
  nextBefore?: ScheduleInvocationId
}
