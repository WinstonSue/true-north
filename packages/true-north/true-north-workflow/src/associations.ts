/** Reviewed association changes and native receipt-owned inverses share one SQLite writer. */
import { randomUUID } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import { hashWorkflowValue } from './identity.ts'
import { nodeRowKey, versionRowKey, type WorkflowDatabase, type WorkflowTransaction } from './store.ts'
import type { WorkflowRegistry } from './registry.ts'
import type { AssociationReceipt, AssociationReceiptContext, AssociationReceiptRequest } from './association-types.ts'
import type * as T from './types.ts'

const reject = (reason: string): T.WorkflowCommandResult => ({ status: 'rejected', code: 'precondition', reason })
const collision = (): T.WorkflowCommandResult => ({
  status: 'rejected',
  code: 'idempotencyCollision',
  reason: 'This association command identity belongs to another request',
})
function uri(id: T.WorkflowAssociationId): string {
  return `tn://workflow/associations/${encodeURIComponent(id)}`
}
async function existingAssociation(
  tx: WorkflowTransaction,
  owner: T.WorkflowResourceOwner,
): Promise<T.WorkflowAssociation | null> {
  return (await tx.all('association')).find(row => deepEqualJson(row.owner, owner)) ?? null
}

/**
 * Apply the shared association CAS and published-version selection inside the caller's short transaction.
 * @param tx - Workflow's existing SQLite writer.
 * @param input - Full reviewed resource and version selection.
 * @returns the ordinary association result; disabling retains its row and increments its revision.
 */
export async function applyWorkflowAssociation(
  tx: WorkflowTransaction,
  input: T.WorkflowAssociationInput,
): Promise<T.WorkflowMutationResult<T.WorkflowAssociation | null>> {
  const existing = await existingAssociation(tx, input.owner)
  if (existing ? existing.revision !== input.expectedRevision : input.expectedRevision !== null)
    return { status: 'conflict', actualRevision: existing?.revision ?? 0 }
  if (!input.definitionId) {
    if (existing)
      await tx.put('association', existing.id, { ...existing, enabled: false, revision: existing.revision + 1 })
    return { status: 'updated', value: null }
  }
  const definition = await tx.get('definition', input.definitionId)
  const selected = input.versionPolicy === 'pinned' ? input.pinnedVersion : definition?.currentVersion
  if (!definition || !selected || !(await tx.get('version', versionRowKey(definition.id, selected))))
    return {
      status: 'rejected',
      issues: [{ code: 'invalid-input', field: 'definitionId', message: 'Choose a published workflow version' }],
    }
  const value: T.WorkflowAssociation = {
    id: existing?.id ?? brandString<T.WorkflowAssociationId>(randomUUID()),
    revision: (existing?.revision ?? 0) + 1,
    owner: input.owner,
    definitionId: definition.id,
    versionPolicy: input.versionPolicy,
    pinnedVersion: input.versionPolicy === 'pinned' ? selected : null,
    enabled: input.enabled,
  }
  await tx.put('association', value.id, value)
  return { status: 'updated', value }
}

/** Private native association writer; public snapshots never include its receipts. */
export class WorkflowOwnedAssociations {
  /**
   * @param db - Workflow's serialized transaction owner.
   * @param registry - Resource name and availability readers; these run outside SQLite writes.
   * @param signal - Native service lifetime retained by every admitted operation.
   */
  constructor(
    private readonly db: WorkflowDatabase,
    private readonly registry: WorkflowRegistry,
    private readonly signal: AbortSignal,
  ) {}

