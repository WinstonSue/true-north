/** User review captures exact native Workflow versions without another execution owner. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type * as G from '@deepseek-ai/dsh-true-north-growth/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { BusinessFields } from '@deepseek-ai/dsh-true-north-business/types'

/** Optional selection captured in a user form; absence leaves the association unchanged. */
export interface GrowthWorkflowSelection {
  definitionId: W.WorkflowDefinitionId | null
  expectedRevision: number | null
}
/** A re-reviewed suggestion retains its independently authorized second-stage identity. */
export interface GrowthTodoWorkflowSelection extends GrowthWorkflowSelection {
  requestId?: string
}

/**
 * Read the optional workflow fields from a native suggestion without guessing malformed JSON.
 * @param input - Actual native Business fields.
 * @returns no selection for old input, or validated user selection; malformed fields are not interpreted as clear.
 */
export function todoWorkflowSelection(input: BusinessFields): GrowthTodoWorkflowSelection | undefined {
  const value = input.workflow
  if (value === undefined) return undefined
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !(value.definitionId === null || typeof value.definitionId === 'string') ||
    !(value.expectedRevision === null || typeof value.expectedRevision === 'number') ||
    !(value.requestId === undefined || typeof value.requestId === 'string')
  )
    throw new Error('The saved Growth workflow selection is invalid.')
  return {
    definitionId: value.definitionId === null ? null : brandString<W.WorkflowDefinitionId>(value.definitionId),
    expectedRevision: value.expectedRevision,
    ...(value.requestId === undefined ? {} : { requestId: value.requestId }),
  }
}

/**
 * Rebuild the exact native association request owned by one committing suggestion.
 * @param commandId - Unchanged Business command identity.
 * @param receipt - Its actual committed Growth receipt.
 * @param selection - Persisted user workflow choice and any later reviewed request id.
 * @returns canonical request for the read-only native receipt lookup.
 */
export function suggestionAssociationRequest(
  commandId: string,
  receipt: G.GrowthReceipt,
  selection: GrowthTodoWorkflowSelection,
): GrowthAssociationRequest {
  return {
    id: brandString<W.WorkflowAssociationCommandId>(
      selection.requestId ?? JSON.stringify(['growth-suggestion-association', commandId]),
    ),
    input: {
      owner: { namespace: 'growth', kind: 'todo', id: brandString<W.WorkflowOwnerResourceId>(receipt.output.id) },
      definitionId: selection.definitionId,
      expectedRevision: selection.expectedRevision,
      versionPolicy: 'latest_published',
      pinnedVersion: null,
      enabled: selection.definitionId !== null,
    },
  }
}
/** Fixed executions reviewed before restoring or deleting one source todo. */
export interface GrowthWorkflowDecision {
  choice: 'rollback' | 'keep'
  plans: { id: W.WorkflowPlanId; revision: number }[]
  completed: W.WorkflowPlanId[]
  failure?: 'unknown' | 'conflict' | 'rejected'
}
/** An independently retryable second-stage association, after the domain receipt is known. */
export interface GrowthAssociationRequest {
  id: W.WorkflowAssociationCommandId
  input: W.WorkflowAssociationInput
  result?: W.WorkflowMutationResult<W.WorkflowAssociation | null>
}
/** Native APIs used by the owning form submission, including explicit unknown transport outcomes. */
export interface GrowthWorkflowPorts {
  associate: (
    id: W.WorkflowAssociationCommandId,
    input: W.WorkflowAssociationInput,
  ) => Promise<RemoteResult<W.WorkflowMutationResult<W.WorkflowAssociation | null>>>
  preview: (owner: W.WorkflowResourceOwner) => Promise<
    RemoteResult<{
      needsConfirm: boolean
      plans: { id: W.WorkflowPlanId; revision: number; status: W.WorkflowPlanStatus; appliedCommands: number }[]
    }>
  >
  rollback: (id: W.WorkflowPlanId, revision: number) => Promise<RemoteResult<W.WorkflowCommandResult>>
  detach: (id: W.WorkflowPlanId, revision: number) => Promise<RemoteResult<W.WorkflowCommandResult>>
  openPending: () => boolean
  openAssociation: (id: W.WorkflowAssociationId) => Promise<boolean>
  label: (key: string, fallback: string) => string
}

