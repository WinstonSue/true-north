/**
 * Durable business automation owns admission and waiting; providers own execution.
 */
import { EventEmitter, on } from 'node:events'
import { Context, Service } from '@deepseek-ai/cordis'
import schema from '@deepseek-ai/schemastery'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { z } from 'zod'
import type { MessageId } from '@deepseek-ai/dsh-llm'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import { AutomationDatabase, type AutomationTransaction } from './database.ts'
import { AutomationError } from './error.ts'
import { acceptResult, admitEvent, identity, terminal, validateOutput, validateRuleSchema } from './operations.ts'
import * as S from './schemas.ts'
import type * as T from './types.ts'
import { registerAutomationAdapters } from './adapters.ts'
import { automationInputProjection, type AutomationInputAttempt, type AutomationInputState } from './projection.ts'

export type * from './types.ts'
export { AutomationError } from './error.ts'

/**
 * Deployment-owned storage, polling and complete input/output limits.
 */
export interface Config {
  /** Absolute path to this product's separate automation database. */
  databasePath: string
  /** Greatest inherited business-event depth that may start work. */
  maxDepth: number
  /** Recent settled records per native page and maximum explicit replay size. */
  pageSize: number
  /** Maximum UTF-8 bytes in the complete normalized request or assistant result. */
  maxInputBytes: number
  /** Maximum total questions, notices, reviews and derived events in one result. */
  maxResultItems: number
  /** Delay between short execution observations and persisted review checks. */
  pollIntervalMs: number
  /** Opt-in exact path on the existing host Web server for authenticated events. */
  ingressPath: string
  /** Existing credential reference for ingress and scoped reply-link signatures. */
  ingressSecretRef: string
  /** Authenticated event source assigned to every HTTP-ingress event. */
  ingressSource: string
  /** Public product URL used to construct question-scoped answer links. */
  publicUrl: string
  /** Validity duration of a newly generated business-answer link. */
  replyLifetimeMs: number
  /** Delay before retrying failed business-notification admission. */
  notificationRetryDelayMs: number
}
declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Durable personal business rules and project request references. */
    trueNorthAutomation: TrueNorthAutomation
    /** Cordis-owned per-file serializer for domains sharing one SQLite database. */
    trueNorthSqliteLock: { serialize<T>(databasePath: string, work: () => Promise<T>): Promise<T> }
  }
}

/**
 * All external calls happen after committed admission and outside the SQLite writer.
 */
export class TrueNorthAutomation extends TypertRemoteService {
  static inject = ['sessionProjections']
  static Config: schema<Config> = schema.object({
    databasePath: schema.string().required(), maxDepth: schema.number().min(0).step(1).default(8),
    pageSize: schema.number().min(1).step(1).default(100), maxInputBytes: schema.number().min(1024).step(1).default(262144),
    maxResultItems: schema.number().min(1).step(1).default(100), pollIntervalMs: schema.number().min(1).step(1).default(2000),
    ingressPath: schema.string().default(''), ingressSecretRef: schema.string().role('credential-ref').default(''),
    ingressSource: schema.string().default('http'), publicUrl: schema.string().default(''),
    replyLifetimeMs: schema.number().min(1).step(1).default(604800000),
    notificationRetryDelayMs: schema.number().min(1).step(1).default(30000),
  })
  private readonly db: AutomationDatabase
  private readonly lifetime = new AbortController()
  private readonly changes = new EventEmitter()
  private readonly executors = new Map<T.AutomationAction['kind'], { provider: T.AutomationExecutor; lifetime: AbortController; active: Set<Promise<void>> }>()
  private readonly active = new Map<T.AutomationOperationId, Promise<void>>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private driveTask: Promise<void> | undefined
  private requested = false
  private problem: string | null = null
  private replyLinkProvider: { create: (question: T.AutomationQuestion) => Promise<string>; active: Set<Promise<string>> } | undefined
  private readonly sourceCursors = new Map<string, { head: () => Promise<string>; active: Set<Promise<string>> }>()
  private inputProjection: ProjectionHandle<AutomationInputState> | undefined
  private opening: Promise<void> | undefined
  private shutdownTask: Promise<void> | undefined

  /**
   * Bind validated policy and resources to their owning lifecycle.
   * @param ctx - Owner of database, provider registrations and admitted work.
   * @param config - Validated deployment policy.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'trueNorthAutomation')
    this.changes.setMaxListeners(0)
    this.db = new AutomationDatabase(config.databasePath, (work) => {
      const lock = this.ctx.get('trueNorthSqliteLock')
      return lock ? lock.serialize(config.databasePath, work) : work()
    })
    ctx.effect(() => () => this.shutdown(), 'automation: stop, drain accepted execution and close storage')
  }

  /**
   * Open validated records and prepare Session authority before attaching optional capabilities.
   */
  async [Service.init](): Promise<void> {
    this.opening = this.db.open()
    await this.opening
    this.lifetime.signal.throwIfAborted()
    this.inputProjection = await this.ctx.sessionProjections.register(automationInputProjection)
    this.lifetime.signal.throwIfAborted()
    registerAutomationAdapters(this.ctx, this, this.config)
    this.wake()
  }

  private shutdown(): Promise<void> {
    return this.shutdownTask ??= (async () => {
      this.lifetime.abort()
      if (this.timer) clearTimeout(this.timer)
      for (const entry of this.executors.values()) entry.lifetime.abort()
      try {
        await Promise.allSettled([...(this.opening ? [this.opening] : []),
          ...(this.driveTask ? [this.driveTask] : []), ...this.active.values()])
        await this.inputProjection?.dispose()
      } finally {
        this.changes.removeAllListeners()
        await this.db.close()
      }
    })()
  }

  /**
   * Check whether the latest identified automation input reached durable Session admission.
   * @param session - Prepared execution Session.
   * @param messageId - Reserved input identity from the current execution reference.
   * @returns Whether this exact automation input was admitted.
   */
  inputAdmitted(session: Session, messageId: MessageId): boolean {
    return this.sessionInputState(session).lastAutomationInput?.messageId === messageId
  }