  /**
   * Commit an association and its exact native command receipt together.
   * @param input - Complete reviewed selection, captured before asynchronous provider reads.
   * @param context - Actual admitted native plan/node command context.
   * @returns the original receipt on exact retries; unrelated same-value selections grant no reversible resource.
   */
  async associate(
    input: T.WorkflowAssociationInput,
    context: T.WorkflowCommandContext,
  ): Promise<T.WorkflowCommandResult> {
    const owner = this.owner(context)
    if (!owner) return reject('An association effect requires its admitted native plan and node')
    const request: AssociationReceiptRequest = { kind: 'associate', input: structuredClone(input), context: owner }
    const cached = await this.db.transaction(tx => this.replay(tx, context.idempotencyKey, request))
    if (cached) return cached
    const combined = AbortSignal.any([context.signal, this.signal])
    combined.throwIfAborted()
    const available =
      !request.input.enabled ||
      request.input.definitionId === null ||
      (await this.registry.resolveResource(request.input.owner, combined)) !== null
    return this.db.transaction(async (tx) => {
      combined.throwIfAborted()
      const replay = await this.replay(tx, context.idempotencyKey, request)
      if (replay) return replay
      if (!(await this.authorized(tx, owner, context.idempotencyKey, false)))
        return reject('The association command has no admitted native forward attempt')
      const before = await existingAssociation(tx, request.input.owner)
      if (!available) return this.commit(tx, context.idempotencyKey, request, null, null, { status: 'notFound' })
      if (before ? before.revision !== request.input.expectedRevision : request.input.expectedRevision !== null)
        return this.commit(tx, context.idempotencyKey, request, null, null, {
          status: 'conflict',
          reason: 'The association changed after review',
          expectedRevision: String(request.input.expectedRevision ?? 0),
          actualRevision: String(before?.revision ?? 0),
          ...(before ? { resource: { uri: uri(before.id), revision: String(before.revision) } } : {}),
        })
      const same =
        before &&
        (request.input.definitionId === null
          ? !before.enabled
          : before.definitionId === request.input.definitionId &&
            before.versionPolicy === request.input.versionPolicy &&
            before.pinnedVersion === (request.input.versionPolicy === 'pinned' ? request.input.pinnedVersion : null) &&
            before.enabled === request.input.enabled)
      if (same || (!before && request.input.definitionId === null))
        return this.commit(tx, context.idempotencyKey, request, null, null, {
          status: 'noop',
          reason: 'alreadyApplied',
        })
      const changed = await applyWorkflowAssociation(tx, request.input)
      if (changed.status !== 'updated')
        return this.commit(
          tx,
          context.idempotencyKey,
          request,
          null,
          null,
          reject('Choose the exact current association and a published workflow version'),
        )
      const after = changed.value ?? (before ? await tx.get('association', before.id) : null)
      if (!after) throw new Error('An applied association effect lost its durable row')
      return this.commit(tx, context.idempotencyKey, request, before, after, this.result(after, context.idempotencyKey))
    })
  }

  /**
   * Reverse only the exact association revision owned by this node's forward receipt.
   * @param sourceKey - Stable forward identity from the original node output.
   * @param context - Actual native inverse attempt with the same plan and node.
   * @returns an immutable inverse receipt; later independent edits remain untouched on every retry.
   */
  async reverse(sourceKey: T.WorkflowCommandKey, context: T.WorkflowCommandContext): Promise<T.WorkflowCommandResult> {
    const owner = this.owner(context)
    if (!owner) return reject('An association inverse requires its admitted native plan and node')
    const request: AssociationReceiptRequest = { kind: 'reverse', sourceKey, context: owner }
    return this.db.transaction(async (tx) => {
      const cached = await this.replay(tx, context.idempotencyKey, request)
      if (cached) return cached
      AbortSignal.any([context.signal, this.signal]).throwIfAborted()
      if (!(await this.authorized(tx, owner, context.idempotencyKey, true)))
        return reject('The association inverse has no admitted native compensation attempt')
      const source = await tx.get('association_receipt', sourceKey)
      if (
        !source ||
        source.request.kind !== 'associate' ||
        source.result.status !== 'applied' ||
        !source.after ||
        source.request.context.planId !== owner.planId ||
        source.request.context.nodeKey !== owner.nodeKey
      )
        return this.commit(
          tx,
          context.idempotencyKey,
          request,
          null,
          null,
          reject('The forward association receipt does not belong to this native plan and node'),
        )
      const reversed = (await tx.all('association_receipt')).some(
        row =>
          row.request.kind === 'reverse' && row.request.sourceKey === sourceKey && row.result.status === 'applied',
      )
      if (reversed)
        return this.commit(tx, context.idempotencyKey, request, null, null, {
          status: 'noop',
          reason: 'alreadyApplied',
        })
      const current = await tx.get('association', source.after.id)
      if (!current || !deepEqualJson(current, source.after))
        return this.commit(tx, context.idempotencyKey, request, null, null, {
          status: 'conflict',
          reason: 'The association changed after this command',
          expectedRevision: String(source.after.revision),
          actualRevision: String(current?.revision ?? 0),
          resource: { uri: uri(source.after.id), revision: String(current?.revision ?? 0) },
        })
      const after: T.WorkflowAssociation = source.before
        ? { ...source.before, revision: current.revision + 1 }
        : { ...current, enabled: false, revision: current.revision + 1 }
      await tx.put('association', after.id, after)
      return this.commit(tx, context.idempotencyKey, request, current, after, this.result(after, sourceKey))
    })
  }

