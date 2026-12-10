/** Native owner of business workflow publication, execution and reviewed compensation. */
import { EventEmitter, on } from 'node:events'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { WorkflowRuntime } from './runtime.ts'
import { validateDefinitionGraph, validatePublishedGraph } from './graph.ts'
import { workflowInputSources } from './fields.ts'
import { workflowConnectionIssue } from './validation.ts'
import { applyReviewedWorkflowAssociation } from './reviewed-associations.ts'
import { hashWorkflowValue } from './identity.ts'
import type {} from '@deepseek-ai/dsh-true-north-notifications'
import { WorkflowNotificationDelivery, workflowNotificationStates } from './notifications.ts'
import type * as T from './types.ts'
import { registerWorkflowSchedule } from './schedule.ts'

/** Fresh storage and bounded event recovery and diagnostic settings. */
export interface Config {
  /** Absolute path to this product's fresh workflow database. */
  databasePath: string
  /** Maximum event deliveries read per recovery batch. */
  eventBatchSize: number
  /** Failed delivery attempts before explicit user retry is required. */
  maxEventAttempts: number
  /** Maximum characters retained per diagnostic string. */
  diagnosticTextChars: number
  /** Maximum values retained per diagnostic array. */
  diagnosticArrayItems: number
  /** Maximum named resources returned by one association-picker page. */
  resourcePageSize: number
  /** Delay before retrying failed shared-inbox delivery. */
  notificationRetryDelayMs: number
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Business graphs and durable human confirmations, independent of agent orchestration. */
    trueNorthWorkflow: TrueNorthWorkflow
    /** Cordis-owned per-file serializer for domains sharing one SQLite database. */
    trueNorthSqliteLock: { serialize<T>(databasePath: string, work: () => Promise<T>): Promise<T> }
  }
}

/** Keep workflow state and command authority within one Cordis-owned runtime. */
export class TrueNorthWorkflow extends TypertRemoteService {
  static Config: z<Config> = z.object({
    databasePath: z.string().required(),
    eventBatchSize: z.number().min(1).step(1).default(100),
    maxEventAttempts: z.number().min(1).step(1).default(8),
    diagnosticTextChars: z.number().min(1).step(1).default(400),
    diagnosticArrayItems: z.number().min(1).step(1).default(20),
    resourcePageSize: z.number().min(1).step(1).default(50),
    notificationRetryDelayMs: z.number().min(1).step(1).default(1000),
  })
  private readonly changes = new EventEmitter()
  private readonly runtime: WorkflowRuntime

  /**
   * Bind the instance to its owning dependencies.
   * @param ctx - Owner of service lifetime and failure reporting.
   * @param config - Fresh database and recovery limits.
   */
  constructor(
    ctx: Context,
    private readonly config: Config,
  ) {
    super(ctx, 'trueNorthWorkflow')
    this.changes.setMaxListeners(0)
    this.runtime = new WorkflowRuntime(
      config,
      () => {
        this.changes.emit('changed')
      },
      (error) => {
        ctx.logger.error(error)
      },
      (work) => {
        const lock = this.ctx.get('trueNorthSqliteLock')
        return lock ? lock.serialize(config.databasePath, work) : work()
      },
    )
    ctx.effect(() => () => this.runtime.close())
  }

  /** Open validated records before admitting providers or user operations. */
  async [Service.init](): Promise<void> {
    await this.runtime.open()
    this.ctx.inject(['schedule'], (scope) => { registerWorkflowSchedule(scope, this) })
    this.runtime.schedule()
    this.ctx.inject(['trueNorthNotifications'], (scope) => {
      const inbox = scope.trueNorthNotifications
      scope.effect(() => {
        const delivery = new WorkflowNotificationDelivery({
          states: () => this.runtime.run(() => this.runtime.db.transaction(workflowNotificationStates)),
          upsert: input => inbox.upsert(input),
          markRead: (source, key) => inbox.markSourceRead(source, key),
          report: (error) =>{  scope.logger.error(error) },
        }, this.config.notificationRetryDelayMs)
        const changed = (): void => { delivery.notify() }
        this.changes.on('changed', changed)
        delivery.notify()
        return async () => {
          this.changes.off('changed', changed)
          await delivery.close()
        }
      }, 'workflow: reconcile source-owned inbox notifications')
    })
  }

