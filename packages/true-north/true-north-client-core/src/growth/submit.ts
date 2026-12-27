/** One user submission retains each native receipt and stops before dependent operations on uncertainty. */
import type * as G from '@deepseek-ai/dsh-true-north-growth/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { GrowthLocaleKey } from './locales.ts'
import type { GrowthRequest } from './store.ts'
import { associationRequest, type GrowthWorkflowPorts } from './workflow.ts'

/** Request services remain lifecycle-owned by the native Client plugin. */
export interface GrowthSubmissionPorts extends Pick<GrowthWorkflowPorts, 'associate' | 'rollback' | 'detach'> {
  execute: (command: G.GrowthCommand, id: G.GrowthCommandId) => Promise<RemoteResult<G.GrowthCommandResult>>
  progress: (request: GrowthRequest) => void
}
/** A known domain result differs from an unfinished dependency with a frozen request. */
export type GrowthSubmissionResult =
  | { status: 'settled'; result: G.GrowthCommandResult }
  | { status: 'blocked'; request: GrowthRequest; error: GrowthLocaleKey }

function collection(command: G.GrowthCommand): 'todos' | 'repeats' | undefined {
  if (command.kind === 'createTodo' || command.kind === 'updateTodo') return 'todos'
  if (command.kind === 'createRepeat' || command.kind === 'updateRepeat') return 'repeats'
  return (command.kind === 'delete' || command.kind === 'transition') &&
    (command.collection === 'todos' || command.collection === 'repeats')
    ? command.collection
    : undefined
}

/**
 * Continue the same reviewed user request without redoing a committed domain command or reviewed plan.
 * @param original - Captured input plus any confirmed native step receipts.
 * @param ports - Existing native domain/Workflow operations and root-store progress publication.
 * @returns a final domain result or a frozen incomplete request; no failure authorizes a later step.
 */
export async function submitGrowthRequest(
  original: GrowthRequest,
  ports: GrowthSubmissionPorts,
): Promise<GrowthSubmissionResult> {
  const request = structuredClone(original)
  const publish = () => {
    ports.progress(structuredClone(request))
  }
  const blocked = (error: GrowthLocaleKey): GrowthSubmissionResult => ({ status: 'blocked', request, error })
  const associate = async (): Promise<GrowthLocaleKey | null> => {
    if (!request.association) return null
    if (request.association.result?.status === 'updated') return null
    try {
      const result = await ports.associate(request.association.id, request.association.input)
      if (!result.ok) return 'workflowUnknown'
      request.association.result = result.value
      publish()
      return result.value.status === 'updated'
        ? null
        : result.value.status === 'conflict'
          ? 'workflowConflict'
          : 'workflowRejected'
    } catch (_error) {
      return 'workflowUnknown'
    }
  }
  if (request.decision) {
    for (const plan of request.decision.plans) {
      if (request.decision.completed.includes(plan.id)) continue
      try {
        const result = await (request.decision.choice === 'rollback'
          ? ports.rollback(plan.id, plan.revision)
          : ports.detach(plan.id, plan.revision))
        if (!result.ok || result.value.status === 'unconfirmed') {
          request.decision.failure = 'unknown'
          return blocked('workflowUnknown')
        }
        if (result.value.status !== 'applied' && result.value.status !== 'noop') {
          request.decision.failure = result.value.status === 'conflict' ? 'conflict' : 'rejected'
          return blocked(result.value.status === 'conflict' ? 'workflowConflict' : 'workflowRejected')
        }
        request.decision.completed.push(plan.id)
        delete request.decision.failure
        publish()
      } catch (_error) {
        request.decision.failure = 'unknown'
        return blocked('workflowUnknown')
      }
    }
  }
  const family = collection(request.command)
  const removingRepeat = request.command.kind === 'delete' && request.command.collection === 'repeats'
  if (
    request.command.kind === 'delete' &&
    request.command.collection === 'repeats' &&
    request.workflow &&
    !request.association
  ) {
    request.association = associationRequest(request.id, 'repeats', request.command.id, request.workflow)
    publish()
  }
  if (removingRepeat) {
    const error = await associate()
    if (error) return blocked(error)
  }
  if (!request.domainReceipt) {
    try {
      const result = await ports.execute(request.command, request.id)
      if (!result.ok) return blocked('saveFailed')
      if (!('output' in result.value)) return { status: 'settled', result: result.value }
      request.domainReceipt = result.value
      publish()
    } catch (_error) {
      return blocked('saveFailed')
    }
  }
  if (!removingRepeat && request.workflow && family) {
    if (!request.association) {
      request.association = associationRequest(request.id, family, request.domainReceipt.output.id, request.workflow)
      publish()
    }
    const error = await associate()
    if (error) return blocked(error)
  }
  return { status: 'settled', result: request.domainReceipt }
}