  private owner(context: T.WorkflowCommandContext): AssociationReceiptContext | null {
    return context.planId && context.nodeKey
      ? {
        planId: context.planId,
        nodeKey: context.nodeKey,
        attemptId: context.attemptId,
        occurredAt: context.occurredAt,
        workspaceId: context.workspaceId ?? null,
      }
      : null
  }
  private async authorized(
    tx: WorkflowTransaction,
    owner: AssociationReceiptContext,
    key: T.WorkflowCommandKey,
    reverse: boolean,
  ): Promise<boolean> {
    const attempt = await tx.get('attempt', key),
      plan = await tx.get('plan', owner.planId),
      state = await tx.get('node', nodeRowKey(owner.planId, owner.nodeKey))
    const node = plan?.graph.nodes.find(value => value.key === owner.nodeKey)
    return !!(
      attempt &&
      attempt.status === 'running' &&
      attempt.id === owner.attemptId &&
      attempt.createdAt === owner.occurredAt &&
      attempt.planId === owner.planId &&
      attempt.nodeKey === owner.nodeKey &&
      attempt.workspaceId === owner.workspaceId &&
      plan &&
      state &&
      node?.kind === 'command' &&
      (reverse
        ? plan.rollbackStartedAt !== null &&
          state.status === 'compensating' &&
          plan.pins.commands[node.contributionId]?.compensate === attempt.commandId
        : plan.rollbackStartedAt === null && node.contributionId === attempt.commandId)
    )
  }
  private async replay(
    tx: WorkflowTransaction,
    key: T.WorkflowCommandKey,
    request: AssociationReceiptRequest,
  ): Promise<T.WorkflowCommandResult | null> {
    const receipt = await tx.get('association_receipt', key)
    return receipt ? (receipt.requestHash === hashWorkflowValue(request) ? receipt.result : collision()) : null
  }
  private result(after: T.WorkflowAssociation, sourceKey: T.WorkflowCommandKey): T.WorkflowCommandResult {
    return {
      status: 'applied',
      resource: { uri: uri(after.id), revision: String(after.revision) },
      output: { associationId: after.id, associationRevision: String(after.revision), sourceKey },
    }
  }
  private async commit(
    tx: WorkflowTransaction,
    key: T.WorkflowCommandKey,
    request: AssociationReceiptRequest,
    before: T.WorkflowAssociation | null,
    after: T.WorkflowAssociation | null,
    result: T.WorkflowCommandResult,
  ): Promise<T.WorkflowCommandResult> {
    const receipt: AssociationReceipt = {
      idempotencyKey: key,
      request,
      requestHash: hashWorkflowValue(request),
      before,
      after,
      result,
    }
    await tx.put('association_receipt', key, receipt)
    return result
  }
}