  /**
   * Read the automation input authorizing the current turn, excluding later steering or wakes.
   * @param session - Prepared execution Session.
   * @returns The current admitted attempt, or null outside its unsteered turn.
   */
  activeAttemptOf(session: Session): AutomationInputAttempt | null {
    return this.sessionInputState(session).activeAttempt
  }

  private sessionInputState(session: Session): AutomationInputState {
    if (!this.inputProjection) throw new AutomationError('AUTOMATION_CONFIGURATION', 'Session authority is not available before automation initialization.')
    return this.inputProjection.stateOf(session)
  }

  private bounded(value: object): void {
    if (Buffer.byteLength(JSON.stringify(value), 'utf8') > this.config.maxInputBytes)
      throw new AutomationError('AUTOMATION_INVALID_INPUT', 'The complete request exceeds the configured byte limit.')
  }
  private async mutate<R>(work: (tx: AutomationTransaction) => Promise<R>): Promise<R> {
    this.lifetime.signal.throwIfAborted()
    const result = await this.db.transaction(work)
    this.changes.emit('changed')
    this.wake()
    return result
  }

  /**
   * Read native-page history while retaining every unfinished record.
   * @returns bounded committed records for native automation pages.
   */
  @Remote
  snapshot(): Promise<T.AutomationSnapshot> {
    return this.db.transaction(async tx => ({
      rules: await tx.all('rule'), connections: await tx.all('connection'),
      events: (await tx.all('event')).slice(-this.config.pageSize).reverse(),
      operations: (await tx.all('operation')).filter((value, index, all) => !terminal(value.status) || index >= all.length - this.config.pageSize).reverse(),
      questions: (await tx.all('question')).filter((value, index, all) => value.status === 'open' || index >= all.length - this.config.pageSize).reverse(),
      rechecks: (await tx.all('recheck')).filter((value, index, all) => value.status === 'pending' || index >= all.length - this.config.pageSize).reverse(), problem: this.problem,
    }))
  }
  /**
   * Read all source-owned notification candidates independently of native page retention.
   * @returns Committed operations, questions and destinations for recoverable delivery.
   */
  notificationStates(): Promise<Pick<T.AutomationSnapshot, 'operations' | 'questions' | 'connections'>> {
    return this.db.transaction(async tx => ({ operations: await tx.all('operation'),
      questions: await tx.all('question'), connections: await tx.all('connection') }))
  }
  /**
   * Observe committed native-page state until cancellation.
   * @param signal - Client observation lifetime.
   * @returns initial and subsequent committed snapshots.
   */
  @Remote({ mode: 'stream' })
  async *watch(signal: AbortSignal): AsyncIterable<T.AutomationSnapshot> {
    const combined = AbortSignal.any([signal, this.lifetime.signal])
    const changes = on(this.changes, 'changed', { signal: combined })
    try { yield await this.snapshot(); for await (const [] of changes) yield await this.snapshot() }
    catch (error) { if (!combined.aborted) throw error }
    finally { await changes.return?.() }
  }
  /**
   * Read one retained logical operation.
   * @param id - Exact operation identity.
   * @returns the retained record or absence.
   */
  @Remote
  operation(id: T.AutomationOperationId): Promise<T.AutomationOperation | null> {
    return this.db.transaction(tx => tx.get('operation', S.parseInput(S.operationId, id)))
  }
  /**
   * Read one revision-bound business question.
   * @param id - Exact business question.
   * @returns Its committed revision or absence.
   */
  question(id: T.AutomationQuestionId): Promise<T.AutomationQuestion | null> {
    return this.db.transaction(tx => tx.get('question', S.parseInput(S.questionId, id)))
  }
  /**
   * Register a question-scoped link provider until its admitted calls drain.
   * @param callback - Lifecycle-owned question-scoped reply-link generator.
   * @returns Registration disposer.
   */
  registerReplyLink(callback: (question: T.AutomationQuestion) => Promise<string>): () => Promise<void> {
    if (this.replyLinkProvider) throw new AutomationError('AUTOMATION_CONFIGURATION', 'A business reply-link provider is already registered.')
    const registration = { create: callback, active: new Set<Promise<string>>() }
    this.replyLinkProvider = registration
    return async () => {
      if (this.replyLinkProvider === registration) this.replyLinkProvider = undefined
      await Promise.allSettled([...registration.active])
    }
  }
  /**
   * Create a reply link only for the current open question revision.
   * @param question - Committed question selected for notification.
   * @returns An authorized link, or null without an open matching question or provider.
   */
  async replyLink(question: T.AutomationQuestion): Promise<string | null> {
    const current = await this.question(question.id), provider = this.replyLinkProvider
    if (!provider || !current || current.status !== 'open' || current.revision !== question.revision) return null
    const call = Promise.resolve().then(() => provider.create(current))
    provider.active.add(call)
    try { return await call }
    finally { provider.active.delete(call) }
  }
  /**
   * Register a durable source head reader until admitted reads drain.
   * @param source - Durable event source.
   * @param head - Current committed source cursor.
   * @returns Registration disposer.
   */
  registerSourceCursor(source: string, head: () => Promise<string>): () => Promise<void> {
    if (this.sourceCursors.has(source)) throw new AutomationError('AUTOMATION_CONFIGURATION', 'The source cursor is already registered.')
    const registration = { head, active: new Set<Promise<string>>() }
    this.sourceCursors.set(source, registration)
    return async () => {
      if (this.sourceCursors.get(source) === registration) this.sourceCursors.delete(source)
      await Promise.allSettled([...registration.active])
    }
  }
  private async sourceCursor(source: string, enabled: boolean): Promise<string | null> {
    if (!enabled || source !== 'business') return null
    const sourceProvider = this.sourceCursors.get(source)
    if (!sourceProvider) throw new AutomationError('AUTOMATION_CONFIGURATION', 'Connect the business event feed before enabling this rule.')
    const call = Promise.resolve().then(() => sourceProvider.head())
    sourceProvider.active.add(call)
    let cursor: string
    try { cursor = await call }
    finally { sourceProvider.active.delete(call) }
    if (this.sourceCursors.get(source) !== sourceProvider)
      throw new AutomationError('AUTOMATION_CONFIGURATION', 'The business event source was removed before rule admission.')
    if (!/^(0|[1-9]\d*)$/u.test(cursor)) throw new AutomationError('AUTOMATION_CONFIGURATION', 'The business event source returned an invalid committed cursor.')
    return cursor
  }
  /**
   * Publish a human-authored rule revision for future admissions.
   * @param request - Human-authored rule and stable save identity.
   * @returns the new frozen revision or exact replay.
   */
  @Remote
  async saveRule(request: { requestId: T.AutomationRequestId; rule: T.AutomationRuleInput }): Promise<T.AutomationRule> {
    const input = S.parseInput(z.object({ requestId: S.requestIdSchema, rule: S.ruleInputSchema }).strict(), request)
    this.bounded(input)
    validateRuleSchema(input.rule.outputSchema)
    const replay = await this.db.transaction(tx => tx.replayRequest(`rule:${input.requestId}`, input, value => S.ruleSchema.parse(value)))
    if (replay.found) return replay.value
    const cursor = await this.sourceCursor(input.rule.source, input.rule.enabled)
    return this.mutate(tx => tx.request(`rule:${input.requestId}`, input, value => S.ruleSchema.parse(value), async () => {
      const previous = await tx.get('rule', input.rule.id)
      const now = new Date().toISOString()
      const rule: T.AutomationRule = { ...input.rule, revision: (previous?.revision ?? 0) + 1,
        createdAt: previous?.createdAt ?? now, updatedAt: now,
        activatedAfter: await tx.nextEventSequence() - 1 }
      await tx.put('rule', rule.id, rule)
      if (cursor !== null) await tx.setCheckpoint(`rule-source:${rule.id}:${rule.revision}`, cursor)
      return rule
    }))
  }
  /**
   * Change future admission while retaining frozen operations.
   * @param request - Exact enable or pause request.
   * @returns a new rule revision, preserving admitted operations.
   */
  @Remote
  async setRuleEnabled(request: { requestId: T.AutomationRequestId; id: T.AutomationRuleId; enabled: boolean }): Promise<T.AutomationRule> {
    const parsed = S.parseInput(z.object({ requestId: S.requestIdSchema, id: S.ruleId, enabled: z.boolean() }).strict(), request)
    const replay = await this.db.transaction(tx => tx.replayRequest(`rule-enabled:${parsed.requestId}`, parsed, value => S.ruleSchema.parse(value)))
    if (replay.found) return replay.value
    const before = await this.db.transaction(tx => tx.get('rule', parsed.id))
    const cursor = before ? await this.sourceCursor(before.source, parsed.enabled) : null
    return this.mutate(tx => tx.request(`rule-enabled:${parsed.requestId}`, parsed, value => S.ruleSchema.parse(value), async () => {
      const old = await tx.get('rule', parsed.id)
      if (!old) throw new AutomationError('AUTOMATION_NOT_FOUND', 'The selected rule no longer exists.')
      if (before && old.revision !== before.revision)
        throw new AutomationError('AUTOMATION_REQUEST_CONFLICT', 'The rule changed while its source cursor was being read.')
      const rule = { ...old, revision: old.revision + 1, enabled: parsed.enabled, updatedAt: new Date().toISOString(),
        activatedAfter: await tx.nextEventSequence() - 1 }
      await tx.put('rule', rule.id, rule)
      if (cursor !== null) await tx.setCheckpoint(`rule-source:${rule.id}:${rule.revision}`, cursor)
      return rule
    }))
  }
  /**
   * Remove a rule without deleting its execution history.
   * @param request - Stable removal identity.
   * @returns acknowledgment; frozen operations and history remain readable.
   */
  @Remote
  removeRule(request: { requestId: T.AutomationRequestId; id: T.AutomationRuleId }): Promise<{ removed: boolean }> {
    const parsed = S.parseInput(z.object({ requestId: S.requestIdSchema, id: S.ruleId }).strict(), request)
    return this.mutate(tx => tx.request(`rule-remove:${parsed.requestId}`, parsed, value => z.object({ removed: z.boolean() }).parse(value), async () => {
      const rule = await tx.get('rule', parsed.id)
      if (!rule) return { removed: false }
      await tx.remove('rule', rule.id)
      return { removed: true }
    }))
  }
  /**
   * Durably admit authenticated events and matching logical work.
   * @param input - Authenticated, normalized event.
   * @returns durable event and any admitted logical operations.
   */
  ingest(input: T.AutomationEventInput): Promise<{ event: T.AutomationEvent; operations: T.AutomationOperation[] }> {
    const parsed = S.parseInput(S.eventInputSchema, input)
    this.bounded(parsed)
    return this.mutate(tx => admitEvent(tx, parsed, this.config.maxDepth))
  }
  /**
   * Admit a committed source fact after each rule revision activation position.
   * @param input - Committed domain fact.
   * @param cursor - Source-owned admission position.
   * @param parentId - Known causal operation.
   * @returns Exact event admission with service-owned ancestry.
   */
  ingestCommitted(
    input: T.AutomationEventInput, cursor: string, parentId?: T.AutomationOperationId,
  ): Promise<{ event: T.AutomationEvent; operations: T.AutomationOperation[] }> {
    const parsed = S.parseInput(S.eventInputSchema, input)
    this.bounded(parsed)
    if (!/^\d+$/u.test(cursor)) throw new AutomationError('AUTOMATION_INVALID_INPUT', 'The committed source cursor is invalid.')
    return this.mutate(async (tx) => {
      const parent = parentId ? await tx.get('operation', parentId) : null
      if (parentId && !parent) throw new AutomationError('AUTOMATION_NOT_FOUND', 'The causal operation is unavailable.')
      return admitEvent(tx, parsed, this.config.maxDepth, parent ? {
        depth: parent.depth + 1, parentId: parent.id, rootId: parent.rootId,
        allowedRuleIds: parent.allowedRuleIds.filter(id => parent.rule.childRuleIds.includes(id)),
      } : undefined, undefined, cursor)
    })
  }
  /**
   * Admit a derived fact within its causal operation grants.
   * @param input - Authenticated derived business fact.
   * @param parentOperationId - Durable causal operation.
   * @returns Admission confined to the parent's frozen grants and ancestry.
   */
  ingestFromOperation(
    input: T.AutomationEventInput, parentOperationId: T.AutomationOperationId,
  ): Promise<{ event: T.AutomationEvent; operations: T.AutomationOperation[] }> {
    const parsed = S.parseInput(S.eventInputSchema, input)
    this.bounded(parsed)
    return this.mutate(async (tx) => {
      const parent = await tx.get('operation', parentOperationId)
      if (!parent) throw new AutomationError('AUTOMATION_NOT_FOUND', 'The causal operation is unavailable.')
      return admitEvent(tx, parsed, this.config.maxDepth, {
        depth: parent.depth + 1, parentId: parent.id, rootId: parent.rootId,
        allowedRuleIds: parent.allowedRuleIds.filter(id => parent.rule.childRuleIds.includes(id)),
      })
    })
  }
  /**
   * Start an authorized rule, inheriting any current automation initiator.
   * @param request - Explicit run of an existing authorized rule.
   * @returns the single committed operation.
   */
  @Remote
  async start(request: {
    requestId: T.AutomationRequestId
    ruleId: T.AutomationRuleId
    payload: T.AutomationFields
    matterKey: string
  }): Promise<T.AutomationOperation> {
    const parsed = S.parseInput(z.object({ requestId: S.requestIdSchema, ruleId: S.ruleId,
      payload: z.record(z.string(), z.json()), matterKey: z.string().min(1) }).strict(), request)
    this.bounded(parsed)
    const parent = await this.initiatingOperation()
    return this.admitStart(parsed, parent?.id)
  }
  /**
   * Admit a child selected by a host-owned causal operation, confined to its frozen grants.
   * @param request - Exact child-rule request; callers cannot choose an execution target through payload.
   * @param parentOperationId - Existing parent identity supplied by the host adapter.
   * @returns One child operation retaining the parent's root and incremented depth.
   */
  async startFromOperation(request: {
    requestId: T.AutomationRequestId
    ruleId: T.AutomationRuleId
    payload: T.AutomationFields
    matterKey: string
  }, parentOperationId: T.AutomationOperationId): Promise<T.AutomationOperation> {
    const parsed = S.parseInput(z.object({ requestId: S.requestIdSchema, ruleId: S.ruleId,
      payload: z.record(z.string(), z.json()), matterKey: z.string().min(1) }).strict(), request)
    this.bounded(parsed)
    const initiator = await this.initiatingOperation()
    if (initiator && initiator.id !== parentOperationId)
      throw new AutomationError('AUTOMATION_PERMISSION_DENIED', 'The current assistant cannot replace its causal operation.')
    return this.admitStart(parsed, parentOperationId)
  }
  private async initiatingOperation(): Promise<T.AutomationOperation | null> {
    const agent = this.ctx.get('agents')?.currentInitiator()
    if (!agent) return null
    return this.db.transaction(async tx => (await tx.all('operation'))
      .find(operation => operation.execution?.sessionId === agent.session.id) ?? null)
  }
  private admitStart(request: {
    requestId: T.AutomationRequestId
    ruleId: T.AutomationRuleId
    payload: T.AutomationFields
    matterKey: string
  }, parentId?: T.AutomationOperationId): Promise<T.AutomationOperation> {
    const input = { ...request, parentId: parentId ?? null }
    return this.mutate(tx => tx.request(`start:${request.requestId}`, input, value => S.operationSchema.parse(value), async () => {
      const rule = await tx.get('rule', request.ruleId), parent = parentId ? await tx.get('operation', parentId) : null
      if (!rule || !rule.enabled) throw new AutomationError('AUTOMATION_PERMISSION_DENIED', 'Choose an enabled authorized rule.')
      if (parentId && (!parent || terminal(parent.status) || parent.status === 'cancel_pending' ||
        !parent.rule.childRuleIds.includes(rule.id) || !parent.allowedRuleIds.includes(rule.id)))
        throw new AutomationError('AUTOMATION_PERMISSION_DENIED', 'The parent operation does not authorize this child rule.')
      const admitted = await admitEvent(tx, { source: parent ? `operation:${parent.id}` : 'manual',
        id: request.requestId, type: 'manual.run', matterKey: request.matterKey, payload: request.payload }, this.config.maxDepth,
      parent ? { depth: parent.depth + 1, parentId: parent.id, rootId: parent.rootId,
        allowedRuleIds: parent.allowedRuleIds.filter(id => parent.rule.childRuleIds.includes(id)) } : undefined, rule)
      const operation = admitted.operations[0]
      if (!operation) throw new AutomationError('AUTOMATION_PERMISSION_DENIED', 'The selected rule did not admit this request.')
      return operation
    }))
  }
  /**
   * Explicitly admit historical events without resetting their ancestry.
   * @param request - Explicit historical events; replay does not happen on resume.
   * @returns retained or newly admitted operations.
   */
  @Remote
  replay(request: {
    requestId: T.AutomationRequestId
    ruleId: T.AutomationRuleId
    eventIds: T.AutomationEventId[]
  }): Promise<T.AutomationOperation[]> {
    const parsed = S.parseInput(z.object({ requestId: S.requestIdSchema, ruleId: S.ruleId,
      eventIds: z.array(S.eventId).max(this.config.pageSize) }).strict(), request)
    return this.mutate(tx => tx.request(`replay:${parsed.requestId}`, parsed, value => z.array(S.operationSchema).parse(value), async () => {
      const rule = await tx.get('rule', parsed.ruleId)
      if (!rule || !rule.enabled) throw new AutomationError('AUTOMATION_PERMISSION_DENIED', 'Choose an enabled authorized rule.')
      const operations: T.AutomationOperation[] = []
      for (const id of parsed.eventIds) {
        const event = await tx.get('event', id)
        if (!event) throw new AutomationError('AUTOMATION_NOT_FOUND', 'A selected historical event no longer exists.')
        const original = (await tx.all('operation')).find(value => value.ruleId === rule.id && value.eventIds.includes(id))
        if (original) { operations.push(original); continue }
        const value = await admitEvent(tx, { source: 'replay', id: identity(rule.id, id), type: event.type,
          matterKey: event.matterKey, payload: event.payload }, this.config.maxDepth,
        { depth: event.depth, parentId: event.parentId, rootId: event.rootId, allowedRuleIds: event.allowedRuleIds }, rule)
        operations.push(...value.operations)
      }
      return operations
    }))
  }
  /**
   * Save a version-bound business answer and release eligible continuation.
   * @param request - Version-bound business answer.
   * @returns committed logical operation, ready to continue only after all questions are answered.
   */
  @Remote
  answer(request: {
    requestId: T.AutomationRequestId
    questionId: T.AutomationQuestionId
    revision: number
    answer: string
  }): Promise<T.AutomationOperation> {
    const parsed = S.parseInput(z.object({ requestId: S.requestIdSchema, questionId: S.questionId,
      revision: z.number().int().positive(), answer: z.string().min(1) }).strict(), request)
    this.bounded(parsed)
    return this.mutate(tx => tx.request(`answer:${parsed.requestId}`, parsed, value => S.operationSchema.parse(value), async () => {
      const question = await tx.get('question', parsed.questionId)
      if (!question || question.status !== 'open' || question.revision !== parsed.revision)
        throw new AutomationError('AUTOMATION_REQUEST_CONFLICT', 'The question was already answered, replaced or closed.')
      if (question.choices.length && !question.choices.includes(parsed.answer))
        throw new AutomationError('AUTOMATION_INVALID_INPUT', 'Choose one of this question’s allowed answers.')
      const operation = await tx.get('operation', question.operationId)
      if (!operation || operation.status !== 'waiting_answer') throw new AutomationError('AUTOMATION_PERMISSION_DENIED', 'The operation is no longer waiting for this answer.')
      await tx.put('question', question.id, { ...question, status: 'answered', answer: parsed.answer })
      const waiting = (await tx.all('question')).some(value => value.operationId === operation.id && value.status === 'open')
      const updated: T.AutomationOperation = { ...operation, status: waiting ? 'waiting_answer' : 'pending', updatedAt: new Date().toISOString(), waitingReason: waiting ? operation.waitingReason : null }
      await tx.put('operation', operation.id, updated)
      return updated
    }))
  }
  /**
   * Save a keyed review appointment for unfinished work.
   * @param request - Review appointment for unfinished logical work.
   * @returns the persisted appointment.
   */
  @Remote
  recheck(request: {
    requestId: T.AutomationRequestId
    operationId: T.AutomationOperationId
    at: string
    reason: string
  }): Promise<T.AutomationRecheck> {
    const parsed = S.parseInput(z.object({ requestId: S.requestIdSchema, operationId: S.operationId,
      at: z.iso.datetime(), reason: z.string().min(1) }).strict(), request)
    return this.mutate(tx => tx.request(`recheck:${parsed.requestId}`, parsed, value => S.recheckSchema.parse(value), async () => {
      const operation = await tx.get('operation', parsed.operationId)
      if (!operation || !(operation.status === 'waiting_recheck' ||
        (operation.status === 'pending' && operation.attempt === 0 && operation.execution === null)))
        throw new AutomationError('AUTOMATION_PERMISSION_DENIED', 'Review requires an existing review appointment or work that has not started.')
      const recheck: T.AutomationRecheck = { id: identity(operation.id, 'manual'), operationId: operation.id, key: 'manual', at: parsed.at, reason: parsed.reason, status: 'pending' }
      await tx.put('recheck', recheck.id, recheck)
      await tx.put('operation', operation.id, { ...operation, status: 'waiting_recheck', nextCheckAt: recheck.at, waitingReason: recheck.reason, updatedAt: new Date().toISOString() })
      return recheck
    }))
  }
  /**
   * Stop future work and request interruption without undoing business changes.
   * Configuration failures without an accepted execution reference cancel immediately.
   * @param request - Explicit request to stop future work and request interruption.
   * @returns retained state; committed business changes remain.
   */
  @Remote
  cancel(request: { requestId: T.AutomationRequestId; operationId: T.AutomationOperationId }): Promise<T.AutomationOperation> {
    const parsed = S.parseInput(z.object({ requestId: S.requestIdSchema, operationId: S.operationId }).strict(), request)
    return this.mutate(tx => tx.request(`cancel:${parsed.requestId}`, parsed, value => S.operationSchema.parse(value), async () => {
      const operation = await tx.get('operation', parsed.operationId)
      if (!operation) throw new AutomationError('AUTOMATION_NOT_FOUND', 'The operation no longer exists.')
      if (terminal(operation.status)) return operation
      const unsubmitted = operation.execution === null && operation.executionStatus === 'configuration_blocked'
      const updated: T.AutomationOperation = { ...operation,
        status: !unsubmitted && (operation.execution !== null || operation.attempt > 0) ? 'cancel_pending' : 'cancelled',
        waitingReason: null, updatedAt: new Date().toISOString() }
      for (const question of await tx.all('question')) if (question.operationId === operation.id && question.status === 'open')
        await tx.put('question', question.id, { ...question, status: 'closed' })
      for (const review of await tx.all('recheck')) if (review.operationId === operation.id && review.status === 'pending')
        await tx.put('recheck', review.id, { ...review, status: 'cancelled' })
      await tx.put('operation', operation.id, updated)
      return updated
    }))
  }
  /**
   * Save connection metadata while keeping Webhook secrets in credentials.
   * @param request - Metadata and credential references selected by a human.
   * @returns saved connection awaiting capability checks.
   */
  @Remote
  saveConnection(request: { requestId: T.AutomationRequestId; connection: T.AutomationConnection }): Promise<T.AutomationConnection> {
    const parsed = S.parseInput(z.object({ requestId: S.requestIdSchema, connection: S.connectionSchema }).strict(), request)
    this.bounded(parsed)
    if ((parsed.connection.kind === 'codenote') !== (parsed.connection.provider === 'codenote')) throw new AutomationError('AUTOMATION_INVALID_INPUT', 'Connection kind and provider differ.')
    if (['dingtalk', 'wecom', 'slack', 'discord'].includes(parsed.connection.provider) && parsed.connection.endpoint)
      throw new AutomationError('AUTOMATION_INVALID_INPUT', 'Store the complete notification Webhook URL in the referenced credential.')
    if (parsed.connection.provider === 'feishu' && parsed.connection.endpoint) {
      let url: URL
      try { url = new URL(parsed.connection.endpoint) }
      catch (cause) { throw new AutomationError('AUTOMATION_INVALID_INPUT', 'Choose an HTTPS Feishu API origin.', { cause }) }
      if (url.protocol !== 'https:' || url.origin !== parsed.connection.endpoint || url.username || url.password)
        throw new AutomationError('AUTOMATION_INVALID_INPUT', 'Choose an HTTPS Feishu API origin without credentials, paths or query parameters.')
    }
    return this.mutate(tx => tx.request(`connection:${parsed.requestId}`, parsed, value => S.connectionSchema.parse(value), async () => {
      const value: T.AutomationConnection = { ...parsed.connection, status: parsed.connection.enabled ? 'unchecked' : 'disabled', problem: null }
      await tx.put('connection', value.id, value)
      return value
    }))
  }
  /**
   * Read detached connection metadata.
   * @param id - Configured alias.
   * @returns detached connection metadata.
   */
  connection(id: T.AutomationConnectionId): Promise<T.AutomationConnection | null> { return this.db.transaction(tx => tx.get('connection', id)) }
  /**
   * Check configured capabilities without submitting project work.
   * @param id - Enabled connection to inspect without submitting a project task.
   * @returns persisted availability.
   */
  @Remote
  async probeConnection(id: T.AutomationConnectionId): Promise<T.AutomationConnection> {
    const connection = await this.connection(id)
    if (!connection) throw new AutomationError('AUTOMATION_NOT_FOUND', 'The connection no longer exists.')
    const probe = this.probe
    let result: { available: boolean; problem: string | null }
    if (connection.enabled && probe) {
      const call = Promise.resolve().then(() => probe(connection, this.lifetime.signal))
      this.probeCalls.add(call)
      try { result = await call }
      finally { this.probeCalls.delete(call) }
    } else result = { available: false,
      problem: connection.enabled ? 'The connection provider is unavailable.' : 'The connection is disabled.' }
    return this.mutate(async (tx) => {
      const current = await tx.get('connection', id)
      if (!current || JSON.stringify(current) !== JSON.stringify(connection)) throw new AutomationError('AUTOMATION_REQUEST_CONFLICT', 'The connection changed during its capability check.')
      const value: T.AutomationConnection = { ...current,
        status: current.enabled ? result.available ? 'available' : 'unavailable' : 'disabled', problem: result.problem }
      await tx.put('connection', id, value)
      if (result.available) for (const operation of await tx.all('operation'))
        if (operation.status === 'blocked' && operation.executionStatus === 'configuration_blocked' &&
          operation.rule.action.kind === 'project' && operation.rule.action.connectionId === id)
          await tx.put('operation', operation.id, { ...operation,
            status: operation.execution ? 'waiting_external' : 'pending', problem: null, waitingReason: null })
      return value
    })
  }
  private probe: ((connection: T.AutomationConnection, signal: AbortSignal) =>
  Promise<{ available: boolean; problem: string | null }>) | undefined
  private readonly probeCalls = new Set<Promise<{ available: boolean; problem: string | null }>>()
  /**
   * Register one lifecycle-owned connection capability reader.
   * @param callback - Capability-only probe owned by the active adapter.
   * @returns disposer.
   */
  registerConnectionProbe(callback: T.AutomationConnectionProbe): () => Promise<void> {
    if (this.probe) throw new AutomationError('AUTOMATION_CONFIGURATION', 'A connection probe is already registered.')
    this.probe = callback
    return async () => {
      if (this.probe === callback) this.probe = undefined
      await Promise.allSettled([...this.probeCalls])
    }
  }
  /**
   * Register durable admission and observation for one execution category.
   * @param kind - Rule action handled by this provider.
   * @param provider - Lifecycle-owned execution adapter.
   * @returns disposer that drains admitted calls.
   */
  registerExecutor(kind: T.AutomationAction['kind'], provider: T.AutomationExecutor): () => Promise<void> {
    if (this.executors.has(kind)) throw new AutomationError('AUTOMATION_CONFIGURATION', `An executor is already registered for ${kind}.`)
    const entry = { provider, lifetime: new AbortController(), active: new Set<Promise<void>>() }
    this.executors.set(kind, entry)
    this.wake()
    return async () => {
      if (this.executors.get(kind) === entry) this.executors.delete(kind)
      entry.lifetime.abort()
      await Promise.allSettled([...entry.active])
    }
  }
  /**
   * Observe committed changes without acquiring mutation authority.
   * @param listener - Post-commit wakeup with no business authority.
   * @returns disposer.
   */
  onChanged(listener: () => void): () => void {
    const notify = (): void => { try { listener() } catch (error) { this.ctx.logger.error(error) } }
    this.changes.on('changed', notify)
    return () => { this.changes.off('changed', notify) }
  }
  /**
   * Atomically accept a structured result from its current assistant attempt.
   * @param id - Current logical operation.
   * @param sessionId - Executing assistant Session.
   * @param attempt - Frozen attempt.
   * @param input - Complete structured result.
   * @returns exact durable result receipt.
   */
  async submitResult(
    id: T.AutomationOperationId, sessionId: SessionId, attempt: number, input: T.AutomationResult,
  ): Promise<T.AutomationOperation> {
    const initiator = this.ctx.get('agents')?.currentInitiator()
    if (initiator) {
      if (initiator.session.id !== sessionId)
        throw new AutomationError('AUTOMATION_PERMISSION_DENIED', 'This assistant does not own the operation result.')
      const admitted = this.activeAttemptOf(initiator.session)
      if (admitted?.operationId !== id || admitted.attempt !== attempt)
        throw new AutomationError('AUTOMATION_PERMISSION_DENIED', 'The current assistant turn does not own this automation attempt.')
    }
    const result = S.parseInput(S.resultSchema, input)
    this.bounded(result)
    const count = [result.questions, result.notices, result.events, result.rechecks]
      .reduce((total, items) => total + items.length, 0)
    if (count > this.config.maxResultItems)
      return Promise.reject(new AutomationError('AUTOMATION_INVALID_INPUT', 'The result exceeds the configured item limit.'))
    return this.mutate(tx => tx.request(`result:${id}:${attempt}`, { sessionId, result }, value => S.operationSchema.parse(value), async () => {
      const operation = await tx.get('operation', id)
      if (!operation || operation.rule.action.kind !== 'assistant' || operation.execution?.sessionId !== sessionId || operation.attempt !== attempt)
        throw new AutomationError('AUTOMATION_PERMISSION_DENIED', 'Only the current operation’s assistant attempt may submit its result.')
      return acceptResult(tx, operation, result, this.config.maxDepth)
    }))
  }
  /**
   * Find unfinished work associated with an internal assistant.
   * @param sessionId - Current assistant.
   * @returns its unfinished logical operation when present.
   */
  currentForSession(sessionId: SessionId): Promise<T.AutomationOperation | null> {
    return this.db.transaction(async tx => (await tx.all('operation'))
      .find(value => value.execution?.sessionId === sessionId && !terminal(value.status)) ?? null)
  }
  /**
   * Read recorded business questions for assistant continuation.
   * @param id - Current operation.
   * @returns retained business questions for assistant continuation.
   */
  questionsFor(id: T.AutomationOperationId): Promise<T.AutomationQuestion[]> {
    return this.db.transaction(async tx => (await tx.all('question')).filter(value => value.operationId === id))
  }
  /**
   * Read every triggering payload retained by a coalesced operation.
   * @param id - Logical operation whose input was coalesced before admission.
   * @returns Every retained triggering event in admission order.
   */
  eventsFor(id: T.AutomationOperationId): Promise<T.AutomationEvent[]> {
    return this.db.transaction(async (tx) => {
      const operation = await tx.get('operation', id)
      if (!operation) return []
      return (await tx.all('event')).filter(event => operation.eventIds.includes(event.eventId))
    })
  }
  /**
   * Retain local execution identities before waking the assistant.
   * @param id - Current operation.
   * @param execution - Reserved local identities saved before waking the assistant.
   */
  reserveExecution(id: T.AutomationOperationId, execution: T.AutomationExecution): Promise<void> {
    return this.mutate(async (tx) => {
      const operation = await tx.get('operation', id)
      if (!operation || terminal(operation.status) || operation.status === 'cancel_pending') throw new AutomationError('AUTOMATION_PERMISSION_DENIED', 'The operation no longer admits execution.')
      await tx.put('operation', id, { ...operation, execution: S.executionSchema.parse(execution) })
    })
  }
  /**
   * Read one retained consumer checkpoint.
   * @param key - Workflow consumer checkpoint.
   * @returns last committed cursor.
   */
  checkpoint(key: string): Promise<string | null> { return this.db.transaction(tx => tx.checkpoint(key)) }
  /**
   * Advance a consumer cursor after durable event admission.
   * @param key - Workflow consumer checkpoint.
   * @param cursor - Last durably admitted feed cursor.
   */
  saveCheckpoint(key: string, cursor: string): Promise<void> { return this.db.transaction(tx => tx.setCheckpoint(key, cursor)) }
  /**
   * Read retained notification requests for downstream admission.
   * @returns pending persisted notices; adapters acknowledge only after downstream durable acceptance.
   */
  pendingNotices(): Promise<{ id: string; value: string }[]> { return this.db.transaction(tx => tx.checkpoints('notice:')) }
  /**
   * Record successful durable downstream notification admission.
   * @param id - Notice accepted by every selected destination.
   */
  acknowledgeNotice(id: string): Promise<void> { return this.db.transaction(tx => tx.setCheckpoint(id, 'delivered')) }