/**
 * Translate a code-owned template title while preserving user-authored definition names.
 * @param definition - Current published definition.
 * @param snapshot - Registered template metadata identifying its original localized name.
 * @param label - Native global locale lookup.
 * @returns localized template title or the exact user-authored title.
 */
export function workflowDefinitionTitle(
  definition: W.WorkflowDefinition,
  snapshot: W.WorkflowSnapshot,
  label: GrowthWorkflowPorts['label'],
): string {
  const template = definition.sourceTemplateKey ? snapshot.catalog.templates[definition.sourceTemplateKey] : undefined
  return template?.nameKey === definition.title ? label(definition.title, definition.title) : definition.title
}

/**
 * Read the published Expense template as a visible default, never a background write.
 * @param snapshot - Current native definitions and immutable published versions.
 * @returns the available original completion-review template, if installed.
 */
export function defaultTodoWorkflow(snapshot: W.WorkflowSnapshot): W.WorkflowDefinitionId | null {
  return (
    snapshot.definitions.find(
      value => value.status === 'published' && value.sourceTemplateKey === 'expense.todoCompleteExpenseConfirm',
    )?.id ?? null
  )
}

/**
 * Resolve the association owned by exactly this todo or repeating template.
 * @param snapshot - Current native Workflow snapshot.
 * @param collection - Growth record family with an optional completion association.
 * @param id - Exact selected domain record identity.
 * @returns the current row, including a disabled row's CAS revision.
 */
export function growthAssociation(
  snapshot: W.WorkflowSnapshot,
  collection: 'todos' | 'repeats',
  id: string,
): W.WorkflowAssociation | undefined {
  return snapshot.associations.find(
    value =>
      value.owner.namespace === 'growth' &&
      value.owner.kind === (collection === 'todos' ? 'todo' : 'repeat') &&
      String(value.owner.id) === id,
  )
}

/**
 * Retain a request identity distinct from the Growth domain command's receipt.
 * @param commandId - Original unchanged user operation.
 * @param collection - Actual resource family returned by its domain receipt.
 * @param id - Actual committed or existing resource identity.
 * @param selection - Definition choice and original association CAS.
 * @returns the frozen native association request, without invoking any service.
 */
export function associationRequest(
  commandId: G.GrowthCommandId,
  collection: 'todos' | 'repeats',
  id: G.GrowthId,
  selection: GrowthWorkflowSelection,
): GrowthAssociationRequest {
  return {
    id: brandString<W.WorkflowAssociationCommandId>(JSON.stringify(['growth-ui-association', commandId])),
    input: {
      owner: {
        namespace: 'growth',
        kind: collection === 'todos' ? 'todo' : 'repeat',
        id: brandString<W.WorkflowOwnerResourceId>(id),
      },
      definitionId: selection.definitionId,
      expectedRevision: selection.expectedRevision,
      versionPolicy: 'latest_published',
      pinnedVersion: null,
      enabled: selection.definitionId !== null,
    },
  }
}

/**
 * Find actual pending confirmations emitted by the selected completed todos.
 * @param snapshot - Committed native event origins and confirmation workspaces.
 * @param ids - Exact successful todo completions awaiting their review entry.
 * @returns only pending/open workspaces whose actual trigger names one selected todo owner.
 */
export function pendingTodoWorkspaces(snapshot: W.WorkflowSnapshot, ids: readonly G.GrowthId[]): W.WorkflowWorkspace[] {
  const plans = new Set(
    snapshot.plans
      .filter(
        plan =>
          plan.origin.kind === 'event' &&
          snapshot.events.some(
            event =>
              plan.origin.kind === 'event' &&
              event.id === plan.origin.triggerEventId &&
              event.owners.some(
                owner =>
                  owner.namespace === 'growth' &&
                  owner.kind === 'todo' &&
                  ids.some(id => String(id) === String(owner.id)),
              ),
          ),
      )
      .map(plan => plan.id),
  )
  return snapshot.workspaces.filter(
    value => plans.has(value.planId) && (value.status === 'pending' || value.status === 'open'),
  )
}
