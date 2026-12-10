/** Native, ticket-bound assistance; the Workflow executor alone applies human decisions. */
import { Context, FiberState, Service } from '@deepseek-ai/cordis'
import schema from '@deepseek-ai/schemastery'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import { Remote, RemoteError, TypertRemoteService, principalOf } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-api-remote-access'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import { ToolContextUnavailableError, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { WorkflowConflictTicket } from '@deepseek-ai/dsh-true-north-workflow/types'
import { assistanceProjection, type AssistanceState } from './projection.ts'
import { ConflictConversations } from './conversations.ts'
import { registerAssistanceTools } from './tools.ts'
import { conflictTools, isConflictExecution, requiredConflictTools } from './tool-policy.ts'
import type {
  WorkflowConflictAssistanceView,
  WorkflowConflictBeginResult,
  WorkflowConflictBinding,
  WorkflowConflictOpenResult,
} from './types.ts'

/** Deployment-owned preset selection and complete-response limits. */
export interface Config {
  /** Native preset whose independent child policy restricts this Agent to assistance tools. */
  presetId: string
  /** Complete returned JSON and persisted presentation metadata budget in UTF-8 bytes. */
  maxOutputBytes: number
  /** Maximum characters in a model-authored explanation. */
  maxReasonChars: number
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Native conflict conversations and proposal-only tools. */ trueNorthWorkflowAssist: TrueNorthWorkflowAssist
  }
}

/** Bind native conversations without acquiring another Agent or command runtime. */
export class TrueNorthWorkflowAssist extends TypertRemoteService {
  static inject = [
    'agents',
    'sessions',
    'sessionPersistence',
    'sessionProjections',
    'tools',
    'trueNorthWorkflow',
    'remoteAccess',
    'agentPresets',
  ]
  static Config: schema<Config> = schema.object({
    presetId: schema.string().required(),
    maxOutputBytes: schema.number().min(1024).step(1).default(16384),
    maxReasonChars: schema.number().min(1).step(1).default(2000),
  })
  private projection: ProjectionHandle<AssistanceState> | undefined
  private readonly operations = new Map<
    Agent,
    { binding: WorkflowConflictBinding; operation: Promise<WorkflowConflictBeginResult> }
  >()
  private readonly owner: Context['fiber']
  private closing = false
  private conversations: ConflictConversations | undefined

  /** @param ctx - Owner of tools, projection and admitted Session operations.
   * @param config - Native preset identity and bounded output settings.
   */
  constructor(
    ctx: Context,
    private readonly config: Config,
  ) {
    super(ctx, 'trueNorthWorkflowAssist')
    this.owner = ctx.fiber
    ctx.inject(['sessionController'], (scope) => {
      const conversations = new ConflictConversations({
        controller: scope.sessionController,
        presetId: config.presetId,
        check: async (binding) => {
          const { tickets } = await this.ctx.trueNorthWorkflow.snapshot()
          const ticket = tickets.find(value => value.id === binding.ticketId)
          if (!ticket || ticket.status !== 'open') return { status: 'unavailable' }
          return ticket.revision === binding.revision ? null : { status: 'conflict', actualRevision: ticket.revision }
        },
      })
      scope.effect(() => {
        this.conversations = conversations
        return async () => {
          if (this.conversations === conversations) this.conversations = undefined
          await conversations.dispose()
        }
      }, 'workflow assistance: native conversation opener')
    })
    ctx.effect(
      () => async () => {
        this.closing = true
        await Promise.allSettled([...this.operations.values()].map(value => value.operation))
      },
      'workflow assistance: drain Session operations',
    )
  }

  /** Await historical binding recovery before exposing tools or Session methods. */
  async [Service.init](): Promise<void> {
    this.projection = await this.ctx.sessionProjections.register(assistanceProjection)
    if (this.isStopping()) return
    registerAssistanceTools(this.ctx, this.config, execution => this.requireTicket(execution))
    this.ctx.tools.guard((execution) => {
      const agent = execution.agent
      if (!agent) return
      const view = this.view(agent.session)
      if (!view.restricted) return
      if (!isConflictExecution(execution) || !this.hasAuthority(agent))
        return 'This conflict conversation requires its own binding to read evidence and business records or suggest a decision for human review.'
    })
  }

