/** Durable event delivery and lifecycle ownership for business workflow execution. */
import { randomUUID } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import { assertNever, deepEqualJson, snapshotJsonValue } from '@deepseek-ai/dsh-util-values'
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import { WorkflowAttempts } from './attempts.ts'
import { WorkflowDefinitions } from './definitions.ts'
import { WorkflowRegistry } from './registry.ts'
import { WorkflowDatabase, nodeRowKey, versionRowKey, type WorkflowTransaction } from './store.ts'
import { WorkflowInstances } from './instances.ts'
import { WorkflowCompositions } from './compositions.ts'
import { WorkflowOwnedAssociations } from './associations.ts'
import { WorkflowExternals } from './externals.ts'
import type * as T from './types.ts'
import { hashWorkflowValue } from './identity.ts'

/** Deployment-owned delivery and user-diagnostic bounds. */
export interface WorkflowRuntimeConfig {
  databasePath: string
  eventBatchSize: number
  maxEventAttempts: number
  diagnosticTextChars: number
  diagnosticArrayItems: number
}

/** One native plugin instance owns its SQLite file, providers and asynchronous work. */
export class WorkflowRuntime {
  /** Short transaction owner; provider code never executes inside its writer. */
  readonly db: WorkflowDatabase
  /** Reversible code-owned business capabilities. */
  readonly registry: WorkflowRegistry
  /** Draft, publication and association operations. */
  readonly definitions: WorkflowDefinitions
  /** Exact-input command admission and durable receipts. */
  readonly attempts: WorkflowAttempts
  /** Frozen-plan scheduling, human confirmation and compensation. */
  readonly instances: WorkflowInstances
  /** Durable external operations advance independently of synchronous business steps. */
  readonly externals: WorkflowExternals
  /** One-off intent references existing external suggestions without executing them. */
  readonly compositions: WorkflowCompositions
  /** Private atomic association receipts and their native plan-owned inverses. */
  readonly ownedAssociations: WorkflowOwnedAssociations
  /** Lifetime shared by admitted commands and observers. */
  readonly lifetime = new AbortController()
  private readonly operations = new Set<Promise<unknown>>()
  private background: Promise<void> | undefined
  private recoveryRequested = false
  private lastRecoveryProblem: string | null = null

  constructor(
    readonly config: WorkflowRuntimeConfig,
    private readonly changed: () => void,
    private readonly report: (error: unknown) => void,
    serialize?: <T>(work: () => Promise<T>) => Promise<T>,
  ) {
    this.db = new WorkflowDatabase(config.databasePath, changed, serialize)
    this.registry = new WorkflowRegistry(report)
    this.definitions = new WorkflowDefinitions(this.db, this.registry)
    this.attempts = new WorkflowAttempts(
      this.db,
      this.registry,
      {
        enqueue: (tx, event) => this.enqueueEvent(tx, event),
        schedule: () => {
          this.schedule()
        },
      },
      this.lifetime.signal,
      report,
    )
    this.instances = new WorkflowInstances(this)
    this.externals = new WorkflowExternals(this, report)
    this.compositions = new WorkflowCompositions(this.db, this.registry, this.lifetime.signal)
    this.ownedAssociations = new WorkflowOwnedAssociations(this.db, this.registry, this.lifetime.signal)
  }

  private stopping(): boolean {
    return this.lifetime.signal.aborted
  }
  private recoveryPending(): boolean {
    return this.recoveryRequested
  }

  /** Initialize and validate fresh or supported stored workflow records. */
  async open(): Promise<void> {
    try {
      await this.db.open()
    } catch (error) {
      if (remoteErrorOf(error)) throw error
      throw new RemoteError('business-workflow/storage', 'Workflow storage could not be opened', {}, { cause: error })
    }
  }

