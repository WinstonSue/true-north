/** User-reviewed association retries retain their original result independently of native effect ownership. */
import { hashWorkflowValue } from './identity.ts'
import { applyWorkflowAssociation } from './associations.ts'
import type { WorkflowDatabase, WorkflowTransaction } from './store.ts'
import type { WorkflowRegistry } from './registry.ts'
import type * as T from './types.ts'

type Result = T.WorkflowMutationResult<T.WorkflowAssociation | null>

async function replay(
  tx: WorkflowTransaction,
  commandId: T.WorkflowAssociationCommandId,
  inputHash: string,
): Promise<Result | null> {
  const previous = await tx.get('association_review', commandId)
  if (!previous) return null
  return previous.inputHash === inputHash
    ? previous.result
    : {
      status: 'rejected',
      issues: [
        {
          code: 'invalid-input',
          field: 'commandId',
          message: 'This association request identity belongs to different reviewed values',
        },
      ],
    }
}

/**
 * Apply one captured user selection and persist its result in the same short SQLite transaction.
 * @param db - Workflow's serialized SQLite writer.
 * @param registry - Current resource resolvers, invoked outside the write transaction.
 * @param signal - Workflow service lifetime; shutdown cancels reads and drains the admitted operation.
 * @param commandId - User request identity retained across uncertain replies and process restarts.
 * @param input - Detached selection captured before asynchronous admission.
 * @returns the original known result on exact retries, without granting native compensation ownership.
 */
export async function applyReviewedWorkflowAssociation(
  db: WorkflowDatabase,
  registry: WorkflowRegistry,
  signal: AbortSignal,
  commandId: T.WorkflowAssociationCommandId,
  input: T.WorkflowAssociationInput,
): Promise<Result> {
  const inputHash = hashWorkflowValue(input)
  const cached = await db.transaction(tx => replay(tx, commandId, inputHash))
  if (cached) return cached
  signal.throwIfAborted()
  const available =
    !input.enabled || input.definitionId === null || (await registry.resolveResource(input.owner, signal)) !== null
  return db.transaction(async (tx) => {
    signal.throwIfAborted()
    const previous = await replay(tx, commandId, inputHash)
    if (previous) return previous
    const result: Result = available ? await applyWorkflowAssociation(tx, input) : { status: 'notFound' }
    await tx.put('association_review', commandId, { commandId, input, inputHash, result })
    return result
  })
}
