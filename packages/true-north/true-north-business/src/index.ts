/** Durable user confirmation over domain-owned transactional commands. */
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { Context, FiberState, Service } from '@deepseek-ai/cordis'
import type { ZodType } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionSeq, type Session } from '@deepseek-ai/dsh-session'
import { ToolArgsError, ToolContextUnavailableError, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-session-persistence'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-api-remote-access'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import { businessProjection, type BusinessState } from './projection.ts'
import { fieldsSchema } from './schema.ts'
import { registerBusinessWorkspaceSource } from './workflow-source.ts'
import type {
  BusinessActionResult,
  BusinessCommandId,
  BusinessCommandResult,
  BusinessFields,
  BusinessKindId,
  BusinessMaintenanceBackupResult,
  BusinessMaintenanceOverview,
  BusinessMaintenancePort,
  BusinessMaintenancePruneResult,
  BusinessProposal,
  BusinessProposalId,
  BusinessProposalRef,
  BusinessView,
} from './types.ts'

/** Domain validation and execution; unregistration waits for admitted confirmations. */
export interface BusinessKind<Input> {
  id: BusinessKindId
  schema: ZodType<Input>
  /** Build an independent next turn from a committed receipt. */
  followup?: (id: string) => string
  /**
   * Execute a persisted, explicitly confirmed command.
   * @param input - Validated and frozen-by-log user input.
   * @param commandId - Stable retry identity; the domain must commit it with its business mutation.
   * @returns a committed receipt or a no-write business decision.
   */
  execute(input: Input, commandId: BusinessCommandId): Promise<BusinessCommandResult>
  /**
   * Validate a user-reviewed continuation of an existing command without applying business changes.
   * @param originalInput - The command's latest approved input before this review.
   * @param replacementInput - Normalized replacement fields explicitly reviewed by the user.
   * @param commandId - Existing command identity whose committed effects must remain owned by that command.
   * @returns validation completion without a business write.
   * @throws business/invalid-input when replacement fields cannot safely continue this command.
   */
  reviewPending?(originalInput: Input, replacementInput: Input, commandId: BusinessCommandId): Promise<void>
}

interface RegisteredKind {
  followup?: (id: string) => string
  active: boolean
  validate: (input: BusinessFields) => BusinessFields
  execute: (input: BusinessFields, commandId: BusinessCommandId) => Promise<BusinessCommandResult>
  reviewPending?: (originalInput: BusinessFields, replacementInput: BusinessFields, commandId: BusinessCommandId) => Promise<void>
  operations: Set<Promise<unknown>>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Session-backed suggestions and explicit user confirmation. */
    trueNorthBusiness: TrueNorthBusiness
  }
}

/** Keep suggestions durable while domain services own every actual business write. */
export class TrueNorthBusiness extends TypertRemoteService {
  static inject = ['agents', 'sessions', 'sessionPersistence', 'sessionProjections', 'remoteAccess', 'sandboxPolicy']
  private projection!: ProjectionHandle<BusinessState>
  private readonly kinds = new Map<BusinessKindId, RegisteredKind>()
  private readonly operations = new Map<string, Promise<unknown>>()
  private maintenancePort: BusinessMaintenancePort | null = null
  private closing = false
  private readonly owner: Context['fiber']

  /** @param ctx - Cordis owner of projection readers and admitted operations. */
  constructor(ctx: Context) {
    super(ctx, 'trueNorthBusiness')
    this.owner = ctx.fiber
    ctx.effect(
      () => async () => {
        this.closing = true
        await Promise.allSettled([...this.operations.values()])
      },
      'business: drain confirmations',
    )
  }

