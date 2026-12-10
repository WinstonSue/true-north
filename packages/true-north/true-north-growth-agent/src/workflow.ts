/** Native Business keeps its domain identity while the independently reviewed association uses its own receipt. */
import { isDeepStrictEqual } from 'node:util'
import { brandString } from '@deepseek-ai/dsh-brand'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { BusinessCommandId } from '@deepseek-ai/dsh-true-north-business/types'
import type Growth from '@deepseek-ai/dsh-true-north-growth'
import type Workflow from '@deepseek-ai/dsh-true-north-workflow'
import type * as G from '@deepseek-ai/dsh-true-north-growth/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { DecompositionInput, TodoConfirmationInput } from './schemas.ts'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** A confirmed todo's remaining association requires retry or explicit review, without recreating its record. */
    'growth/workflow-association-incomplete': Record<string, never>
  }
}

/** Optional Workflow calls retain the injected provider until admitted operations settle. */
export type TodoWorkflowPort = Pick<Workflow, 'associateReviewed' | 'associationReceipt'>
/** Domain receipt and current optional provider belong to their existing native services. */
export interface TodoConfirmationPorts {
  growth: Pick<Growth, 'execute' | 'receipt'>
  workflow: () => TodoWorkflowPort | undefined
}

function incomplete(message: string): never {
  throw new RemoteError('growth/workflow-association-incomplete', message, {})
}

function domain(input: TodoConfirmationInput): Extract<G.GrowthCommand, { kind: 'createTodo' }> {
  return {
    kind: 'createTodo',
    input: {
      name: input.title,
      description: input.note,
      planDate: input.planned,
      planStartTime: input.plannedTime,
      planEndTime: input.plannedTime,
    },
  }
}

/**
 * Resolve the separately authorized association from immutable Business input and its actual domain receipt.
 * @param input - Canonical fields explicitly saved or confirmed by the user.
 * @param commandId - Original unchanged Business domain command identity.
 * @param receipt - Actual successful Growth receipt belonging to that command.
 * @returns no second stage for legacy input, or the exact canonical native association request.
 */
export function resolveTodoAssociation(
  input: Pick<TodoConfirmationInput, 'workflow'>,
  commandId: BusinessCommandId,
  receipt: G.GrowthReceipt,
): { id: W.WorkflowAssociationCommandId; input: W.WorkflowAssociationInput } | null {
  if (!input.workflow) return null
  return {
    id: brandString<W.WorkflowAssociationCommandId>(
      input.workflow.requestId ?? JSON.stringify(['growth-suggestion-association', commandId]),
    ),
    input: {
      owner: { namespace: 'growth', kind: 'todo', id: brandString<W.WorkflowOwnerResourceId>(receipt.output.id) },
      definitionId:
        input.workflow.definitionId === null ? null : brandString<W.WorkflowDefinitionId>(input.workflow.definitionId),
      expectedRevision: input.workflow.expectedRevision,
      versionPolicy: 'latest_published',
      pinnedVersion: null,
      enabled: input.workflow.definitionId !== null,
    },
  }
}

/**
 * Continue one native confirmation, reading an existing domain receipt before any remaining association attempt.
 * @param input - Original frozen Business input, including an optional user-reviewed workflow selection.
 * @param commandId - Native Business command identity retained across retries and second-stage reviews.
 * @param ports - Actual domain service and lifecycle-owned optional Workflow calls.
 * @returns the domain result only after every requested stage is known; incomplete associations throw and retain committing.
 */
export async function executeTodoConfirmation(
  input: TodoConfirmationInput,
  commandId: BusinessCommandId,
  ports: TodoConfirmationPorts,
): Promise<G.GrowthCommandResult> {
  return executeDomainConfirmation(domain(input), input, commandId, ports)
}

/**
 * Preserve the parent/child transaction when a decomposed todo requests a completion association.
 * @param command - Original domain decomposition command.
 * @param input - Captured decomposition and optional todo workflow fields.
 * @param commandId - Unchanged native Business domain identity.
 * @param ports - Existing native domain and association services.
 * @returns its original domain outcome once the remaining association settles.
 */