  /**
   * Read the prepared, fixed-size binding without performing history I/O.
   * @param session - Native Session whose projection preparation has completed.
   * @returns its binding; inherited copies carry restrictions and no ticket authority.
   */
  view(session: Session): WorkflowConflictAssistanceView {
    if (!this.projection) throw new ToolContextUnavailableError('Conflict assistance is preparing.')
    return this.projection.stateOf(session).view
  }

  /**
   * Check live, root-owned binding authority without history I/O or business writes.
   * @param agent - Native caller, absent outside an Agent execution.
   * @returns false during preparation, shutdown or for unbound, inherited and incompatible Sessions.
   */
  hasAuthority(agent: Agent | undefined): boolean {
    if (
      !this.projection ||
      this.isStopping() ||
      !agent ||
      !this.isRoot(agent) ||
      this.ctx.agentPresets.presetForSession(agent.session) !== this.config.presetId
    )
      return false
    const view = this.projection.stateOf(agent.session).view
    return view.binding !== null && view.failure === null
  }

  /**
   * Create or reopen the native conversation for one user-selected ticket version.
   * @param binding - Exact ticket and revision selected in the conflict panel.
   * @returns its durable Session identity, or a stale or unavailable result.
   */
  @Remote
  open(binding: WorkflowConflictBinding): Promise<WorkflowConflictOpenResult> {
    if (this.isStopping() || !this.ctx.remoteAccess.allows({ kind: 'global' }))
      return Promise.resolve({ status: 'unavailable' })
    return (
      this.conversations?.open(binding, (agent, selected) => this.begin(agent, selected)) ??
      Promise.resolve({ status: 'unavailable' })
    )
  }

  /**
   * Queue the owner-selected ticket into a fresh native assistance Session.
   * @param agent - Native lookup of the explicitly created conflict-preset Session.
   * @param binding - Exact ticket version selected by the user.
   * @returns a durable start, unchanged retry, stale ticket or unavailable context.
   */
  @Remote
  begin(agent: Agent, binding: WorkflowConflictBinding): Promise<WorkflowConflictBeginResult> {
    if (
      !this.projection ||
      this.isStopping() ||
      !this.isRoot(agent) ||
      !this.ctx.remoteAccess.allows({ kind: 'global' }) ||
      this.ctx.agentPresets.presetForSession(agent.session) !== this.config.presetId
    )
      return Promise.resolve({ status: 'unavailable' })
    const selected = { ticketId: binding.ticketId, revision: binding.revision }
    const pending = this.operations.get(agent)
    if (pending)
      return pending.binding.ticketId === selected.ticketId && pending.binding.revision === selected.revision
        ? pending.operation
        : Promise.resolve({ status: 'unavailable' })
    const state = this.projection.stateOf(agent.session),
      view = state.view
    const same =
      view.binding?.ticketId === selected.ticketId && view.binding.revision === selected.revision && !view.failure
    if (same && state.requested)
      return this.track(
        agent,
        selected,
        this.flush(agent.session).then(() => ({ status: 'existing' as const })),
      )
    if (
      (!same && view.restricted) ||
      agent.status !== 'idle' ||
      (!same &&
        (this.ctx.agents.turnBoundaryOf(agent.session).lastTurn !== 0 ||
          agent.inbox.nextTurn.length ||
          agent.inbox.nextStep.length))
    )
      return Promise.resolve({ status: 'unavailable' })
    const definitions = this.ctx.tools.definitions(agent)
    if (
      requiredConflictTools.some(name => !definitions.some(tool => tool.name === name)) ||
      definitions.some(tool => !conflictTools.includes(tool.name))
    )
      return Promise.resolve({ status: 'unavailable' })
    const principal = principalOf(this.ctx.invocation)
    let operation: Promise<WorkflowConflictBeginResult>
    try {
      operation = agent.runMaintenance(async (signal): Promise<WorkflowConflictBeginResult> => {
        if (!same) {
          const { tickets } = await this.ctx.trueNorthWorkflow.snapshot()
          signal.throwIfAborted()
          if (this.isStopping() || !this.isRoot(agent)) return { status: 'unavailable' }
          const ticket = tickets.find(value => value.id === selected.ticketId)
          if (!ticket || ticket.status !== 'open') return { status: 'unavailable' }
          if (ticket.revision !== selected.revision) return { status: 'conflict', actualRevision: ticket.revision }
          agent.session.append('workflow/conflict-assistance', {
            kind: 'workflow/conflict-assistance',
            version: 1,
            binding: selected,
          })
        }
        await this.flush(agent.session)
        signal.throwIfAborted()
        if (this.isStopping() || !this.isRoot(agent)) return { status: 'unavailable' }
        agent.followup(
          createUserMessage({
            source: {
              kind: 'true-north-workflow-conflict',
              ...selected,
              form: 'notice',
              summary: 'Workflow conflict investigation',
              ...(principal === undefined ? {} : { principal }),
            },
            content: [
              {
                type: 'text',
                text:
                  'Investigate this workflow conflict. Read the bound evidence, explain the issue in the user’s language and suggest a supported decision for human review. A suggestion does not resolve the conflict.\n' +
                  JSON.stringify(selected),
              },
            ],
          }),
        )
        await this.flush(agent.session)
        return { status: 'started' }
      })
    } catch (_error) {
      // Native maintenance admission throws synchronously when another activity owns the Agent.
      return Promise.resolve({ status: 'unavailable' })
    }
    return this.track(agent, selected, operation)
  }