  /** Register recovery before exposing mutation methods or model-status callbacks. */
  async [Service.init](): Promise<void> {
    this.projection = await this.ctx.sessionProjections.register(businessProjection)
    if (this.isStopping()) return
    this.ctx.on('agent/created', async ({ agent }) => {
      if (agent.session.header.origin === 'subagent' || agent.session.header.isSeeded) return
      const state = this.projection.stateOf(agent.session)
      if (state.view.failure) return
      for (const id of Object.values(state.followups)) {
        const proposal = state.view.proposals[id]
        if (proposal) await this.continueApplied(agent, proposal)
      }
    })
    this.ctx.inject(['trueNorthWorkflow', 'sessionQuery'], (inner) => {
      inner.effect(() =>
        registerBusinessWorkspaceSource(
          inner,
          session => this.view(session),
          session => this.flush(session),
        ),
      )
    })
    this.ctx.on(
      'agent/pre-step',
      async ({ agent, signal }, next) => {
        const decision = await next()
        if (decision.kind === 'reject' || signal.aborted || this.isStopping()) return decision
        const state = this.projection.stateOf(agent.session)
        if (state.view.failure !== null)
          throw new RemoteError(
            'business/history-invalid',
            'Business suggestion history is invalid; further confirmation is disabled',
            {},
          )
        const pending = Object.entries(state.pendingStatus)
        if (pending.length === 0) return decision
        const updates = pending.map(([id]) => {
          const proposal = state.view.proposals[id]
          if (!proposal)
            throw new RemoteError(
              'business/history-invalid',
              'A business status update has no corresponding suggestion',
              {},
            )
          return {
            id,
            kind: proposal.kind,
            title: proposal.title,
            phase: proposal.phase,
            ...(proposal.phase === 'applied' ? { receipt: proposal.receipt } : {}),
            ...(proposal.phase === 'draft' && proposal.failure ? { failure: proposal.failure } : {}),
          }
        })
        return {
          ...decision,
          messages: [
            ...decision.messages,
            createUserMessage({
              source: {
                kind: 'true-north-business',
                through: SessionSeq(Math.max(...pending.map(([, seq]) => seq))),
                form: 'notice',
                summary: 'Business suggestion status updated',
              },
              content: [
                {
                  type: 'text',
                  text:
                    'Business suggestion status after user actions. Only applied receipts confirm a business write. These are status facts; do not repeat the commands.\n' +
                    JSON.stringify(updates),
                },
              ],
            }),
          ],
        }
      },
      { prepend: true },
    )
  }

  private isStopping(): boolean {
    if (this.closing) return true
    for (let fiber = this.owner; ; fiber = fiber.parent.fiber) {
      if (fiber.uid === null || fiber.state === FiberState.UNLOADING) return true
      if (fiber.parent.fiber === fiber) return false
    }
  }

  /**
   * Register one domain's schema and transactional executor.
   * @param kind - Current domain owner; input must normalize to a JSON object.
   * @returns asynchronous disposer that blocks new submissions and drains admitted confirmations.
   */
  registerKind<Input>(kind: BusinessKind<Input>): () => Promise<void> {
    if (this.isStopping()) throw new Error('Business confirmation service is stopping')
    if (this.kinds.has(kind.id)) throw new Error(`Business suggestion kind already registered: ${kind.id}`)
    const reviewPending = kind.reviewPending?.bind(kind)
    const entry: RegisteredKind = {
      active: true,
      operations: new Set(),
      ...(kind.followup ? { followup: kind.followup } : {}),
      validate: (input) => {
        const parsed = kind.schema.safeParse(input)
        if (!parsed.success) throw new RemoteError('business/invalid-input', parsed.error.message, {})
        return fieldsSchema.parse(parsed.data)
      },
      execute: (input, commandId) => kind.execute(kind.schema.parse(input), commandId),
      ...(reviewPending ? {
        reviewPending: (originalInput: BusinessFields, replacementInput: BusinessFields, commandId: BusinessCommandId) =>
          reviewPending(kind.schema.parse(originalInput), kind.schema.parse(replacementInput), commandId),
      } : {}),
    }
    this.kinds.set(kind.id, entry)
    return async () => {
      entry.active = false
      await Promise.allSettled([...entry.operations])
      if (this.kinds.get(kind.id) === entry) this.kinds.delete(kind.id)
    }
  }

