/**
 * Transaction-local rule routing, logical operation admission and business results.
 */
import { createHash, randomUUID } from 'node:crypto'
import { Ajv } from 'ajv'
import { brandString } from '@deepseek-ai/dsh-brand'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import type { AutomationTransaction } from './database.ts'
import { AutomationError } from './error.ts'
import type * as T from './types.ts'

/**
 * Derive an unambiguous identity from source-qualified components.
 * @param parts - Source-qualified identity components.
 * @returns a deterministic opaque identity.
 */
export function identity(...parts: string[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}
/**
 * Match a registered event type against an explicit pattern.
 * @param pattern - Exact type, star or dotted prefix.
 * @param value - Authenticated event type.
 * @returns whether the type matches.
 */
export function matches(pattern: string, value: string): boolean {
  return pattern === '*' || pattern === value || (pattern.endsWith('.*') && value.startsWith(pattern.slice(0, -1)))
}
/**
 * Distinguish settled work from resumable business waiting.
 * @param status - Committed business status.
 * @returns whether no future execution is permitted.
 */
export function terminal(status: T.AutomationStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled'
}
/**
 * Reject final output that does not satisfy the frozen rule schema.
 * @param schema - Trusted rule-owned output JSON Schema.
 * @param output - External or assistant result.
 */
export function validateOutput(schema: T.AutomationFields, output: T.AutomationFields): void {
  const ajv = new Ajv({ strict: false, allErrors: true })
  let validate
  try { validate = ajv.compile(schema) }
  catch (cause) { throw new AutomationError('AUTOMATION_INVALID_INPUT', 'The rule output schema is invalid.', { cause }) }
  if (!validate(output)) throw new AutomationError('AUTOMATION_INVALID_INPUT', 'The operation output does not satisfy its frozen rule schema.')
}
/**
 * Reject malformed output schemas before rule admission.
 * @param schema - Human-authored output schema. Reject invalid schemas before saving a rule.
 */
export function validateRuleSchema(schema: T.AutomationFields): void {
  try { new Ajv({ strict: false }).compile(schema) }
  catch (cause) { throw new AutomationError('AUTOMATION_INVALID_INPUT', 'The rule output schema is invalid.', { cause }) }
}

/**
 * Additional ancestry is assigned only by trusted service operations.
 */
export interface EventAncestry {
  depth: number
  parentId: T.AutomationOperationId | null
  rootId: T.AutomationOperationId | null
  allowedRuleIds: T.AutomationRuleId[] | null
}
/**
 * Persist one event and admit matching rule revisions in the same transaction.
 * @param tx - Admission transaction.
 * @param input - Authenticated source data.
 * @param maxDepth - Configured business derivation limit.
 * @param ancestry - Service-owned parent and permitted child rules.
 * @param selected - Optional explicitly selected rule, including for a manual run.
 * @param sourceCursor - Committed source position used to exclude pre-activation backlog.
 * @returns the stored event and admitted operations, including exact retries.
 */
export async function admitEvent(
  tx: AutomationTransaction, input: T.AutomationEventInput, maxDepth: number,
  ancestry: EventAncestry = { depth: 0, parentId: null, rootId: null, allowedRuleIds: null },
  selected?: T.AutomationRule,
  sourceCursor?: string,
): Promise<{ event: T.AutomationEvent; operations: T.AutomationOperation[] }> {
  const id = brandString<T.AutomationEventId>(identity(input.source, input.id))
  const previous = await tx.get('event', id)
  if (previous) {
    const expected = { source: previous.source, id: previous.id, type: previous.type,
      matterKey: previous.matterKey, payload: previous.payload }
    if (!deepEqualJson(expected, input)) throw new AutomationError('AUTOMATION_REQUEST_CONFLICT', 'This event identity already contains different input.')
    if (!deepEqualJson({ depth: previous.depth, parentId: previous.parentId,
      rootId: previous.rootId, allowedRuleIds: previous.allowedRuleIds }, ancestry))
      throw new AutomationError('AUTOMATION_REQUEST_CONFLICT', 'This event identity already belongs to a different causal operation.')
    return { event: previous, operations: (await tx.all('operation')).filter(value => value.eventIds.includes(id)) }
  }
  const now = new Date().toISOString()
  const event: T.AutomationEvent = { ...input, ...ancestry, eventId: id, sequence: await tx.nextEventSequence(), receivedAt: now }
  await tx.put('event', id, event)
  const rules = selected ? [selected] : (await tx.all('rule')).filter(rule => rule.enabled && rule.source === input.source
    && rule.eventTypes.some(pattern => matches(pattern, input.type)) && event.sequence > rule.activatedAfter)
  const operations: T.AutomationOperation[] = []
  for (const rule of rules) {
    if (ancestry.allowedRuleIds !== null && !ancestry.allowedRuleIds.includes(rule.id)) continue
    if (ancestry.parentId !== null) {
      const granted = await tx.checkpoint(`child-grant:${ancestry.parentId}:${rule.id}`)
      const expected = JSON.stringify({ revision: rule.revision, action: rule.action })
      if (granted !== expected) {
        if (selected) throw new AutomationError('AUTOMATION_PERMISSION_DENIED', 'The child rule changed after its parent authorization.')
        continue
      }
    }
    const cutoff = await tx.checkpoint(`rule-source:${rule.id}:${rule.revision}`)
    if (sourceCursor !== undefined && cutoff !== null && BigInt(sourceCursor) <= BigInt(cutoff)) continue
    const blocked = event.depth > maxDepth
    const existing = (await tx.all('operation')).find(operation => operation.status === 'pending'
      && !blocked
      && operation.ruleId === rule.id && operation.rule.revision === rule.revision && operation.matterKey === input.matterKey
      && operation.rootId === (ancestry.rootId ?? operation.rootId) && operation.parentId === ancestry.parentId)
    if (existing) {
      // Event records retain every payload; the latest payload is the current material for this matter.
      const merged = { ...existing, eventIds: [...existing.eventIds, id], input: input.payload,
        depth: Math.max(existing.depth, event.depth), updatedAt: now }
      await tx.put('operation', merged.id, merged)
      operations.push(merged)
      continue
    }
    const operationId = brandString<T.AutomationOperationId>(randomUUID())
    const allowed = [rule.id, ...rule.childRuleIds].filter(value =>
      ancestry.allowedRuleIds === null || ancestry.allowedRuleIds.includes(value))
    const operation: T.AutomationOperation = {
      id: operationId, ruleId: rule.id, rule, title: rule.title, matterKey: input.matterKey, eventIds: [id], input: input.payload,
      status: blocked ? 'blocked' : 'pending', executionStatus: 'not_started', parentId: event.parentId,
      rootId: event.rootId ?? operationId, depth: event.depth, allowedRuleIds: allowed, createdAt: now, updatedAt: now,
      waitingReason: blocked ? 'The business event derivation limit was reached.' : null,
      problem: blocked ? 'derivation_limit' : null, execution: null, output: null, summary: null, attempt: 0, nextCheckAt: null,
    }
    await tx.put('operation', operation.id, operation)
    for (const childId of rule.childRuleIds) {
      if (!allowed.includes(childId)) continue
      const child = await tx.get('rule', childId)
      if (!child) throw new AutomationError('AUTOMATION_CONFIGURATION', 'A permitted child rule is unavailable.')
      await tx.setCheckpoint(`child-grant:${operation.id}:${childId}`, JSON.stringify({ revision: child.revision, action: child.action }))
    }
    operations.push(operation)
  }
  return { event, operations }
}

/**
 * Accept one completed assistant attempt and its bounded business instructions.
 * @param tx - Atomic result transaction.
 * @param operation - Frozen attempt whose executor owns this result.
 * @param result - Validated assistant result.
 * @param maxDepth - Configured business derivation limit.
 * @returns current logical work; questions and reviews keep it waiting.
 */
export async function acceptResult(
  tx: AutomationTransaction, operation: T.AutomationOperation, result: T.AutomationResult, maxDepth: number,
): Promise<T.AutomationOperation> {
  if (terminal(operation.status) || operation.status === 'cancel_pending')
    throw new AutomationError('AUTOMATION_PERMISSION_DENIED', 'This operation no longer accepts execution results.')
  if (result.outcome === 'failed' && (result.questions.length || result.rechecks.length || result.events.length))
    throw new AutomationError('AUTOMATION_INVALID_INPUT', 'A failed result may report notices, but cannot request more business work.')
  const now = new Date().toISOString()
  const rejected: string[] = []
  for (const question of result.questions) {
    const id = brandString<T.AutomationQuestionId>(identity(operation.id, question.key))
    const previous = await tx.get('question', id)
    if (previous?.status === 'open' && (previous.prompt !== question.prompt || !deepEqualJson(previous.choices, question.choices)))
      throw new AutomationError('AUTOMATION_REQUEST_CONFLICT', 'An open question key already has different wording or choices.')
    if (previous?.status === 'open') continue
    await tx.put('question', id, { ...question, id, operationId: operation.id, revision: (previous?.revision ?? 0) + 1,
      status: 'open', answer: null, createdAt: now })
  }
  const openQuestions = (await tx.all('question')).filter(value => value.operationId === operation.id && value.status === 'open')
  for (const recheck of result.rechecks) {
    if (openQuestions.length) { rejected.push(`recheck:${recheck.key}:waiting_answer`); continue }
    const id = identity(operation.id, recheck.key)
    await tx.put('recheck', id, { ...recheck, id, operationId: operation.id, status: 'pending' })
  }
  if (openQuestions.length) for (const recheck of await tx.all('recheck'))
    if (recheck.operationId === operation.id && recheck.status === 'pending')
      await tx.put('recheck', recheck.id, { ...recheck, status: 'cancelled' })
  for (const event of result.events) {
    if (!operation.rule.derivedEventTypes.some(pattern => matches(pattern, event.type))) {
      rejected.push(`event:${event.id}:not_authorized`)
      continue
    }
    try {
      await admitEvent(tx, { ...event, source: `automation:${operation.ruleId}` }, maxDepth, {
        depth: operation.depth + 1, parentId: operation.id, rootId: operation.rootId,
        allowedRuleIds: operation.allowedRuleIds.filter(id => operation.rule.childRuleIds.includes(id)),
      })
    } catch (error) {
      if (!(error instanceof AutomationError) || error.code !== 'AUTOMATION_REQUEST_CONFLICT') throw error
      rejected.push(`event:${event.id}:identity_conflict`)
    }
  }
  for (const notice of result.notices)
    await tx.setCheckpoint(`notice:${identity(operation.id, String(operation.attempt), notice.key)}`, JSON.stringify({
      ...notice, operationId: operation.id, connectionIds: operation.rule.notificationConnectionIds,
    }))
  const rechecks = (await tx.all('recheck')).filter(value => value.operationId === operation.id && value.status === 'pending')
  const status: T.AutomationStatus = result.outcome === 'failed' ? 'failed' : openQuestions.length ? 'waiting_answer'
    : rechecks.length ? 'waiting_recheck' : 'completed'
  if (status === 'completed') validateOutput(operation.rule.outputSchema, result.output)
  const updated: T.AutomationOperation = { ...operation, status, executionStatus: 'settled', output: result.output, summary: result.summary,
    waitingReason: status === 'waiting_answer' ? 'Waiting for a business answer.' : status === 'waiting_recheck' ? 'Waiting for the scheduled review.' : null,
    nextCheckAt: rechecks.map(value => value.at).sort()[0] ?? null,
    problem: rejected.length ? rejected.join('\n') : null, updatedAt: now }
  await tx.put('operation', operation.id, updated)
  return updated
}