  /**
   * Register one business plugin until its owner disposes the contribution.
   * @param provider - One business plugin's executable contributions.
   * @returns disposer; the contributing plugin registers it as a Cordis effect.
   */
  registerProvider(provider: T.WorkflowProvider): () => Promise<void> {
    return this.runtime.register(provider)
  }

  /**
   * Read immutable published versions for explicit scheduling selections.
   * @param id - Definition whose versions are requested.
   * @returns Published versions in descending version order.
   */
  @Remote
  publishedVersions(id: T.WorkflowDefinitionId): Promise<T.WorkflowDefinitionVersion[]> {
    return this.runtime.run(() => this.runtime.db.transaction(async tx =>
      (await tx.all('version')).filter(version => version.definitionId === id).sort((a, b) => b.version - a.version)))
  }

  /**
   * Accept an exact scheduler invocation without granting confirmation authority.
   * @param input - Persisted trigger identity and fixed published selection.
   * @returns The committed plan, including on exact retry.
   */
  startScheduled(input: T.WorkflowScheduledStart): Promise<T.WorkflowPlan> {
    return this.runtime.startScheduled(input)
  }

  /**
   * Admit one authorized automation operation against an immutable published version.
   * @param input - Stable request, automation source and exact start-event payload.
   * @returns The durably accepted plan, including on unchanged retries; confirmations remain pending.
   */
  startPublished(input: T.WorkflowPublishedStart): Promise<T.WorkflowPlan> {
    return this.runtime.startPublished(input)
  }

  /** Coalesce a refresh after an external confirmation or operation changes; this grants no command authority. */
  sourcesChanged(): void {
    this.runtime.schedule()
  }

  /**
   * Activate one reviewed one-off revision without creating a published definition or domain event.
   * @param id - Reviewed composition draft.
   * @param revision - Exact approved draft revision.
   * @param confirmed - Explicit human approval of its queues and bindings.
   * @returns the frozen run or a no-write decision; adopted sources may then release queued commands.
   */
  @Remote
  activateComposition(
    id: T.WorkflowCompositionId,
    revision: number,
    confirmed: boolean,
  ): Promise<T.WorkflowMutationResult<T.WorkflowPlan>> {
    return this.runtime.run(async () => {
      const result = await this.runtime.compositions.activate(id, revision, confirmed)
      if (result.status === 'updated') await this.runtime.instances.recover(result.value.id)
      if (result.status !== 'updated') return result
      const value = await this.runtime.db.transaction(tx => tx.get('plan', result.value.id))
      if (!value)
        throw new RemoteError(
          'business-workflow/history-invalid',
          'The activated composition has no execution record',
          {},
        )
      return { status: 'updated', value }
    })
  }

  /**
   * Save a one-off draft referring to existing suggestions; no queued action runs.
   * @param id - Caller-retained creation identity for exact retry.
   * @param input - Suggestion references and explicit ordered edge queues.
   * @returns the created draft, exact replay or conflicting creation identity.
   */
  @Remote
  composeDraft(
    id: T.WorkflowCompositionId,
    input: T.WorkflowCompositionInput,
  ): Promise<T.WorkflowMutationResult<T.WorkflowCompositionDraft>> {
    if (!id)
      throw new RemoteError('business-workflow/invalid-input', 'Retain a nonempty composition identity', {
        issues: ['id'],
      })
    return this.runtime.run(() => this.runtime.compositions.create(id, input))
  }

  /**
   * Replace one explicitly reviewed composition draft without authorizing its commands.
   * @param id - One-off draft identity.
   * @param revision - Exact revision the user reviewed.
   * @param input - Complete replacement intent.
   * @returns the saved draft or a no-write conflict.
   */
  @Remote
  saveComposition(
    id: T.WorkflowCompositionId,
    revision: number,
    input: T.WorkflowCompositionInput,
  ): Promise<T.WorkflowMutationResult<T.WorkflowCompositionDraft>> {
    return this.runtime.run(() => this.runtime.compositions.save(id, revision, input))
  }