  /**
   * Create a reviewable suggestion from a direct, logged root-Agent tool call.
   * @param kind - Registered domain suggestion kind.
   * @param title - User-language label for the suggestion.
   * @param input - Domain fields; proposing never invokes its business executor.
   * @param execution - Native tool execution which owns the durable call id.
   * @returns the suggestion after its Session durability checkpoint succeeds.
   */
  async propose(
    kind: BusinessKindId,
    title: string,
    input: BusinessFields,
    execution: ToolRunContext,
  ): Promise<BusinessProposal> {
    return this.proposeWithId(kind, title, input, execution, brandString<BusinessProposalId>(execution.callId))
  }

  /**
   * Create one independently reviewable item within an actual native tool call.
   * @param kind - Registered domain suggestion kind.
   * @param title - User-language label for this item.
   * @param input - Domain fields; proposing never invokes its business executor.
   * @param execution - Unmodified native execution owning the logged call.
   * @param itemKey - Stable, nonempty consumer key distinguishing siblings in that call.
   * @returns the independently checkpointed suggestion; unchanged call/key retries retain its identity.
   */
  async proposeItem(
    kind: BusinessKindId,
    title: string,
    input: BusinessFields,
    execution: ToolRunContext,
    itemKey: string,
  ): Promise<BusinessProposal> {
    if (!itemKey.trim()) throw new ToolArgsError(['The suggestion item key must not be empty.'])
    const id = brandString<BusinessProposalId>(JSON.stringify(['item', execution.callId, itemKey]))
    return this.proposeWithId(kind, title, input, execution, id)
  }

  private async proposeWithId(
    kind: BusinessKindId,
    title: string,
    input: BusinessFields,
    execution: ToolRunContext,
    id: BusinessProposalId,
  ): Promise<BusinessProposal> {
    const agent = execution.agent
    if (this.isStopping() || !agent || execution.parent !== undefined || !this.isLiveRoot(agent)) {
      throw new ToolContextUnavailableError('Suggest business changes from a direct call in the main conversation.')
    }
    execution.signal.throwIfAborted()
    const entry = this.kinds.get(kind)
    if (!entry?.active) throw new ToolContextUnavailableError('This business suggestion kind is unavailable.')
    if (!title.trim()) throw new ToolArgsError(['The suggestion title must not be empty.'])
    let normalized: BusinessFields
    try {
      normalized = entry.validate(input)
    } catch (error) {
      throw new ToolArgsError([error instanceof Error ? error.message : 'Invalid business suggestion fields.'])
    }
    const operation = this.schedule(JSON.stringify([agent.id, id]), async () => {
      const existing = this.proposalOf(agent.session, id)
      if (existing) {
        if (existing.kind !== kind || !isDeepStrictEqual(existing.input, normalized))
          throw new ToolArgsError(['This tool call already identifies another suggestion.'])
        await this.flush(agent.session)
        return existing
      }
      const proposal: BusinessProposal = {
        id,
        revision: 1,
        kind,
        title: title.trim(),
        turn: this.ctx.agents.turnBoundaryOf(agent.session).lastTurn,
        input: normalized,
        phase: 'draft',
      }
      this.append(agent.session, proposal)
      await this.flush(agent.session)
      return proposal
    })
    this.track(entry, operation)
    return operation
  }

  /**
   * Read the owning Session's prepared business projection.
   * @param session - Live Session with completed projection recovery.
   * @returns suggestions and their current durable decisions.
   */
  view(session: Session): BusinessView {
    const view = this.projection.stateOf(session).view
    if (view.failure !== null)
      throw new RemoteError(
        'business/history-invalid',
        'Business suggestion history is invalid; further confirmation is disabled',
        {},
      )
    return view
  }