  /**
   * Admit one operation and retain it until shutdown can drain it.
   * @param work - One admitted workflow operation.
   * @returns its settlement; shutdown drains every admitted operation.
   */
  run<Value>(work: () => Promise<Value>): Promise<Value> {
    if (this.stopping())
      return Promise.reject(new RemoteError('business-workflow/closed', 'Business workflows are stopping', {}))
    const operation = Promise.resolve().then(work)
    this.operations.add(operation)
    void operation.then(
      () => this.operations.delete(operation),
      () => this.operations.delete(operation),
    )
    return operation
  }

  /**
   * Register an instance-owned business provider.
   * @param provider - One plugin's contributions.
   * @returns a disposer that removes admission and drains its active handlers.
   */
  register(provider: T.WorkflowProvider): () => Promise<void> {
    if (this.stopping()) throw new RemoteError('business-workflow/closed', 'Business workflows are stopping', {})
    const dispose = this.registry.register(provider)
    this.changed()
    this.schedule()
    return async () => {
      const draining = dispose()
      this.changed()
      await draining
    }
  }

  /** Coalesce recovery after registration or event admission; all failures reach the owning service logger. */
  schedule(): void {
    if (this.stopping()) return
    this.recoveryRequested = true
    if (this.background) return
    const operation = this.run(async () => {
      do {
        this.recoveryRequested = false
        await this.recoverWork()
      } while (this.recoveryPending() && !this.stopping())
    })
    this.background = operation
    void operation.then(
      () => {
        this.background = undefined
        if (this.lastRecoveryProblem !== null) {
          this.lastRecoveryProblem = null
          this.changed()
        }
      },
      (error: unknown) => {
        this.background = undefined
        this.lastRecoveryProblem = error instanceof Error ? error.message : String(error)
        this.report(error)
        this.changed()
      },
    )
  }

  /** Retry pending event delivery and resumable plan states with their original identities. */
  async recover(): Promise<void> {
    await this.run(async () => {
      if (this.background) await this.background
      await this.recoverWork()
      if (this.lastRecoveryProblem !== null) {
        this.lastRecoveryProblem = null
        this.changed()
      }
    })
  }

  private async recoverWork(): Promise<void> {
    await this.definitions.importTemplates()
    await this.drainEvents()
    const plans = await this.db.transaction(tx => tx.all('plan'))
    for (const plan of plans) {
      if (this.stopping()) return
      if (
        plan.rollbackStartedAt &&
        !plan.rollbackCompletedAt &&
        ['rolling_back', 'result_unknown', 'blocked_plugin'].includes(plan.status)
      ) {
        await this.instances.rollback(plan.id, true)
        continue
      }
      switch (plan.status) {
        case 'running':
        case 'awaiting_interaction':
        case 'waiting_external':
        case 'blocked_plugin':
        case 'result_unknown':
        case 'partial':
        case 'conflict':
          await this.instances.recover(plan.id)
          break
        case 'rolling_back':
          await this.instances.rollback(plan.id, true)
          break
        case 'completed':
        case 'cancelled':
        case 'rolled_back':
          break
        default:
          assertNever(plan.status)
      }
    }
  }

  /**
   * Admit an immutable event with delivery work in one transaction.
   * @param input - Explicit event identity, owner scopes and JSON payload.
   * @returns its first committed event, including on duplicate delivery.
   */
  async emit(input: T.WorkflowEventInput): Promise<T.WorkflowDomainEvent> {
    const value = await this.run(() => this.db.transaction(tx => this.enqueueEvent(tx, input)))
    this.schedule()
    return value
  }

