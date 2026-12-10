/** Stable ticket conversations borrow the native Session controller's lifecycle. */
import type { Agent } from '@deepseek-ai/dsh-agent'
import { SessionId } from '@deepseek-ai/dsh-session'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import type SessionController from '@deepseek-ai/dsh-api-session-controller'
import type { WorkflowConflictBeginResult, WorkflowConflictBinding, WorkflowConflictOpenResult } from './types.ts'

type Unavailable = Exclude<WorkflowConflictBeginResult, { status: 'started' | 'existing' }>
type Begin = (agent: Agent, binding: WorkflowConflictBinding) => Promise<WorkflowConflictBeginResult>
interface Options {
  controller: Pick<SessionController, 'create' | 'resolveAgent'>
  presetId: string
  check: (binding: WorkflowConflictBinding) => Promise<Unavailable | null>
}

/** Coalesce opening and drain admitted requests before releasing the native controller. */
export class ConflictConversations {
  private readonly pending = new Map<SessionId, Promise<WorkflowConflictOpenResult>>()
  private stopping = false

  /** @param options - Native creation/restoration and authority operations; no Agent handle is retained. */
  constructor(private readonly options: Options) {}

  /**
   * Open the same native conversation for an exact selected ticket version.
   * @param binding - User-reviewed ticket identity and version, copied at admission.
   * @param begin - Request-bound authority operation preserving the caller's attribution.
   * @returns durable admission or the existing conversation, without applying a decision.
   */
  open(binding: WorkflowConflictBinding, begin: Begin): Promise<WorkflowConflictOpenResult> {
    if (this.isStopping()) return Promise.resolve({ status: 'unavailable' })
    const selected = { ticketId: binding.ticketId, revision: binding.revision }
    const sessionId = SessionId(`workflow-conflict-${selected.ticketId}-v${selected.revision}`)
    const existing = this.pending.get(sessionId)
    if (existing) return existing
    const operation = this.perform(sessionId, selected, begin)
    this.pending.set(sessionId, operation)
    const release = (): void => {
      if (this.pending.get(sessionId) === operation) this.pending.delete(sessionId)
    }
    void operation.then(release, release)
    return operation
  }

  /** Stop new conversation admission and drain accepted opens. @returns settlement of every admitted open. */
  async dispose(): Promise<void> {
    this.stopping = true
    await Promise.allSettled([...this.pending.values()])
  }

  private isStopping(): boolean {
    return this.stopping
  }

  private async perform(
    sessionId: SessionId,
    binding: WorkflowConflictBinding,
    begin: Begin,
  ): Promise<WorkflowConflictOpenResult> {
    const { controller } = this.options
    let resolved = await controller.resolveAgent(sessionId)
    if (this.isStopping()) return { status: 'unavailable' }
    if ('error' in resolved) {
      if (resolved.error.code !== 'session/not-found') throw resolved.error
      const failure = await this.options.check(binding)
      if (this.isStopping()) return { status: 'unavailable' }
      if (failure) return failure
      const created = await controller.create({ sessionId, agentPreset: this.options.presetId })
      if (this.isStopping() || created.sessionId !== sessionId) return { status: 'unavailable' }
      resolved = await controller.resolveAgent(sessionId)
      if (this.isStopping()) return { status: 'unavailable' }
      if ('error' in resolved) throw resolved.error
    }
    const result = await begin(resolved.agent, binding)
    const status = result.status
    switch (status) {
      case 'started': return { status, sessionId }
      case 'existing': return { status, sessionId }
      case 'conflict': return { status, actualRevision: result.actualRevision }
      case 'unavailable': return { status }
      default: return assertNever(status)
    }
  }
}