export async function executeDecompositionConfirmation(
  command: Extract<G.GrowthCommand, { kind: 'decompose' }>,
  input: DecompositionInput,
  commandId: BusinessCommandId,
  ports: TodoConfirmationPorts,
): Promise<G.GrowthCommandResult> {
  return executeDomainConfirmation(command, input, commandId, ports)
}

async function executeDomainConfirmation(
  command: G.GrowthCommand,
  input: Pick<TodoConfirmationInput, 'workflow'>,
  commandId: BusinessCommandId,
  ports: TodoConfirmationPorts,
): Promise<G.GrowthCommandResult> {
  const id = brandString<G.GrowthCommandId>(commandId)
  const previous = await ports.growth.receipt(id)
  if (input.workflow && !ports.workflow())
    incomplete('Workflow is unavailable. Keep the original confirmation and retry after it returns.')
  const result = previous ?? (await ports.growth.execute(command, id))
  if (!('output' in result)) return result
  const request = resolveTodoAssociation(input, commandId, result)
  if (!request) return result
  const workflow = ports.workflow()
  if (!workflow) incomplete('The todo is saved. Workflow is unavailable; retry only its remaining association.')
  const associated = await workflow.associateReviewed(request.id, request.input)
  if (associated.status !== 'updated')
    incomplete('The todo is saved but its workflow association was refused. Review only that remaining stage.')
  return result
}

/**
 * Validate an explicit second-stage review without changing the todo or executing an association.
 * @param original - Current committing input before this review.
 * @param replacement - User-reviewed workflow choice, CAS and independently retained new request id.
 * @param commandId - Same original Business domain command.
 * @param ports - Read-only committed receipt lookup and the optional current association receipt owner.
 * @returns completion only for unchanged domain fields and a definitely refused previous association.
 */
export async function reviewTodoConfirmation(
  original: TodoConfirmationInput,
  replacement: TodoConfirmationInput,
  commandId: BusinessCommandId,
  ports: TodoConfirmationPorts,
): Promise<void> {
  if (!isDeepStrictEqual(domain(original), domain(replacement)))
    incomplete('The saved todo fields are fixed. Review only its remaining workflow association.')
  return reviewAssociation(original, replacement, commandId, ports)
}

/**
 * Validate a decomposed todo's second-stage review without changing any committed parent or child fields.
 * @param original - Current committing decomposition input.
 * @param replacement - User-reviewed workflow choice and new request identity.
 * @param commandId - Original native Business domain identity.
 * @param ports - Existing read-only receipt services.
 * @returns completion only when every domain field is unchanged and the previous association was refused.
 */
export async function reviewDecompositionConfirmation(
  original: DecompositionInput,
  replacement: DecompositionInput,
  commandId: BusinessCommandId,
  ports: TodoConfirmationPorts,
): Promise<void> {
  const { workflow: _oldWorkflow, ...oldDomain } = original,
    { workflow: _newWorkflow, ...newDomain } = replacement
  if (original.kind !== 'todo' || replacement.kind !== 'todo' || !isDeepStrictEqual(oldDomain, newDomain))
    incomplete('The saved decomposition and parent fields are fixed. Review only the remaining todo association.')
  return reviewAssociation(original, replacement, commandId, ports)
}

async function reviewAssociation(
  original: Pick<TodoConfirmationInput, 'workflow'>,
  replacement: Pick<TodoConfirmationInput, 'workflow'>,
  commandId: BusinessCommandId,
  ports: TodoConfirmationPorts,
): Promise<void> {
  const receipt = await ports.growth.receipt(brandString<G.GrowthCommandId>(commandId))
  if (!receipt) incomplete('There is no committed todo receipt to review. Retry the original confirmation unchanged.')
  const previous = resolveTodoAssociation(original, commandId, receipt),
    next = resolveTodoAssociation(replacement, commandId, receipt)
  if (!previous || !next || !replacement.workflow?.requestId || previous.id === next.id)
    incomplete('Keep the saved todo and use a new identity for the explicitly reviewed association.')
  const workflow = ports.workflow()
  if (!workflow) incomplete('Workflow is unavailable. Keep the original confirmation frozen.')
  const result = await workflow.associationReceipt(previous.id, previous.input)
  if (!result || (result.status !== 'conflict' && result.status !== 'rejected' && result.status !== 'notFound'))
    incomplete('The previous association has no confirmed refusal. Retry the original confirmation unchanged.')
}