  /**
   * Read one native composition draft, independent of published definitions.
   * @param id - One-off draft identity.
   * @returns the current detached draft, or null when absent.
   */
  @Remote
  composition(id: T.WorkflowCompositionId): Promise<T.WorkflowCompositionDraft | null> {
    return this.runtime.run(() => this.runtime.db.transaction(tx => tx.get('composition', id)))
  }

  /**
   * Inspect an externally owned suggestion without creating another confirmation.
   * @param reference - Qualified reader and opaque source identity.
   * @returns current source state; missing records and unavailable readers remain distinct.
   */
  @Remote
  sourceWorkspace(reference: T.WorkflowSourceWorkspaceRef): Promise<T.WorkflowSourceWorkspace | null> {
    return this.runtime.run(() => this.runtime.registry.resolveWorkspace(reference, this.runtime.lifetime.signal))
  }

  /**
   * Commit an immutable domain event and its delivery work together.
   * @param input - Stable domain event and explicit resource-owner fallback scopes.
   * @returns its immutable admission, with atomic delivery work.
   */
  emit(input: T.WorkflowEventInput): Promise<T.WorkflowDomainEvent> {
    return this.runtime.emit(input)
  }

  /**
   * Read the Workflow origin of a domain command without exposing its input.
   * @param key - Domain retry identity, equal to the admitted Workflow command identity when Workflow initiated it.
   * @returns the originating attempt, capability and optional plan; null means no Workflow attempt owns the identity.
   */
  commandOrigin(
    key: T.WorkflowCommandKey,
  ): Promise<Pick<T.WorkflowCommandAttempt, 'id' | 'commandId' | 'planId'> | null> {
    return this.runtime.run(() =>
      this.runtime.db.transaction(async (tx) => {
        const attempt = await tx.get('attempt', key)
        return attempt ? { id: attempt.id, commandId: attempt.commandId, planId: attempt.planId } : null
      }),
    )
  }

  /**
   * Search a registered business resource kind for explicit association.
   * @param kind - Qualified resource kind from the current catalog.
   * @param text - User search text; empty text selects the first matching page.
   * @param offset - Nonnegative page offset returned by the previous result.
   * @returns a bounded page; provider failures do not become empty search results.
   */
  @Remote
  searchResources(kind: T.WorkflowResourceKindId, text: string, offset: number): Promise<T.WorkflowResourcePage> {
    if (!Number.isSafeInteger(offset) || offset < 0 || !/^[^.]+\.[^.]+$/u.test(kind))
      throw new RemoteError('business-workflow/invalid-input', 'Choose a registered resource kind and valid page', {
        issues: ['resource-query'],
      })
    return this.runtime.run(() =>
      this.runtime.registry.searchResources(
        kind,
        { text: text.trim(), offset, limit: this.config.resourcePageSize },
        this.runtime.lifetime.signal,
      ),
    )
  }

  /**
   * Resolve the name of a selected resource without changing its association.
   * @param owner - Exact namespace, kind and record identity.
   * @returns its current name or null after removal; unavailable providers remain failures.
   */
  @Remote
  resolveResource(owner: T.WorkflowResourceOwner): Promise<T.WorkflowResourceOption | null> {
    return this.runtime.run(() => this.runtime.registry.resolveResource(owner, this.runtime.lifetime.signal))
  }

  /**
   * Execute an ordinary business command without granting plan or workspace authority.
   * @param request - Ordinary command without plan or confirmation authority.
   * @returns its durable receipt or no-write/unknown decision.
   */
  runCommand(
    request: Pick<T.WorkflowCommandRequest, 'commandId' | 'input' | 'idempotencyKey'>,
  ): Promise<T.WorkflowCommandResult> {
    return this.runtime.run(() =>
      this.runtime.attempts.run({
        commandId: request.commandId,
        input: request.input,
        idempotencyKey: request.idempotencyKey,
      }),
    )
  }

  /**
   * Read capability metadata for validation and presentation.
   * @returns current code-owned metadata; execution functions are excluded.
   */
  @Remote
  catalog(): T.WorkflowCatalogSnapshot {
    return this.runtime.registry.snapshot()
  }