  /**
   * Commit one exact scheduled invocation before admitting business execution.
   * @param input - Scheduler-owned identity and immutable published selection.
   * @returns The original plan on an exact retry, or the newly committed plan.
   */
  async startScheduled(input: T.WorkflowScheduledStart): Promise<T.WorkflowPlan> {
    const plan = await this.run(() => this.db.transaction(async (tx) => {
      const id = brandString<T.WorkflowPlanId>(`schedule-${hashWorkflowValue([input.taskId, input.occurrenceId])}`)
      const origin: T.WorkflowPlanOrigin = { kind: 'schedule', taskId: input.taskId, occurrenceId: input.occurrenceId,
        scheduledAt: input.scheduledAt, definitionId: input.definitionId, definitionVersion: input.definitionVersion }
      const previous = await tx.get('plan', id)
      if (previous) {
        if (!deepEqualJson(previous.origin, origin))
          throw new RemoteError('business-workflow/invalid-input', 'Scheduled invocation identity has different content', { issues: ['occurrenceId'] })
        return previous
      }
      const version = await tx.get('version', versionRowKey(input.definitionId, input.definitionVersion))
      if (!version || version.graph.start.eventContributionId !== 'schedule.due')
        throw new RemoteError('business-workflow/invalid-input', 'Choose a published workflow with a time trigger', { issues: ['definitionVersion'] })
      const value: T.WorkflowPlan = {
        id, revision: 1, origin, status: 'running', graph: version.graph, pins: version.pins,
        eventPayload: { taskId: input.taskId, occurrenceId: input.occurrenceId, scheduledAt: input.scheduledAt },
        startedAt: new Date().toISOString(), completedAt: null, rollbackStartedAt: null,
        rollbackCompletedAt: null, sourceDetachedAt: null,
      }
      await tx.put('plan', id, value)
      for (const node of value.graph.nodes) await tx.put('node', nodeRowKey(id, node.key), {
        planId: id, nodeKey: node.key, status: 'pending', input: null, output: null,
        resource: null, lastResult: null, outputIssues: [], compensationInput: null,
      })
      return value
    }))
    this.schedule()
    return plan
  }

  /**
   * Freeze a published graph and all node state for one exact business-automation request.
   * @param input - Stable request, owning operation and schema-checked start payload.
   * @returns Its original plan after a lost response, or a newly committed plan before execution starts.
   */
  async startPublished(input: T.WorkflowPublishedStart): Promise<T.WorkflowPlan> {
    const plan = await this.run(() => this.db.transaction(async (tx) => {
      const id = brandString<T.WorkflowPlanId>(`automation-${hashWorkflowValue(input.requestId)}`)
      const origin: T.WorkflowPlanOrigin = { kind: 'automation', requestId: input.requestId,
        operationId: input.source.operationId, definitionId: input.definitionId, definitionVersion: input.definitionVersion }
      const previous = await tx.get('plan', id)
      if (previous) {
        if (!deepEqualJson(previous.origin, origin) || !deepEqualJson(previous.eventPayload, input.payload))
          throw new RemoteError('business-workflow/invalid-input', 'Automation request identity has different content', { issues: ['requestId'] })
        return previous
      }
      const version = await tx.get('version', versionRowKey(input.definitionId, input.definitionVersion))
      if (!version)
        throw new RemoteError('business-workflow/invalid-input', 'Choose a published workflow version', { issues: ['definitionVersion'] })
      const event = version.pins.events[version.graph.start.eventContributionId]
      const issues = event ? this.registry.validate(event.payloadSchema, input.payload) : ['Missing pinned start-event schema']
      if (issues.length)
        throw new RemoteError('business-workflow/invalid-input', 'The automation input does not match the published start event', { issues })
      const value: T.WorkflowPlan = {
        id, revision: 1, origin, status: 'running', graph: version.graph, pins: version.pins, eventPayload: input.payload,
        startedAt: new Date().toISOString(), completedAt: null, rollbackStartedAt: null,
        rollbackCompletedAt: null, sourceDetachedAt: null,
      }
      await tx.put('plan', id, value)
      for (const node of value.graph.nodes) await tx.put('node', nodeRowKey(id, node.key), {
        planId: id, nodeKey: node.key, status: 'pending', input: null, output: null,
        resource: null, lastResult: null, outputIssues: [], compensationInput: null,
      })
      return value
    }))
    this.schedule()
    return plan
  }