  /**
   * Persist user edits without applying a business change.
   * @param agent - Native lookup of the displayed Session's live root.
   * @param ref - Exact suggestion revision the form edited.
   * @param input - User-edited domain fields.
   * @returns the saved draft, a stale-version conflict or availability decision.
   */
  @Remote
  saveDraft(agent: Agent, ref: BusinessProposalRef, input: BusinessFields): Promise<BusinessActionResult> {
    return this.enqueue(agent, ref.id, async () => {
      const proposal = this.proposalOf(agent.session, ref.id)
      if (!proposal) return { status: 'unavailable', reason: 'missing' }
      if (proposal.phase !== 'draft' || proposal.revision !== ref.revision) return { status: 'conflict', proposal }
      const kind = this.kinds.get(proposal.kind)
      if (!kind?.active) return { status: 'unavailable', reason: 'kind-unavailable' }
      const next: BusinessProposal = {
        ...this.fieldsOf(proposal),
        revision: proposal.revision + 1,
        input: kind.validate(input),
        phase: 'draft',
      }
      this.append(agent.session, next)
      await this.flush(agent.session)
      return { status: 'updated', proposal: next }
    })
  }

  /**
   * Persist confirmation before executing its domain command; retry an interrupted attempt with its original identity.
   * @param agent - Native lookup of the displayed Session's live root.
   * @param ref - Exact draft revision; an already-authorized committing attempt can be resumed.
   * @param input - Confirmed fields; a committing attempt refuses changed fields.
   * @returns the settled suggestion, no-write conflict or an unconfirmed attempt safe to retry unchanged.
   */
  @Remote
  confirm(agent: Agent, ref: BusinessProposalRef, input: BusinessFields): Promise<BusinessActionResult> {
    if (this.isStopping() || !this.isLiveRoot(agent))
      return Promise.resolve({ status: 'unavailable', reason: 'closed' })
    if (!this.ctx.remoteAccess.allows({ kind: 'global' }))
      return Promise.resolve({ status: 'unavailable', reason: 'access-denied' })
    const proposal = this.proposalOf(agent.session, ref.id)
    const kind = proposal && this.kinds.get(proposal.kind)
    if (!kind?.active)
      return Promise.resolve({ status: 'unavailable', reason: proposal ? 'kind-unavailable' : 'missing' })
    const operation = this.enqueue(agent, ref.id, async () => {
      const current = this.proposalOf(agent.session, ref.id)
      if (!current) return { status: 'unavailable', reason: 'missing' }
      if (current.phase === 'applied' || current.phase === 'dismissed') {
        await this.flush(agent.session)
        await this.continueApplied(agent,current)
        return { status: 'updated', proposal: current }
      }
      if (this.ctx.sandboxPolicy.resolve({ session: agent.session }).mode === 'read-only')
        return { status: 'unavailable', reason: 'read-only' }
      const normalized = kind.validate(input)
      if (
        (current.phase === 'draft' && current.revision !== ref.revision) ||
        (current.phase === 'committing' && !isDeepStrictEqual(current.input, normalized))
      )
        return { status: 'conflict', proposal: current }
      const pending: BusinessProposal & { phase: 'committing' } =
        current.phase === 'committing'
          ? current
          : {
            ...this.fieldsOf(current),
            revision: current.revision + 1,
            input: normalized,
            phase: 'committing',
            commandId: brandString<BusinessCommandId>(randomUUID()),
          }
      if (current.phase !== 'committing') this.append(agent.session, pending)
      await this.flush(agent.session)
      try {
        const result = await this.ctx.agents.withInitiator(agent, () => kind.execute(pending.input, pending.commandId))
        const next: BusinessProposal =
          result.status === 'applied' || result.status === 'noop'
            ? {
              ...this.fieldsOf(pending),
              revision: pending.revision + 1,
              phase: 'applied',
              commandId: pending.commandId,
              receipt: kind.followup
                ? { ...result,output:{ ...result.output,requestFollowup:true } } : result,
            }
            : { ...this.fieldsOf(pending), revision: pending.revision + 1, phase: 'draft', failure: result }
        this.append(agent.session, next)
        await this.flush(agent.session)
        await this.continueApplied(agent, next)
        return { status: 'updated', proposal: next }
      } catch (error) {
        this.ctx.logger.warn('Business confirmation %s has an unconfirmed outcome: %s', pending.id, String(error))
        return { status: 'unconfirmed', proposal: pending }
      }
    })
    this.track(kind, operation)
    return operation
  }

