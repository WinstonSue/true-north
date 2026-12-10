/** Private association receipts retain exact native ownership outside public snapshots. */
import type * as T from './types.ts'

/** Immutable native attempt fields used to distinguish exact requests across process restarts. */
export interface AssociationReceiptContext {
  planId: T.WorkflowPlanId
  nodeKey: string
  attemptId: T.WorkflowAttemptId
  occurredAt: string
  workspaceId: T.WorkflowWorkspaceId | null
}
/** Complete forward or inverse identity; cancellation signals are process-local. */
export type AssociationReceiptRequest =
  | { kind: 'associate'; input: T.WorkflowAssociationInput; context: AssociationReceiptContext }
  | { kind: 'reverse'; sourceKey: T.WorkflowCommandKey; context: AssociationReceiptContext }
/** One immutable association mutation and its known result, committed together. */
export interface AssociationReceipt {
  idempotencyKey: T.WorkflowCommandKey
  request: AssociationReceiptRequest
  requestHash: string
  before: T.WorkflowAssociation | null
  after: T.WorkflowAssociation | null
  result: T.WorkflowCommandResult
}
/** A reviewed user selection and its known result; it grants no native inverse ownership. */
export interface ReviewedAssociationReceipt {
  commandId: T.WorkflowAssociationCommandId
  input: T.WorkflowAssociationInput
  inputHash: string
  result: T.WorkflowMutationResult<T.WorkflowAssociation | null>
}