  private async requireTicket(execution: ToolRunContext): Promise<{
    ticket: WorkflowConflictTicket
    snapshot: Awaited<ReturnType<Context['trueNorthWorkflow']['snapshot']>>
  }> {
    const agent = execution.agent
    if (!agent || !isConflictExecution(execution) || !this.hasAuthority(agent))
      throw new ToolContextUnavailableError('Use conflict assistance in its dedicated main conversation.')
    execution.signal.throwIfAborted()
    const view = this.view(agent.session)
    if (!view.binding || view.failure)
      throw new ToolContextUnavailableError('This conversation has no own conflict-ticket binding.')
    const snapshot = await this.ctx.trueNorthWorkflow.snapshot()
    execution.signal.throwIfAborted()
    if (this.isStopping()) throw new ToolContextUnavailableError('Conflict assistance is stopping.')
    const ticket = snapshot.tickets.find(value => value.id === view.binding?.ticketId)
    if (!ticket) throw new ToolContextUnavailableError('The bound conflict ticket is unavailable.')
    return { ticket, snapshot }
  }

  private isRoot(agent: Agent): boolean {
    return (
      this.ctx.agents.get(agent.id) === agent &&
      agent.session.header.origin !== 'subagent' &&
      !agent.session.header.isSeeded
    )
  }
  private isStopping(): boolean {
    if (this.closing) return true
    for (let fiber = this.owner; ; fiber = fiber.parent.fiber) {
      if (fiber.uid === null || fiber.state === FiberState.UNLOADING) return true
      if (fiber.parent.fiber === fiber) return false
    }
  }
  private track(
    agent: Agent,
    binding: WorkflowConflictBinding,
    operation: Promise<WorkflowConflictBeginResult>,
  ): Promise<WorkflowConflictBeginResult> {
    this.operations.set(agent, { binding, operation })
    const release = (): void => {
      if (this.operations.get(agent)?.operation === operation) this.operations.delete(agent)
    }
    void operation.then(release, release)
    return operation
  }
  private async flush(session: Session): Promise<void> {
    try {
      if (await this.ctx.sessions.flush(session)) return
    } catch (error) {
      throw new RemoteError(
        'workflow-assist/persistence',
        'Conflict conversation persistence failed; retry its unchanged start.',
        {},
        { cause: error },
      )
    }
    throw new RemoteError('workflow-assist/persistence', 'Conflict assistance requires durable Session storage.', {})
  }
}

export default TrueNorthWorkflowAssist