  /**
   * Admit an immutable event inside an existing short transaction.
   * @param tx - Existing short transaction.
   * @param input - Exact event fields.
   * @returns its immutable admitted value.
   */
  async enqueueEvent(tx: WorkflowTransaction, input: T.WorkflowEventInput): Promise<T.WorkflowDomainEvent> {
    const payload = snapshotJsonValue(input.payload)
    if (!payload)
      throw new RemoteError('business-workflow/invalid-input', 'Workflow event payload must be lossless JSON', {
        issues: ['payload'],
      })
    const previous = await tx.get('event', input.id)
    const immutable = {
      type: input.type,
      payload,
      source: input.source ?? null,
      owners: input.owners,
      causationId: input.causationId ?? null,
      correlationId: input.correlationId ?? null,
    }
    if (previous) {
      const { id: _id, occurredAt: _time, ...fields } = previous
      if (
        !deepEqualJson(fields, immutable) ||
        (input.occurredAt !== undefined && input.occurredAt !== previous.occurredAt)
      )
        throw new RemoteError(
          'business-workflow/invalid-input',
          'A workflow event identity was reused with different content',
          { issues: ['eventId'] },
        )
      return previous
    }
    const spec = this.registry.snapshot().events[input.type]
    const issues = spec ? this.registry.validate(spec.payloadSchema, payload) : ['Choose a registered domain event']
    if (issues.length)
      throw new RemoteError('business-workflow/invalid-input', 'Review the domain event payload', { issues })
    const event: T.WorkflowDomainEvent = {
      id: input.id,
      ...immutable,
      occurredAt: input.occurredAt ?? new Date().toISOString(),
    }
    await tx.put('event', event.id, event)
    await tx.put('delivery', event.id, { eventId: event.id, attempts: 0, status: 'pending', message: '' })
    return event
  }

  private async drainEvents(): Promise<void> {
    for (;;) {
      if (this.stopping()) return
      const batch = await this.db.transaction(async tx =>
        (await tx.all('delivery')).filter(row => row.status === 'pending').slice(0, this.config.eventBatchSize),
      )
      if (!batch.length) return
      for (const delivery of batch) {
        if (this.stopping()) return
        try {
          const plan = await this.materializeEvent(delivery.eventId)
          if (plan) await this.instances.drive(plan.id)
        } catch (error) {
          this.report(error)
          await this.db.transaction(async (tx) => {
            const current = await tx.get('delivery', delivery.eventId)
            if (!current || current.status !== 'pending') return
            const attempts = current.attempts + 1
            await tx.put('delivery', current.eventId, {
              ...current,
              attempts,
              status: attempts >= this.config.maxEventAttempts ? 'failed' : 'pending',
              message: error instanceof Error ? error.message : String(error),
            })
          })
        }
      }
    }
  }

