/** Exact delivery preserves already-admitted facts across projection additions and a lost acknowledgement. */
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import type TrueNorthWorkflow from '@deepseek-ai/dsh-true-north-workflow'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
/**
 * Deliver a new projection or acknowledge the unchanged earlier projection of the same retained fact.
 * @param workflow - Native event owner and immutable history reader.
 * @param input - Stable Travel event whose added metadata derives only from its persisted resource.
 * @returns the first immutable event; differing business fields or identities remain errors.
 */
export async function emitTravelWorkflowEvent(
  workflow: Pick<TrueNorthWorkflow, 'emit' | 'snapshot'>,
  input: W.WorkflowEventInput,
): Promise<W.WorkflowDomainEvent> {
  try { return await workflow.emit(input) }
  catch (error) {
    const failure = remoteErrorOf(error)
    if (failure?.code !== 'business-workflow/invalid-input' || !failure.details.issues.includes('eventId')) throw error
    const previous = (await workflow.snapshot()).events.find(event => event.id === input.id)
    if (!previous || Object.hasOwn(previous.payload, 'expectedRevision')) throw error
    const legacy = { ...input.payload }
    if (!Object.hasOwn(previous.payload, 'resourceUri')) delete legacy.resourceUri
    if (!Object.hasOwn(previous.payload, 'expectedRevision')) delete legacy.expectedRevision
    if (!deepEqualJson(legacy, previous.payload)) throw error
    // The native owner still verifies the exact source, owners, occurrence time and command causation.
    return workflow.emit({ ...input, payload: previous.payload })
  }
}