  /**
   * Persist an explicitly reviewed continuation without executing or replacing its command.
   * @param agent - Native lookup of the displayed Session's live root.
   * @param ref - Exact committing revision reviewed by the user.
   * @param input - Replacement fields accepted only by the owning kind's read-only validator.
   * @returns the checkpointed committing proposal, a revision conflict or an availability decision.
   */
  @Remote
  reviewPending(agent: Agent, ref: BusinessProposalRef, input: BusinessFields): Promise<BusinessActionResult> {
    if (this.isStopping() || !this.isLiveRoot(agent))
      return Promise.resolve({ status: 'unavailable', reason: 'closed' })
    if (!this.ctx.remoteAccess.allows({ kind: 'global' }))
      return Promise.resolve({ status: 'unavailable', reason: 'access-denied' })
    const proposal = this.proposalOf(agent.session, ref.id)
    const kind = proposal && this.kinds.get(proposal.kind)
    if (!kind?.active)
      return Promise.resolve({ status: 'unavailable', reason: proposal ? 'kind-unavailable' : 'missing' })
    const operation = this.enqueue(agent, ref.id, async () => {
      const current = this.proposalOf(agent.session, ref.id)
      if (!current) return { status: 'unavailable', reason: 'missing' }
      if (current.phase !== 'committing') return { status: 'conflict', proposal: current }
      if (this.ctx.sandboxPolicy.resolve({ session: agent.session }).mode === 'read-only')
        return { status: 'unavailable', reason: 'read-only' }
      if (!this.kinds.get(current.kind)?.active) return { status: 'unavailable', reason: 'kind-unavailable' }
      if (!kind.reviewPending)
        throw new RemoteError('business/invalid-input', 'This suggestion kind cannot review a pending command', {})
      const normalized = kind.validate(input)
      if (current.revision !== ref.revision) {
        if (current.pendingReview?.fromRevision !== ref.revision || !isDeepStrictEqual(current.input, normalized))
          return { status: 'conflict', proposal: current }
        await this.flush(agent.session)
        return { status: 'updated', proposal: current }
      }
      await kind.reviewPending(current.input, normalized, current.commandId)
      if (this.isStopping() || !this.isLiveRoot(agent)) return { status: 'unavailable', reason: 'closed' }
      if (!this.kinds.get(current.kind)?.active) return { status: 'unavailable', reason: 'kind-unavailable' }
      if (!this.ctx.remoteAccess.allows({ kind: 'global' })) return { status: 'unavailable', reason: 'access-denied' }
      if (this.ctx.sandboxPolicy.resolve({ session: agent.session }).mode === 'read-only')
        return { status: 'unavailable', reason: 'read-only' }
      const latest = this.proposalOf(agent.session, ref.id)
      if (!latest) return { status: 'unavailable', reason: 'missing' }
      if (latest !== current) return { status: 'conflict', proposal: latest }
      const next: BusinessProposal = {
        ...this.fieldsOf(current),
        revision: current.revision + 1,
        input: normalized,
        phase: 'committing',
        commandId: current.commandId,
        pendingReview: { fromRevision: current.revision },
      }
      this.append(agent.session, next)
      await this.flush(agent.session)
      return { status: 'updated', proposal: next }
    })
    this.track(kind, operation)
    return operation
  }