  private async materializeEvent(eventId: T.WorkflowEventId): Promise<T.WorkflowPlan | null> {
    return this.db.transaction(async (tx) => {
      const event = await tx.get('event', eventId)
      const delivery = await tx.get('delivery', eventId)
      if (!event || !delivery || delivery.status !== 'pending') return null
      const associations = await tx.all('association')
      let association: T.WorkflowAssociation | undefined
      for (const owner of event.owners) {
        association = associations.find(row => deepEqualJson(row.owner, owner))
        if (association) break
      }
      const definition = association?.enabled ? await tx.get('definition', association.definitionId) : null
      const versionNumber =
        association?.versionPolicy === 'pinned' ? association.pinnedVersion : definition?.currentVersion
      const version =
        definition && versionNumber ? await tx.get('version', versionRowKey(definition.id, versionNumber)) : null
      let plan: T.WorkflowPlan | null = null
      if (association && version && version.graph.start.eventContributionId === event.type) {
        plan =
          (await tx.all('plan')).find(
            row =>
              row.origin.kind === 'event' &&
              row.origin.associationId === association.id &&
              row.origin.triggerEventId === event.id,
          ) ?? null
        if (!plan) {
          let ancestorId = event.correlationId
          const ancestors = new Set<T.WorkflowPlanId>()
          while (ancestorId) {
            if (ancestors.has(ancestorId))
              throw new RemoteError('business-workflow/history-invalid', 'Workflow event ancestry is cyclic', {})
            ancestors.add(ancestorId)
            const ancestor = await tx.get('plan', ancestorId)
            if (!ancestor) break
            if (ancestor.origin.kind !== 'composition' && ancestor.origin.definitionId === definition?.id)
              throw new RemoteError(
                'business-workflow/invalid-input',
                'A workflow event would recursively trigger an ancestor definition',
                { issues: ['event-cycle'] },
              )
            ancestorId =
              ancestor.origin.kind === 'event'
                ? ((await tx.get('event', ancestor.origin.triggerEventId))?.correlationId ?? null)
                : null
          }
          const spec = version.pins.events[event.type]
          const issues = spec
            ? this.registry.validate(spec.payloadSchema, event.payload)
            : ['Missing pinned start-event schema']
          if (issues.length)
            throw new RemoteError(
              'business-workflow/invalid-input',
              'The event does not match its selected workflow version',
              { issues },
            )
          plan = {
            id: brandString<T.WorkflowPlanId>(randomUUID()),
            revision: 1,
            origin: {
              kind: 'event',
              definitionId: version.definitionId,
              definitionVersion: version.version,
              associationId: association.id,
              triggerEventId: event.id,
            },
            status: 'running',
            graph: version.graph,
            pins: version.pins,
            eventPayload: event.payload,
            startedAt: new Date().toISOString(),
            completedAt: null,
            rollbackStartedAt: null,
            rollbackCompletedAt: null,
            sourceDetachedAt: null,
          }
          await tx.put('plan', plan.id, plan)
          for (const node of plan.graph.nodes)
            await tx.put('node', nodeRowKey(plan.id, node.key), {
              planId: plan.id,
              nodeKey: node.key,
              status: 'pending',
              input: null,
              output: null,
              resource: null,
              lastResult: null,
              outputIssues: [],
              compensationInput: null,
            })
        }
      }
      await tx.put('delivery', eventId, { ...delivery, status: 'processed', message: '' })
      return plan
    })
  }

  /**
   * Admit another bounded attempt for a failed event delivery.
   * @param eventId - Failed delivery explicitly selected by the user.
   * @returns whether it was admitted for another delivery attempt.
   */
  async retryDelivery(eventId: T.WorkflowEventId): Promise<boolean> {
    const admitted = await this.run(() =>
      this.db.transaction(async (tx) => {
        const record = await tx.get('delivery', eventId)
        if (!record || record.status !== 'failed') return false
        await tx.put('delivery', eventId, { ...record, status: 'pending' })
        return true
      }),
    )
    if (admitted) this.schedule()
    return admitted
  }

  /**
   * Read a detached, committed view.
   * @returns one consistent committed view; private provider code and full command-attempt inputs are excluded.
   */
  snapshot(): Promise<T.WorkflowSnapshot & { recoveryProblem: string | null }> {
    return this.run(() =>
      this.db.transaction(async tx => ({
        catalog: this.registry.snapshot(),
        definitions: await tx.all('definition'),
        compositions: await tx.all('composition'),
        associations: await tx.all('association'),
        plans: await tx.all('plan'),
        nodes: await tx.all('node'),
        workspaces: await tx.all('workspace'),
        tickets: await tx.all('ticket'),
        events: await tx.all('event'),
        deliveryProblems: (await tx.all('delivery'))
          .filter(row => row.status !== 'processed' && row.message)
          .map(row => ({
            eventId: row.eventId,
            attempts: row.attempts,
            status: row.status === 'failed' ? ('failed' as const) : ('pending' as const),
            message: row.message,
          })),
        recoveryProblem: this.lastRecoveryProblem,
      })),
    )
  }

  /** Stop admission, abort providers cooperatively, drain operations and release storage last. */
  async close(): Promise<void> {
    this.lifetime.abort()
    await Promise.allSettled([...this.operations])
    await this.db.close()
  }
}