  private wake(): void {
    if (this.lifetime.signal.aborted) return
    this.requested = true
    if (this.driveTask) return
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined }
    this.driveTask = Promise.resolve().then(async () => {
      do { this.requested = false; await this.drive() } while (this.requestedDrive() && !this.stopping())
    }).catch((error: unknown) => { if (!this.lifetime.signal.aborted) { this.problem = String(error); this.ctx.logger.error(error); this.changes.emit('changed') } })
      .finally(() => {
        this.driveTask = undefined
        if (!this.lifetime.signal.aborted) this.timer = setTimeout(() => {
          this.timer = undefined
          this.wake()
        }, this.config.pollIntervalMs)
      })
  }
  private requestedDrive(): boolean { return this.requested }
  private stopping(): boolean { return this.lifetime.signal.aborted }
  private async drive(): Promise<void> {
    const changed = await this.db.transaction(async (tx) => {
      let changed = false
      for (const operation of await tx.all('operation'))
        if (operation.status === 'cancel_pending' && operation.execution === null &&
          operation.executionStatus === 'configuration_blocked') {
          await tx.put('operation', operation.id, { ...operation, status: 'cancelled',
            waitingReason: null, updatedAt: new Date().toISOString() })
          changed = true
        }
      for (const review of await tx.all('recheck')) if (review.status === 'pending' && Date.parse(review.at) <= Date.now()) {
        const operation = await tx.get('operation', review.operationId)
        await tx.put('recheck', review.id, { ...review, status: 'fired' })
        if (operation?.status === 'waiting_recheck') {
          await tx.put('operation', operation.id, { ...operation, status: 'pending', waitingReason: null, nextCheckAt: null })
          changed = true
        }
      }
      return changed
    })
    if (changed) this.changes.emit('changed')
    const operations = await this.db.transaction(tx => tx.all('operation'))
    for (const operation of operations) {
      if (!(['pending', 'running', 'waiting_external'].includes(operation.status) ||
        (operation.status === 'cancel_pending' && operation.execution !== null) ||
        (operation.status === 'result_unknown' && operation.execution !== null)) || this.active.has(operation.id)) continue
      const entry = this.executors.get(operation.rule.action.kind)
      if (!entry) continue
      const signal = AbortSignal.any([this.lifetime.signal, entry.lifetime.signal])
      const call = this.execute(operation, entry.provider, signal).catch((error: unknown) => {
        if (!signal.aborted) this.ctx.logger.error(error)
      }).finally(() => { this.active.delete(operation.id); entry.active.delete(call) })
      this.active.set(operation.id, call)
      entry.active.add(call)
    }
  }
  private async execute(original: T.AutomationOperation, executor: T.AutomationExecutor, signal: AbortSignal): Promise<void> {
    let operation = original
    try {
      if (operation.status !== 'cancel_pending' && (operation.status === 'pending' || !operation.execution)) {
        const admitted = await this.db.transaction(async (tx) => {
          const current = await tx.get('operation', operation.id)
          if (!current || terminal(current.status) || current.status === 'cancel_pending' || signal.aborted) return null
          const running: T.AutomationOperation = { ...current, status: 'running', executionStatus: 'starting', attempt: current.status === 'pending' ? current.attempt + 1 : current.attempt, updatedAt: new Date().toISOString(), problem: null }
          await tx.put('operation', running.id, running)
          return running
        })
        if (!admitted) return
        operation = admitted
        signal.throwIfAborted()
        const execution = await executor.submit(operation, signal)
        await this.db.transaction(async (tx) => {
          const current = await tx.get('operation', operation.id)
          if (!current || terminal(current.status)) return
          await tx.put('operation', current.id, { ...current, execution, executionStatus: 'running' })
        })
        this.changes.emit('changed')
      }
      const current = await this.operation(operation.id)
      if (!current) return
      operation = current
      if (!isActiveExecutionStatus(operation.status)) return
      signal.throwIfAborted()
      if (operation.status === 'cancel_pending') {
        if (!operation.execution) return
        if (executor.cancel) await executor.cancel(operation, signal)
      }
      const observed = await executor.observe(operation, signal)
      signal.throwIfAborted()
      await this.settleObservedOperation(operation, observed, signal)
      this.changes.emit('changed')
    } catch (error) {
      if (signal.aborted) return
      await this.settleFailedOperation(operation, error)
      this.changes.emit('changed')
    }
  }

  private async settleObservedOperation(
    operation: T.AutomationOperation,
    observed: Awaited<ReturnType<T.AutomationExecutor['observe']>>,
    signal: AbortSignal,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const current = await tx.get('operation', operation.id)
      if (!current || signal.aborted || current.attempt !== operation.attempt) return
      if (!isActiveExecutionStatus(current.status)) return
      const now = new Date().toISOString()
      if (observed.status === 'completed') {
        this.bounded(observed)
        validateOutput(current.rule.outputSchema, observed.output)
        const waitingReason = current.status === 'cancel_pending'
          ? 'Execution finished before cancellation was confirmed.'
          : null
        await tx.put('operation', current.id, {
          ...current,
          status: 'completed',
          output: observed.output,
          summary: observed.summary,
          executionStatus: 'completed',
          waitingReason,
          updatedAt: now,
        })
        return
      }
      if (observed.status === 'pending') {
        if (current.status === 'cancel_pending') return
        const nextStatus = current.rule.action.kind === 'assistant' ? 'running' : 'waiting_external'
        await tx.put('operation', current.id, {
          ...current,
          status: nextStatus,
          waitingReason: observed.reason ?? null,
        })
        return
      }
      const nextStatus = observed.status === 'unknown'
        ? (current.status === 'cancel_pending' ? 'cancel_pending' : 'result_unknown')
        : observed.status
      await tx.put('operation', current.id, {
        ...current,
        status: nextStatus,
        executionStatus: observed.status,
        problem: observed.reason,
        updatedAt: now,
      })
    })
  }

  private async settleFailedOperation(operation: T.AutomationOperation, error: unknown): Promise<void> {
    const isConfigBlocked = error instanceof AutomationError && error.code === 'AUTOMATION_CONFIGURATION'
    const problem = error instanceof Error ? error.message : String(error)
    await this.db.transaction(async (tx) => {
      const current = await tx.get('operation', operation.id)
      if (!current || current.attempt !== operation.attempt || !isActiveExecutionStatus(current.status)) return
      const nextStatus = current.status === 'cancel_pending'
        ? 'cancel_pending'
        : isConfigBlocked
          ? 'blocked'
          : 'result_unknown'
      await tx.put('operation', current.id, {
        ...current,
        status: nextStatus,
        executionStatus: isConfigBlocked ? 'configuration_blocked' : 'unknown',
        problem,
        updatedAt: new Date().toISOString(),
      })
    })
  }
}

function isActiveExecutionStatus(status: T.AutomationOperation['status']): boolean {
  return !terminal(status)
    && status !== 'pending'
    && status !== 'waiting_answer'
    && status !== 'waiting_recheck'
}
export default TrueNorthAutomation