  /**
   * Read a detached, committed view.
   * @returns a consistent committed view, including visible delivery and recovery failures.
   */
  @Remote
  snapshot(): Promise<T.WorkflowSnapshot> {
    return this.runtime.snapshot()
  }

  /**
   * Read admitted business facts without consuming another subscriber's deliveries.
   * @param request - Exclusive committed cursor and a page size from one through the configured batch size.
   * @returns Ordered events, the last returned cursor and the current high-water mark.
   */
  @Remote
  committedEvents(request: { after?: T.WorkflowEventCursor; limit: number }): Promise<T.WorkflowEventPage> {
    const after = request.after === undefined ? 0 : Number(request.after)
    if (!Number.isSafeInteger(after) || after < 0 || (request.after !== undefined && String(after) !== request.after) ||
      !Number.isSafeInteger(request.limit) || request.limit < 1 || request.limit > this.config.eventBatchSize)
      throw new RemoteError('business-workflow/invalid-input', 'Choose a committed event cursor and a bounded page size', {
        issues: ['after', 'limit'],
      })
    return this.runtime.run(() => this.runtime.db.transaction(tx => tx.events(after, request.limit)))
  }

  /**
   * Observe committed workflow changes until the subscriber or service stops.
   * @param signal - Subscriber lifetime.
   * @returns the initial view and subsequent committed changes until cancellation or shutdown.
   */
  @Remote({ mode: 'stream' })
  async *watch(signal: AbortSignal): AsyncIterable<T.WorkflowSnapshot> {
    const combined = AbortSignal.any([signal, this.runtime.lifetime.signal])
    const changes = on(this.changes, 'changed', { signal: combined })
    try {
      yield await this.snapshot()
      for await (const [] of changes) yield await this.snapshot()
    } catch (error) {
      if (!combined.aborted) throw error
    } finally {
      await changes.return?.()
    }
  }

  /**
   * Save an editable workflow draft.
   * @param input - User-authored fields; an optional stable id replays an unchanged matching draft.
   * An absent graph starts an empty editable draft.
   * @returns the saved draft or structural issues.
   */
  @Remote
  createDefinition(input: {
    id?: T.WorkflowDefinitionId
    title: string
    description?: string
    graph?: T.WorkflowDefinitionGraph
  }): Promise<T.WorkflowMutationResult<T.WorkflowDefinition>> {
    return this.runtime.run(() => this.runtime.definitions.create(input))
  }

  /**
   * Update the reviewed draft while preserving published versions.
   * @param id - Draft identity.
   * @param revision - Exact reviewed draft version.
   * @param input - Changed fields; omitted fields remain unchanged.
   * @returns the optimistic draft update.
   */
  @Remote
  saveDefinition(
    id: T.WorkflowDefinitionId,
    revision: number,
    input: { title?: string; description?: string; graph?: T.WorkflowDefinitionGraph },
  ): Promise<T.WorkflowMutationResult<T.WorkflowDefinition>> {
    return this.runtime.run(() => this.runtime.definitions.save(id, revision, input))
  }

  /**
   * Publish one executable graph version.
   * @param id - Definition to publish.
   * @param revision - Exact graph version reviewed.
   * @returns a frozen executable version, or validation issues.
   */
  @Remote
  publishDefinition(
    id: T.WorkflowDefinitionId,
    revision: number,
  ): Promise<T.WorkflowMutationResult<T.WorkflowDefinitionVersion>> {
    return this.runtime.run(() => this.runtime.definitions.publish(id, revision))
  }

  /**
   * Inspect graph structure or executable semantics.
   * @param graph - Editor graph.
   * @param published - Whether executable semantics are required.
   * @returns issues before saving or publishing.
   */
  @Remote
  validateGraph(graph: T.WorkflowDefinitionGraph, published: boolean): T.WorkflowDefinitionIssue[] {
    return published ? validatePublishedGraph(graph, this.runtime.registry.catalog()) : validateDefinitionGraph(graph)
  }