  /**
   * Dismiss only an uncommitted draft; an uncertain command must be reconciled first.
   * @param agent - Native lookup of the displayed Session's live root.
   * @param ref - Exact displayed suggestion revision.
   * @returns the dismissal or a conflict retaining the current suggestion.
   */
  @Remote
  dismiss(agent: Agent, ref: BusinessProposalRef): Promise<BusinessActionResult> {
    return this.enqueue(agent, ref.id, async () => {
      const proposal = this.proposalOf(agent.session, ref.id)
      if (!proposal) return { status: 'unavailable', reason: 'missing' }
      if (proposal.phase === 'dismissed') return { status: 'updated', proposal }
      if (proposal.phase !== 'draft' || proposal.revision !== ref.revision) return { status: 'conflict', proposal }
      const next: BusinessProposal = { ...this.fieldsOf(proposal), revision: proposal.revision + 1, phase: 'dismissed' }
      this.append(agent.session, next)
      await this.flush(agent.session)
      return { status: 'updated', proposal: next }
    })
  }

  /**
   * Register the host storage maintenance port exposed to the Settings UI.
   * @param port - Lifecycle-owned retention and local backup provider.
   * @returns disposer detaching the port on plugin unload.
   */
  registerMaintenance(port: BusinessMaintenancePort): () => void {
    if (this.isStopping()) throw new Error('Business confirmation service is stopping')
    this.maintenancePort = port
    return () => {
      if (this.maintenancePort === port) this.maintenancePort = null
    }
  }

  /**
   * Read the current storage maintenance status and recent verified local backups.
   * @returns maintenance availability, last run metadata, and backup summaries.
   */
  @Remote
  async maintenanceOverview(): Promise<BusinessMaintenanceOverview> {
    if (this.isStopping() || !this.ctx.remoteAccess.allows({ kind: 'global' }) || !this.maintenancePort) {
      return { available: false, lastRunAt: null, lastError: null, lastDeleted: null, backups: [] }
    }
    const port = this.maintenancePort
    const status = port.status()
    const backups = await port.listManagedBackups(10)
    return {
      available: true,
      lastRunAt: status.lastRunAt,
      lastError: status.lastError,
      lastDeleted: status.lastSummary?.totalDeleted ?? null,
      backups: backups.map(item => ({
        name: item.name,
        createdAt: item.createdAt,
        databases: [...item.databases],
        fileCount: item.fileCount,
        totalBytes: item.totalBytes,
      })),
    }
  }

  /**
   * Trigger one bounded history-retention pass over local True North SQLite stores.
   * @returns per-table deletion counts or an explicit unavailable reason.
   */
  @Remote
  pruneStorage(): Promise<BusinessMaintenancePruneResult> {
    if (this.isStopping()) return Promise.resolve({ status: 'unavailable', reason: 'closed' })
    if (!this.ctx.remoteAccess.allows({ kind: 'global' }))
      return Promise.resolve({ status: 'unavailable', reason: 'access-denied' })
    const port = this.maintenancePort
    if (!port) return Promise.resolve({ status: 'unavailable', reason: 'not-configured' })
    return this.schedule('maintenance:prune', async () => {
      if (this.isStopping()) return { status: 'unavailable', reason: 'closed' } as const
      const summary = await port.pruneNow()
      return {
        status: 'ok' as const,
        totalDeleted: summary.totalDeleted,
        scannedDatabases: [...summary.scannedDatabases],
        deletedByTable: { ...summary.deletedByTable },
      }
    })
  }

  /**
   * Create and SHA-256-verify a timestamped local backup inside the product's managed backups folder.
   * @returns verified backup summary or an explicit unavailable reason.
   */
  @Remote
  createLocalBackup(): Promise<BusinessMaintenanceBackupResult> {
    if (this.isStopping()) return Promise.resolve({ status: 'unavailable', reason: 'closed' })
    if (!this.ctx.remoteAccess.allows({ kind: 'global' }))
      return Promise.resolve({ status: 'unavailable', reason: 'access-denied' })
    const port = this.maintenancePort
    if (!port) return Promise.resolve({ status: 'unavailable', reason: 'not-configured' })
    return this.schedule('maintenance:backup', async () => {
      if (this.isStopping()) return { status: 'unavailable', reason: 'closed' } as const
      const backup = await port.createManagedBackup()
      return {
        status: 'ok' as const,
        backup: {
          name: backup.name,
          createdAt: backup.createdAt,
          databases: [...backup.databases],
          fileCount: backup.fileCount,
          totalBytes: backup.totalBytes,
        },
      }
    })
  }