  /**
   * Inspect a proposed unconditional connection without requiring a complete draft.
   * @param graph - Current authored graph.
   * @param from - Source authored key or start.
   * @param to - Destination authored key.
   * @returns a stable issue code, or null when the connection is allowed.
   */
  @Remote
  connectionIssue(
    graph: T.WorkflowDefinitionGraph,
    from: string,
    to: string,
  ): T.WorkflowDefinitionIssue['code'] | null {
    return workflowConnectionIssue(graph, from, to, this.runtime.registry.catalog())
  }

  /**
   * Inspect values eligible for an input binding.
   * @param graph - Current authored graph.
   * @param key - Destination node key.
   * @param path - Destination property, or empty for the complete input.
   * @returns canonical compatible predecessor paths.
   */
  @Remote
  inputSources(graph: T.WorkflowDefinitionGraph, key: string, path: string): string[] {
    return workflowInputSources(graph, key, path, this.runtime.registry.catalog())
  }

  /**
   * Select a published workflow for future resource events.
   * @param input - Owner, selected published version policy and current association revision.
   * @returns the association update without changing existing plans; enabling requires a currently resolvable target.
   */
  @Remote
  associate(input: T.WorkflowAssociationInput): Promise<T.WorkflowMutationResult<T.WorkflowAssociation | null>> {
    return this.runtime.run(async () => {
      if (
        input.enabled &&
        input.definitionId !== null &&
        !(await this.runtime.registry.resolveResource(input.owner, this.runtime.lifetime.signal))
      )
        return { status: 'notFound' }
      return this.runtime.definitions.associate(input)
    })
  }

  /**
   * Save a reviewed user association and retain its exact result after an uncertain reply.
   * @param commandId - Stable user request identity; changed values require a new reviewed request.
   * @param input - Selected resource, publication policy and reviewed association revision.
   * @returns the original result on exact retries; this operation grants no native inverse ownership.
   */
  @Remote
  associateReviewed(
    commandId: T.WorkflowAssociationCommandId,
    input: T.WorkflowAssociationInput,
  ): Promise<T.WorkflowMutationResult<T.WorkflowAssociation | null>> {
    const reviewed = structuredClone(input)
    return this.runtime.run(() =>
      applyReviewedWorkflowAssociation(
        this.runtime.db,
        this.runtime.registry,
        this.runtime.lifetime.signal,
        commandId,
        reviewed,
      ),
    )
  }

  /**
   * Read a known user association result without applying or retrying its selection.
   * @param commandId - Original reviewed user request identity.
   * @param input - Exact original selection; a key belonging to other values is refused.
   * @returns its known result, or null before a receipt commits; changed values produce an invalid-input failure.
   */
  @Remote
  associationReceipt(
    commandId: T.WorkflowAssociationCommandId,
    input: T.WorkflowAssociationInput,
  ): Promise<T.WorkflowMutationResult<T.WorkflowAssociation | null> | null> {
    const inputHash = hashWorkflowValue(input)
    return this.runtime.run(() =>
      this.runtime.db.transaction(async (tx) => {
        const receipt = await tx.get('association_review', commandId)
        if (!receipt) return null
        if (receipt.inputHash !== inputHash)
          throw new RemoteError(
            'business-workflow/invalid-input',
            'The association receipt belongs to different reviewed values',
            { issues: ['commandId'] },
          )
        return receipt.result
      }),
    )
  }

  /**
   * Atomically associate a resource for an admitted native command and retain its exact receipt.
   * @param input - Complete reviewed target, publication and prior association revision.
   * @param context - Native forward attempt with its real plan and node ownership.
   * @returns the original receipt on retries; same-value external selections grant no compensatable resource.
   */
  associateOwned(
    input: T.WorkflowAssociationInput,
    context: T.WorkflowCommandContext,
  ): Promise<T.WorkflowCommandResult> {
    return this.runtime.run(() => this.runtime.ownedAssociations.associate(input, context))
  }

  /**
   * Restore only the association revision owned by the original native node's receipt.
   * @param sourceKey - Exact forward command identity from the persisted node output.
   * @param context - Native inverse attempt with the same plan and node.
   * @returns a durable inverse receipt or a no-write conflict preserving independent changes.
   */
  reverseAssociationOwned(
    sourceKey: T.WorkflowCommandKey,
    context: T.WorkflowCommandContext,
  ): Promise<T.WorkflowCommandResult> {
    return this.runtime.run(() => this.runtime.ownedAssociations.reverse(sourceKey, context))
  }