  private enqueue(
    agent: Agent,
    id: BusinessProposalId,
    run: () => Promise<BusinessActionResult>,
  ): Promise<BusinessActionResult> {
    if (this.isStopping() || !this.isLiveRoot(agent))
      return Promise.resolve({ status: 'unavailable', reason: 'closed' })
    if (!this.ctx.remoteAccess.allows({ kind: 'global' }))
      return Promise.resolve({ status: 'unavailable', reason: 'access-denied' })
    const key = JSON.stringify([agent.id, id])
    return this.schedule(key, async () => {
      if (!this.isLiveRoot(agent)) return { status: 'unavailable', reason: 'closed' } as const
      return run()
    })
  }

  private schedule<T>(key: string, run: () => Promise<T>): Promise<T> {
    const previous = this.operations.get(key)
    const operation = (
      previous
        ? previous.then(
          () => {},
          () => {},
        )
        : Promise.resolve()
    ).then(run)
    this.operations.set(key, operation)
    const release = (): void => {
      if (this.operations.get(key) === operation) this.operations.delete(key)
    }
    void operation.then(release, release)
    return operation
  }

  private track(kind: RegisteredKind, operation: Promise<unknown>): void {
    kind.operations.add(operation)
    const release = (): void => {
      kind.operations.delete(operation)
    }
    void operation.then(release, release)
  }

  private async continueApplied(agent: Agent, proposal: BusinessProposal): Promise<void> {
    if (proposal.phase !== 'applied' || this.isStopping()) return
    const kind = this.kinds.get(proposal.kind)
    const state = this.projection.stateOf(agent.session)
    if (!kind?.active || !kind.followup || state.view.failure || state.followups[proposal.commandId] !== proposal.id) return
    const id = proposal.receipt.output.id
    if (typeof id !== 'string') return
    try {
      agent.followup(createUserMessage({
        source: { kind: 'true-north-followup', commandId: proposal.commandId, form: 'notice', summary: 'Prepare next steps for review' },
        content: [{ type: 'text', text: kind.followup(id) }],
      }))
      await this.flush(agent.session)
    } catch (error) {
      this.ctx.logger.warn('Business record saved. Follow-up could not be confirmed for %s: %s', proposal.id, String(error))
    }
  }

  private isLiveRoot(agent: Agent): boolean {
    return this.ctx.agents.get(agent.id) === agent && agent.session.header.origin !== 'subagent'
  }

  private proposalOf(session: Session, id: BusinessProposalId): BusinessProposal | undefined {
    const proposals = this.view(session).proposals
    return Object.hasOwn(proposals, id) ? proposals[id] : undefined
  }

  private fieldsOf(proposal: BusinessProposal) {
    const { id, revision, kind, title, turn, input } = proposal
    return { id, revision, kind, title, turn, input }
  }

  private append(session: Session, proposal: BusinessProposal): void {
    session.append('business/proposal', { kind: 'business/proposal', version: 1, proposal })
  }

  private async flush(session: Session): Promise<void> {
    try {
      if (await this.ctx.sessions.flush(session)) return
    } catch (error) {
      throw new RemoteError(
        'business/persistence',
        'Suggestion persistence failed; no new command may start until the checkpoint succeeds',
        {},
        { cause: error },
      )
    }
    throw new RemoteError('business/persistence', 'Suggestion confirmation requires durable Session storage', {})
  }
}

export default TrueNorthBusiness