  /**
   * Save reviewed fields without executing the paired command.
   * @param id - Confirmation workspace.
   * @param revision - Exact editable version.
   * @param fields - Full reviewed draft.
   * @returns the optimistic update; uncertain submissions remain frozen.
   */
  @Remote
  saveWorkspace(
    id: T.WorkflowWorkspaceId,
    revision: number,
    fields: T.WorkflowFields,
  ): Promise<T.WorkflowMutationResult<T.WorkflowWorkspace>> {
    return this.runtime.run(() => this.runtime.instances.saveWorkspace(id, revision, fields))
  }

  /**
   * Execute only the command authorized by the reviewed confirmation.
   * @param id - Confirmation workspace.
   * @param revision - Reviewed version or original uncertain submission version.
   * @param input - Exact user-reviewed command input.
   * @returns the paired command's durable settlement.
   */
  @Remote
  confirmWorkspace(
    id: T.WorkflowWorkspaceId,
    revision: number,
    input: T.WorkflowFields,
  ): Promise<T.WorkflowCommandResult> {
    return this.runtime.run(() => this.runtime.instances.confirm(id, revision, input))
  }

  /**
   * Apply an explicit decision to the reviewed conflict evidence.
   * @param input - Conflict version and explicit user decision; omitted expectedRevision uses the ticket's displayed current revision.
   * @returns the applied decision or refreshed conflict evidence.
   */
  @Remote
  resolveConflict(input: {
    ticketId: T.WorkflowTicketId
    revision: number
    action: T.ConflictAction
    expectedRevision?: string
  }): Promise<T.WorkflowCommandResult> {
    return this.runtime.run(() => this.runtime.instances.resolve(input))
  }

  /**
   * List executions affected by undoing a business resource.
   * @param owner - Resource whose source action is being undone.
   * @returns plan revisions and applied effects requiring a user decision.
   */
  @Remote
  rollbackPreview(owner: T.WorkflowResourceOwner): Promise<{
    needsConfirm: boolean
    plans: { id: T.WorkflowPlanId; revision: number; status: T.WorkflowPlanStatus; appliedCommands: number }[]
  }> {
    return this.runtime.run(() => this.runtime.instances.rollbackPreview(owner))
  }

  /**
   * Compensate committed writes after explicit user confirmation.
   * @param id - Execution selected for compensation.
   * @param revision - Exact reviewed plan version.
   * @param confirmed - Explicit user decision.
   * @returns reverse-topological compensation or a visible conflict, preserving exact inverse identities.
   */
  @Remote
  rollback(id: T.WorkflowPlanId, revision: number, confirmed: boolean): Promise<T.WorkflowCommandResult> {
    return this.runtime.run(() => this.runtime.instances.rollback(id, confirmed, revision))
  }

  /**
   * Keep workflow effects while detaching their triggering resource.
   * @param id - Execution selected for detachment.
   * @param revision - Exact reviewed plan version.
   * @returns source detachment while retaining effects; a completed detachment replays for earlier reviewed revisions.
   */
  @Remote
  detachSource(id: T.WorkflowPlanId, revision: number): Promise<T.WorkflowCommandResult> {
    return this.runtime.run(() => this.runtime.instances.detach(id, revision))
  }

  /** Resume admitted work using its original command and event identities. */
  @Remote
  recover(): Promise<void> {
    return this.runtime.recover()
  }

  /**
   * Admit another bounded attempt for a failed event delivery.
   * @param eventId - Failed delivery explicitly selected by the user.
   * @returns whether another bounded recovery was admitted.
   */
  @Remote
  retryDelivery(eventId: T.WorkflowEventId): Promise<boolean> {
    return this.runtime.retryDelivery(eventId)
  }
}

export default TrueNorthWorkflow
export type * from './types.ts'
export { OutboxRelay, type OutboxRelayOptions, type OutboxRelayPorts } from './relay.ts'
