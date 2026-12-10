/** Frozen-graph scheduling, explicit workspace adoption and revision-checked compensation. */
import { randomUUID } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import { assertNever, deepEqualJson, type JsonValue } from '@deepseek-ai/dsh-util-values'
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import { boundInputFor, workflowBindingErrors } from './bindings.ts'
import { topologicalNodeKeys } from './graph.ts'
import { validateExecutionGraph } from './composition-graph.ts'
import { redactWorkflowDiagnostic } from './diagnostic.ts'
import { workspaceCommandKey, nodeCommandKey } from './identity.ts'
import { nodeRowKey, type WorkflowTransaction } from './store.ts'
import type { WorkflowRuntime } from './runtime.ts'
import type * as T from './types.ts'

const success = (
  result: T.WorkflowCommandResult,
): result is Extract<T.WorkflowCommandResult, { status: 'applied' | 'noop' }> =>
  result.status === 'applied' || result.status === 'noop'
const active = (status: T.WorkflowPlanStatus): boolean =>
  ['running', 'awaiting_interaction', 'waiting_external', 'blocked_plugin', 'result_unknown'].includes(status)
const reject = (reason: string): T.WorkflowCommandResult => ({ status: 'rejected', code: 'precondition', reason })

/** Node and confirmation state derive exclusively from committed workflow records. */
export class WorkflowInstances {
  private readonly confirmingWorkspaces = new Set<T.WorkflowWorkspaceId>()

  constructor(private readonly runtime: WorkflowRuntime) {}

  private async planNodes(tx: WorkflowTransaction, plan: T.WorkflowPlan): Promise<T.WorkflowNodeState[]> {
    if (validateExecutionGraph(plan, this.runtime.registry.catalog(plan.pins)).length)
      throw new RemoteError('business-workflow/history-invalid', 'The frozen workflow graph failed validation', {})
    const states = (await tx.all('node')).filter(row => row.planId === plan.id)
    if (
      states.length !== plan.graph.nodes.length ||
      plan.graph.nodes.some(node => !states.some(state => state.nodeKey === node.key))
    )
      throw new RemoteError(
        'business-workflow/history-invalid',
        'A workflow plan is missing its complete node state',
        {},
      )
    return states
  }

  private commandForWorkspace(
    plan: T.WorkflowPlan,
    workspace: T.WorkflowWorkspace,
  ): { command: T.WorkflowDefinitionNode; confirmation: T.WorkflowWorkspaceContribution } {
    const anchor = plan.graph.nodes.find(node => node.key === workspace.nodeKey)
    const command =
      anchor?.kind === 'workspace'
        ? plan.graph.nodes.find(node => node.key === plan.graph.edges.find(edge => edge.from === anchor.key)?.to)
        : anchor
    const spec = plan.pins.workspaces[workspace.contributionId]
    if (
      !spec ||
      command?.kind !== 'command' ||
      command.contributionId !== workspace.commandId ||
      spec.producesCommand !== command.contributionId
    )
      throw new RemoteError(
        'business-workflow/history-invalid',
        'A confirmation does not match its frozen workflow action',
        {},
      )
    return { command, confirmation: spec }
  }

  private async refreshSources(planId: T.WorkflowPlanId): Promise<void> {
    const plan = await this.runtime.db.transaction(tx => tx.get('plan', planId))
    if (
      !plan ||
      plan.origin.kind !== 'composition' ||
      (!active(plan.status) && !['partial', 'conflict'].includes(plan.status)) ||
      plan.rollbackStartedAt
    )
      return
    if (validateExecutionGraph(plan, this.runtime.registry.catalog(plan.pins)).length)
      throw new RemoteError('business-workflow/history-invalid', 'The approved one-off graph failed validation', {})
    for (const node of plan.graph.nodes) {
      if (node.kind !== 'source' || this.runtime.lifetime.signal.aborted) continue
      const state = await this.runtime.db.transaction(tx => tx.get('node', nodeRowKey(planId, node.key)))
      if (!state || state.status === 'applied' || state.status === 'skipped') continue
      let source: T.WorkflowSourceWorkspace | null = null
      let problem: T.WorkflowSourceProblem | null = null
      let unavailable = false
      try {
        source = await this.runtime.registry.resolveWorkspace(node.workspace, this.runtime.lifetime.signal)
      } catch (error) {
        const code = remoteErrorOf(error)?.code
        if (code !== 'business-workflow/resource-unavailable' && code !== 'business-workflow/resource-read') throw error
        problem = { code: 'unavailable', detail: error instanceof Error ? error.message : String(error) }
        unavailable = true
      }
      if (!source && !problem) problem = { code: 'missing' }
      if (source?.phase === 'dismissed') problem = { code: 'dismissed' }
      if (source?.phase === 'applied' && !source.receipt) problem = { code: 'missingReceipt' }
      await this.runtime.db.transaction(async (tx) => {
        const current = await tx.get('plan', planId),
          currentState = await tx.get('node', nodeRowKey(planId, node.key))
        if (
          !current ||
          !currentState ||
          ['applied', 'skipped'].includes(currentState.status) ||
          current.rollbackStartedAt ||
          ['completed', 'cancelled', 'rolled_back'].includes(current.status)
        )
          return
        if (source && currentState.sourceRevision !== undefined && source.revision < currentState.sourceRevision) return
        const receipt = source?.phase === 'applied' && !problem ? source.receipt : null
        const next: T.WorkflowNodeState = {
          ...currentState,
          status: receipt ? 'applied' : unavailable ? 'blocked' : problem ? 'failed' : 'waiting',
          input: source?.input ?? currentState.input,
          output: receipt?.output ?? null,
          resource: receipt?.resource ?? null,
          sourceProblem: problem,
          ...(source ? { sourceRevision: source.revision, sourceTitle: source.title } : {}),
        }
        if (!deepEqualJson(next, currentState)) {
          await tx.put('node', nodeRowKey(planId, node.key), next)
          await tx.put('plan', planId, { ...current, revision: current.revision + 1 })
        }
      })
    }
    await this.updateStatus(planId)
  }

  /**
   * Claim eligible nodes in short transactions; domain execution never holds SQLite's writer.
   * @param planId - Frozen execution to advance.
   */
  async drive(planId: T.WorkflowPlanId): Promise<void> {
    await this.refreshSources(planId)
    while (!this.runtime.lifetime.signal.aborted) {
      const claim = await this.runtime.db.transaction(async (tx) => {
        const plan = await tx.get('plan', planId)
        if (!plan || !['running', 'awaiting_interaction', 'waiting_external'].includes(plan.status) || plan.rollbackStartedAt) return null
        if ((await tx.all('ticket')).some(row => row.planId === planId && row.status === 'open')) return null
        const states = await this.planNodes(tx, plan)
        const node = plan.graph.nodes
          .filter(candidate => candidate.kind !== 'source')
          .find((candidate) => {
            const state = states.find(row => row.nodeKey === candidate.key)
            if (state?.status !== 'pending') return false
            const predecessors = plan.graph.edges.filter(edge => edge.to === candidate.key)
            return (
              predecessors.length > 0 &&
              predecessors.every(
                edge =>
                  edge.from === 'start' ||
                  states.some(
                    row => row.nodeKey === edge.from && row.status === 'applied' && !row.outputIssues.length,
                  ),
              )
            )
          })
        if (!node) return null
        const state = states.find(row => row.nodeKey === node.key)
        if (!state)
          throw new RemoteError('business-workflow/history-invalid', 'The selected workflow node has no state', {})
        const context = {
          event: { payload: plan.eventPayload },
          nodes: Object.fromEntries(
            states
              .filter(row => row.status === 'applied')
              .map(row => [
                row.nodeKey,
                {
                  input: row.input,
                  output: row.output,
                  ...(row.resource ? { resource: row.resource } : {}),
                },
              ]),
          ),
        }
        const input = boundInputFor(node.key, plan.graph.bindings, context, node.config) as T.WorkflowFields
        const spec =
          node.kind === 'workspace'
            ? plan.pins.workspaces[node.contributionId]
            : node.kind === 'external'
              ? plan.pins.externals?.[node.contributionId]
              : plan.pins.commands[node.contributionId]
        const errors = spec ? this.runtime.registry.validate(spec.inputSchema, input) : ['Missing pinned capability']
        if (plan.origin.kind === 'composition')
          errors.push(...workflowBindingErrors(node.key, plan.graph.bindings, context))
        if (errors.length) {
          const result: T.WorkflowCommandResult = { status: 'rejected', code: 'validation', reason: errors.join('\n') }
          await tx.put('node', nodeRowKey(planId, node.key), { ...state, status: 'failed', input, lastResult: result })
          await tx.put('plan', planId, { ...plan, status: 'partial', revision: plan.revision + 1 })
          await this.openTicket(tx, plan, node.key, node.contributionId, result, null, 'command')
          return null
        }
        await tx.put('node', nodeRowKey(planId, node.key), {
          ...state,
          status: node.kind === 'workspace' || node.kind === 'external' ? 'waiting' : 'running',
          input,
        })
        if (node.kind === 'workspace') {
          const workspaceSpec = plan.pins.workspaces[node.contributionId]
          if (!workspaceSpec)
            throw new RemoteError('business-workflow/history-invalid', 'A confirmation has no pinned capability', {})
          const id = brandString<T.WorkflowWorkspaceId>(randomUUID())
          const workspace: T.WorkflowWorkspace = {
            id,
            planId,
            nodeKey: node.key,
            contributionId: node.contributionId,
            commandId: workspaceSpec.producesCommand,
            revision: 1,
            state: input,
            status: 'pending',
            adoptKey: workspaceCommandKey(id, workspaceSpec.producesCommand),
            submittedInput: null,
            attemptId: null,
            openedAt: null,
            adoptedAt: null,
            lastResult: null,
          }
          await tx.put('workspace', id, workspace)
          await tx.put('plan', planId, { ...plan, status: 'awaiting_interaction', revision: plan.revision + 1 })
          return { workspace: true as const }
        }
        return { workspace: false as const, plan, node, input }
      })
      if (!claim) {
        await this.updateStatus(planId)
        return
      }
      if (claim.workspace) continue
      if (claim.node.kind === 'external') {
        this.runtime.externals.start(planId, claim.node.key)
        continue
      }
      const result = await this.runtime.attempts.run(
        {
          commandId: claim.node.contributionId,
          input: claim.input,
          planId,
          nodeKey: claim.node.key,
          idempotencyKey: nodeCommandKey(planId, claim.node.key),
        },
        claim.plan.pins.commands[claim.node.contributionId],
      )
      await this.recordCommand(planId, claim.node.key, result)
      if (!success(result)) return
    }
  }

  private async recordCommand(
    planId: T.WorkflowPlanId,
    nodeKey: string,
    result: T.WorkflowCommandResult,
  ): Promise<void> {
    await this.runtime.db.transaction(async (tx) => {
      const plan = await tx.get('plan', planId),
        state = await tx.get('node', nodeRowKey(planId, nodeKey))
      const node = plan?.graph.nodes.find(row => row.key === nodeKey)
      if (!plan || !state || node?.kind !== 'command')
        throw new RemoteError('business-workflow/history-invalid', 'Workflow settlement has no owning graph node', {})
      const spec = plan.pins.commands[node.contributionId]
      const outputIssues =
        success(result) && spec?.outputSchema
          ? this.runtime.registry.validate(spec.outputSchema, result.output ?? null)
          : []
      if (success(result) && !spec?.readOnly && !result.resource)
        outputIssues.push('A committed write did not return its compensatable resource')
      const status: T.WorkflowNodeState['status'] = success(result)
        ? 'applied'
        : result.status === 'unconfirmed'
          ? 'unconfirmed'
          : result.status === 'unavailable'
            ? 'blocked'
            : result.status === 'conflict'
              ? 'conflict'
              : 'failed'
      await tx.put('node', nodeRowKey(planId, nodeKey), {
        ...state,
        status,
        lastResult: result,
        outputIssues,
        ...(success(result) ? { output: result.output ?? null, resource: result.resource ?? null } : {}),
      })
      if (
        plan.status === 'cancelled' ||
        plan.rollbackStartedAt !== null ||
        plan.status === 'rolling_back' ||
        plan.status === 'rolled_back'
      )
        return
      const next: T.WorkflowPlanStatus =
        result.status === 'unconfirmed'
          ? 'result_unknown'
          : result.status === 'unavailable'
            ? 'blocked_plugin'
            : result.status === 'conflict'
              ? 'conflict'
              : !success(result) || outputIssues.length
                ? 'partial'
                : 'running'
      await tx.put('plan', planId, { ...plan, status: next, revision: plan.revision + 1 })
      if (next === 'conflict' || next === 'partial') {
        const attempt = await tx.get('attempt', nodeCommandKey(planId, nodeKey))
        await this.openTicket(tx, plan, nodeKey, node.contributionId, result, attempt?.id ?? null, 'command')
      }
      await this.refreshStatus(tx, planId)
    })
  }

  private async updateStatus(planId: T.WorkflowPlanId): Promise<void> {
    await this.runtime.db.transaction(tx => this.refreshStatus(tx, planId))
  }

  /**
   * Refresh external waiting and resume dependants only after a validated completion commits.
   * @param planId - Frozen owner of the observed operation.
   * @param advance - Whether a completed external node can release downstream work.
   */
  async externalChanged(planId: T.WorkflowPlanId, advance: boolean): Promise<void> {
    await this.updateStatus(planId)
    if (advance) this.runtime.schedule()
  }

  private async refreshStatus(tx: WorkflowTransaction, planId: T.WorkflowPlanId): Promise<void> {
    const plan = await tx.get('plan', planId)
    if (!plan || ['completed', 'cancelled', 'rolled_back'].includes(plan.status) || plan.rollbackStartedAt) return
    const states = await this.planNodes(tx, plan)
    const tickets = (await tx.all('ticket')).filter(row => row.planId === planId && row.status === 'open')
    const confirming = (await tx.all('workspace')).some(row => row.planId === planId && row.status === 'confirming')
    const status: T.WorkflowPlanStatus =
      states.some(row => row.status === 'unconfirmed') || confirming
        ? 'result_unknown'
        : states.some(row => row.status === 'conflict') || tickets.some(row => row.result.status === 'conflict')
          ? 'conflict'
          : tickets.length || states.some(row => row.status === 'failed' || row.outputIssues.length)
            ? 'partial'
            : states.some(row => row.status === 'blocked')
              ? 'blocked_plugin'
              : states.some(row => row.status === 'running')
                ? 'running'
                : states.some(row => row.status === 'waiting' && !plan.graph.nodes.some(
                  node => node.key === row.nodeKey && node.kind === 'external'))
                  ? 'awaiting_interaction'
                  : states.some(row => row.status === 'waiting')
                    ? 'waiting_external'
                    : states.every(row => row.status === 'applied')
                      ? 'completed'
                      : states.some(row => row.status === 'pending')
                        ? 'running'
                        : 'partial'
    if (plan.status !== status)
      await tx.put('plan', planId, {
        ...plan,
        status,
        revision: plan.revision + 1,
        completedAt: status === 'completed' ? new Date().toISOString() : plan.completedAt,
      })
  }

  /**
   * Save reviewed fields without executing the paired command.
   * @param id - Editable workspace.
   * @param revision - User-reviewed version.
   * @param fields - Full reviewed draft.
   * @returns a CAS update; an uncertain submission cannot be edited.
   */
  async saveWorkspace(
    id: T.WorkflowWorkspaceId,
    revision: number,
    fields: T.WorkflowFields,
  ): Promise<T.WorkflowMutationResult<T.WorkflowWorkspace>> {
    return this.runtime.db.transaction(async (tx) => {
      const value = await tx.get('workspace', id)
      if (!value) return { status: 'notFound' }
      if (value.revision !== revision || !['pending', 'open'].includes(value.status))
        return { status: 'conflict', actualRevision: value.revision }
      const next: T.WorkflowWorkspace = {
        ...value,
        state: fields,
        status: 'open',
        revision: value.revision + 1,
        openedAt: value.openedAt ?? new Date().toISOString(),
      }
      await tx.put('workspace', id, next)
      return { status: 'updated', value: next }
    })
  }

  /**
   * Admit only the workspace's paired action, after freezing its exact reviewed input.
   * @param id - Durable confirmation identity.
   * @param revision - Exact editable version; exact retries of an uncertain submission retain their authority.
   * @param input - User-reviewed fields.
   * @returns one command settlement; failures never silently unfreeze unknown effects.
   */
  async confirm(
    id: T.WorkflowWorkspaceId,
    revision: number,
    input: T.WorkflowFields,
  ): Promise<T.WorkflowCommandResult> {
    const admitted = await this.runtime.db.transaction(async (tx) => {
      const workspace = await tx.get('workspace', id)
      if (!workspace) return { result: { status: 'notFound' } satisfies T.WorkflowCommandResult }
      const plan = await tx.get('plan', workspace.planId)
      if (!plan) throw new RemoteError('business-workflow/history-invalid', 'A confirmation has no owning plan', {})
      const { command: node, confirmation } = this.commandForWorkspace(plan, workspace)
      if (workspace.status === 'adopted') {
        if (!deepEqualJson(workspace.submittedInput, input))
          return { result: reject('An adopted confirmation cannot change its reviewed input') }
        const attempt = await tx.get('attempt', workspace.adoptKey)
        return {
          result:
            attempt?.result && success(attempt.result)
              ? ({ ...attempt.result, status: 'noop', reason: 'idempotentReplay' } satisfies T.WorkflowCommandResult)
              : reject('The adopted receipt is unavailable'),
        }
      }
      if (plan.rollbackStartedAt || ['cancelled', 'rolled_back', 'completed'].includes(plan.status))
        return { result: reject('This workflow is not accepting confirmations') }
      if (workspace.status === 'confirming') {
        if (!deepEqualJson(workspace.submittedInput, input))
          return { result: { status: 'unconfirmed', reason: 'execution' } satisfies T.WorkflowCommandResult }
      } else {
        if (!['running', 'awaiting_interaction', 'waiting_external'].includes(plan.status))
          return { result: reject('Resolve paused workflow actions before confirming another step') }
        if (!['pending', 'open'].includes(workspace.status) || workspace.revision !== revision)
          return {
            result: {
              status: 'conflict',
              expectedRevision: String(revision),
              actualRevision: String(workspace.revision),
              reason: 'The confirmation draft changed',
            } satisfies T.WorkflowCommandResult,
          }
        const errors = this.runtime.registry.validate(confirmation.inputSchema, input)
        if (errors.length)
          return {
            result: {
              status: 'rejected',
              code: 'validation',
              reason: errors.join('\n'),
            } satisfies T.WorkflowCommandResult,
          }
        await tx.put('workspace', id, {
          ...workspace,
          status: 'confirming',
          state: input,
          submittedInput: input,
          revision: workspace.revision + 1,
        })
      }
      return { workspace, plan, node }
    })
    if ('result' in admitted) return admitted.result
    const { workspace, plan, node } = admitted
    this.confirmingWorkspaces.add(id)
    let result: T.WorkflowCommandResult
    try {
      result = await this.runtime.attempts.run(
        {
          commandId: node.contributionId,
          input,
          idempotencyKey: workspace.adoptKey,
          workspaceId: workspace.id,
          planId: plan.id,
          nodeKey: node.key,
        },
        plan.pins.commands[node.contributionId],
      )
      await this.runtime.db.transaction(async (tx) => {
        const current = await tx.get('workspace', id),
          currentPlan = await tx.get('plan', plan.id)
        const state = await tx.get('node', nodeRowKey(plan.id, node.key))
        if (!current || !currentPlan || !state || current.status === 'adopted') return
        const attempt = await tx.get('attempt', workspace.adoptKey)
        if (success(result)) {
          const schema = plan.pins.commands[node.contributionId]?.outputSchema
          const outputIssues = schema ? this.runtime.registry.validate(schema, result.output ?? null) : []
          if (!plan.pins.commands[node.contributionId]?.readOnly && !result.resource)
            outputIssues.push('A committed write did not return its compensatable resource')
          await tx.put('workspace', id, {
            ...current,
            status: 'adopted',
            attemptId: attempt?.id ?? null,
            lastResult: result,
            adoptedAt: new Date().toISOString(),
            revision: current.revision + 1,
          })
          if (workspace.nodeKey !== node.key) {
            const anchor = await tx.get('node', nodeRowKey(plan.id, workspace.nodeKey))
            if (!anchor)
              throw new RemoteError('business-workflow/history-invalid', 'The confirmation anchor is missing', {})
            await tx.put('node', nodeRowKey(plan.id, workspace.nodeKey), {
              ...anchor,
              status: 'applied',
              output: input,
              resource: result.resource ?? null,
            })
          }
          await tx.put('node', nodeRowKey(plan.id, node.key), {
            ...state,
            status: 'applied',
            input,
            output: result.output ?? null,
            resource: result.resource ?? null,
            lastResult: result,
            outputIssues,
          })
          await tx.put('plan', plan.id, {
            ...currentPlan,
            status: outputIssues.length ? 'partial' : 'running',
            revision: currentPlan.revision + 1,
          })
          if (outputIssues.length)
            await this.openTicket(tx, plan, node.key, node.contributionId, result, attempt?.id ?? null, 'command')
        } else if (result.status === 'unconfirmed') {
          await tx.put('workspace', id, { ...current, lastResult: result, attemptId: attempt?.id ?? null })
          await tx.put('plan', plan.id, { ...currentPlan, status: 'result_unknown', revision: currentPlan.revision + 1 })
        } else if (current.status === 'confirming') {
          await tx.put('workspace', id, {
            ...current,
            status: 'open',
            lastResult: result,
            submittedInput: null,
            attemptId: attempt?.id ?? null,
            revision: current.revision + 1,
          })
          await tx.put('plan', plan.id, {
            ...currentPlan,
            status: 'awaiting_interaction',
            revision: currentPlan.revision + 1,
          })
        }
        await this.refreshStatus(tx, plan.id)
      })
    } finally {
      this.confirmingWorkspaces.delete(id)
    }
    if (success(result)) await this.drive(plan.id)
    return result
  }

  /**
   * Reconcile already admitted commands and confirmations.
   * @param planId - Resumable plan.
   * @returns after exact command and confirmation receipts have been reconciled.
   */
  async recover(planId: T.WorkflowPlanId): Promise<void> {
    const data = await this.runtime.db.transaction(async (tx) => {
      const plan = await tx.get('plan', planId)
      if (!plan) return null
      return {
        plan,
        states: await this.planNodes(tx, plan),
        workspaces: (await tx.all('workspace')).filter(row => row.planId === planId),
      }
    })
    if (
      !data ||
      !(active(data.plan.status) || ['partial', 'conflict'].includes(data.plan.status)) ||
      data.plan.rollbackStartedAt
    )
      return
    for (const workspace of data.workspaces) {
      if (workspace.status === 'confirming' && workspace.submittedInput && !this.confirmingWorkspaces.has(workspace.id))
        await this.confirm(workspace.id, workspace.revision, workspace.submittedInput)
    }
    for (const state of data.states) {
      if (this.runtime.lifetime.signal.aborted) return
      const node = data.plan.graph.nodes.find(row => row.key === state.nodeKey)
      if (node?.kind === 'external' && (['running', 'waiting', 'blocked', 'unconfirmed'].includes(state.status) ||
        (state.status === 'failed' && state.externalReference !== undefined))) {
        this.runtime.externals.start(planId, node.key)
        continue
      }
      if (!['running', 'blocked', 'unconfirmed'].includes(state.status)) continue
      if (node?.kind !== 'command') continue
      // Atomically claim the command node as 'running' before invoking it so concurrent rollback() cannot overlap.
      const admitted = await this.runtime.db.transaction(async (tx) => {
        const currentPlan = await tx.get('plan', planId)
        const currentState = await tx.get('node', nodeRowKey(planId, node.key))
        if (
          !currentPlan ||
          !currentState ||
          currentPlan.status === 'cancelled' ||
          currentPlan.rollbackStartedAt !== null ||
          currentPlan.status === 'rolling_back' ||
          currentPlan.status === 'rolled_back' ||
          !['running', 'blocked', 'unconfirmed'].includes(currentState.status)
        )
          return false
        if (currentState.status === 'blocked') {
          await tx.put('node', nodeRowKey(planId, node.key), { ...currentState, status: 'running' })
        }
        return true
      })
      if (!admitted) continue
      const result = await this.runtime.attempts.run(
        {
          commandId: node.contributionId,
          input: state.input ?? {},
          planId,
          nodeKey: node.key,
          idempotencyKey: nodeCommandKey(planId, node.key),
        },
        data.plan.pins.commands[node.contributionId],
      )
      await this.recordCommand(planId, node.key, result)
    }
    await this.drive(planId)
  }

  private redact(value: JsonValue): JsonValue {
    return redactWorkflowDiagnostic(value, this.runtime.config)
  }

  private async openTicket(
    tx: WorkflowTransaction,
    plan: T.WorkflowPlan,
    nodeKey: string,
    commandId: T.WorkflowContributionId,
    result: T.WorkflowCommandResult,
    attemptId: T.WorkflowAttemptId | null,
    phase: 'command' | 'compensation',
  ): Promise<void> {
    const previous = (await tx.all('ticket')).find(
      row => row.planId === plan.id && row.nodeKey === nodeKey && row.status === 'open',
    )
    if (previous && previous.phase !== phase)
      await tx.put('ticket', previous.id, { ...previous, status: 'resolved', revision: previous.revision + 1 })
    const allowedActions: T.ConflictAction[] = ['cancelPlan']
    if (result.status === 'conflict' && result.actualRevision) allowedActions.push('retryWithRevision')
    if (phase === 'command') {
      if (!success(result) || result.resource || plan.pins.commands[commandId]?.readOnly)
        allowedActions.push('skipEdge')
      if (!success(result) && Object.values(plan.pins.workspaces).some(spec => spec.producesCommand === commandId))
        allowedActions.push('openInteraction')
      if (this.runtime.registry.canReadCurrent(commandId)) allowedActions.push('acceptCurrent')
    }
    const same = previous?.phase === phase ? previous : undefined
    const value: T.WorkflowConflictTicket = {
      id: same?.id ?? brandString<T.WorkflowTicketId>(randomUUID()),
      revision: (same?.revision ?? 0) + 1,
      planId: plan.id,
      nodeKey,
      commandId,
      attemptId,
      phase,
      result,
      diagnostic: this.redact(JSON.parse(JSON.stringify(result)) as JsonValue),
      allowedActions,
      status: 'open',
      openedAt: null,
    }
    await tx.put('ticket', value.id, value)
  }

  /**
   * Apply a supported conflict decision without abandoning unknown effects.
   * @param input - Exact conflict version and explicit user decision.
   * @returns the decision result; unknown effects expose no editable conflict action.
   */
  async resolve(input: {
    ticketId: T.WorkflowTicketId
    revision: number
    action: T.ConflictAction
    expectedRevision?: string
  }): Promise<T.WorkflowCommandResult> {
    const prepared = await this.runtime.db.transaction(async (tx) => {
      const ticket = await tx.get('ticket', input.ticketId)
      if (!ticket || ticket.status !== 'open') return { result: reject('This conflict is no longer open') }
      if (ticket.revision !== input.revision)
        return {
          result: {
            status: 'conflict',
            expectedRevision: String(input.revision),
            actualRevision: String(ticket.revision),
            reason: 'The conflict evidence changed',
          } satisfies T.WorkflowCommandResult,
        }
      if (!ticket.allowedActions.includes(input.action))
        return { result: reject('This decision is not supported by the selected action') }
      const plan = await tx.get('plan', ticket.planId),
        state = await tx.get('node', nodeRowKey(ticket.planId, ticket.nodeKey))
      if (!plan || !state)
        throw new RemoteError('business-workflow/history-invalid', 'The conflict lost its owning workflow state', {})
      return { ticket, plan, state }
    })
    if ('result' in prepared) return prepared.result
    const { ticket, plan, state } = prepared
    let current: { resource: T.ResourceRef; output: JsonValue } | null = null
    if (input.action === 'acceptCurrent') {
      const uri =
        ticket.result.status === 'conflict' || success(ticket.result) ? ticket.result.resource?.uri : undefined
      if (!uri) return reject('This conflict has no current resource to inspect')
      current = await this.runtime.registry.readCurrent(ticket.commandId, uri)
      if (!current) return reject('The current resource is unavailable')
      const reviewed =
        input.expectedRevision ??
        (ticket.result.status === 'conflict'
          ? ticket.result.actualRevision
          : success(ticket.result)
            ? ticket.result.resource?.revision
            : undefined)
      if (!reviewed) return reject('An explicitly reviewed resource revision is required')
      if (current.resource.uri !== uri || current.resource.revision !== reviewed)
        return {
          status: 'conflict',
          reason: 'The current resource changed after review',
          expectedRevision: reviewed,
          actualRevision: current.resource.revision,
          resource: current.resource,
          current: current.output,
        }
      const schema = plan.pins.commands[ticket.commandId]?.outputSchema
      if (schema && this.runtime.registry.validate(schema, current.output).length)
        return reject('The current resource does not satisfy the downstream output schema')
    }
    const selected = await this.runtime.db.transaction(async (tx) => {
      const latest = await tx.get('ticket', ticket.id),
        latestPlan = await tx.get('plan', plan.id)
      const latestState = await tx.get('node', nodeRowKey(plan.id, state.nodeKey))
      if (!latest || !latestPlan || !latestState || latest.status !== 'open' || latest.revision !== input.revision)
        return { result: reject('The conflict changed before its decision was applied') }
      const states = await this.planNodes(tx, latestPlan)
      if (
        states.some(row => ['running', 'unconfirmed', 'compensating'].includes(row.status)) ||
        (await tx.all('workspace')).some(row => row.planId === plan.id && row.status === 'confirming')
      )
        return { result: reject('Settle admitted command outcomes before changing this workflow') }
      await tx.put('ticket', ticket.id, { ...latest, status: 'resolved', revision: latest.revision + 1 })
      switch (input.action) {
        case 'cancelPlan': {
          for (const workspace of (await tx.all('workspace')).filter(
            row => row.planId === plan.id && ['pending', 'open'].includes(row.status),
          ))
            await tx.put('workspace', workspace.id, {
              ...workspace,
              status: 'dismissed',
              revision: workspace.revision + 1,
            })
          for (const other of (await tx.all('ticket')).filter(row => row.planId === plan.id && row.status === 'open'))
            await tx.put('ticket', other.id, { ...other, status: 'resolved', revision: other.revision + 1 })
          await tx.put('plan', plan.id, { ...latestPlan, status: 'cancelled', revision: latestPlan.revision + 1 })
          return {
            result: {
              status: 'applied',
              output: { planId: plan.id, status: 'cancelled' },
            } satisfies T.WorkflowCommandResult,
          }
        }
        case 'skipEdge': {
          const skipped = new Set([state.nodeKey])
          for (;;) {
            const size = skipped.size
            for (const edge of plan.graph.edges) if (skipped.has(edge.from)) skipped.add(edge.to)
            if (skipped.size === size) break
          }
          for (const node of states)
            if (skipped.has(node.nodeKey))
              await tx.put('node', nodeRowKey(plan.id, node.nodeKey), {
                ...node,
                status: node.status === 'applied' ? 'applied' : 'skipped',
                outputIssues: [],
              })
          for (const workspace of (await tx.all('workspace')).filter(
            row => row.planId === plan.id && skipped.has(row.nodeKey) && ['pending', 'open'].includes(row.status),
          ))
            await tx.put('workspace', workspace.id, {
              ...workspace,
              status: 'dismissed',
              revision: workspace.revision + 1,
            })
          for (const other of (await tx.all('ticket')).filter(
            row => row.planId === plan.id && skipped.has(row.nodeKey) && row.status === 'open',
          ))
            await tx.put('ticket', other.id, { ...other, status: 'resolved', revision: other.revision + 1 })
          await tx.put('plan', plan.id, { ...latestPlan, status: 'running', revision: latestPlan.revision + 1 })
          await this.refreshStatus(tx, plan.id)
          return { drive: true as const }
        }
        case 'acceptCurrent': {
          if (!current) return { result: reject('The current resource was not verified') }
          await tx.put('node', nodeRowKey(plan.id, state.nodeKey), {
            ...latestState,
            status: 'applied',
            resource: current.resource,
            output: current.output,
            outputIssues: [],
          })
          await tx.put('plan', plan.id, { ...latestPlan, status: 'running', revision: latestPlan.revision + 1 })
          await this.refreshStatus(tx, plan.id)
          return { drive: true as const }
        }
        case 'openInteraction': {
          const [contributionId, spec] =
            Object.entries(plan.pins.workspaces).find(([_id, value]) => value.producesCommand === ticket.commandId) ??
            []
          if (!contributionId || !spec)
            return { result: reject('No confirmation editor is registered for this command') }
          const existing = (await tx.all('workspace')).find(
            row => row.planId === plan.id && row.nodeKey === state.nodeKey,
          )
          const workspaceId = existing?.id ?? brandString<T.WorkflowWorkspaceId>(randomUUID())
          const value: T.WorkflowWorkspace = {
            id: workspaceId,
            planId: plan.id,
            nodeKey: state.nodeKey,
            contributionId: contributionId as T.WorkflowContributionId,
            commandId: ticket.commandId,
            revision: (existing?.revision ?? 0) + 1,
            state: latestState.input ?? {},
            status: 'open',
            adoptKey: workspaceCommandKey(workspaceId, ticket.commandId),
            submittedInput: null,
            attemptId: null,
            openedAt: new Date().toISOString(),
            adoptedAt: null,
            lastResult: ticket.result,
          }
          await tx.put('workspace', workspaceId, value)
          await tx.put('node', nodeRowKey(plan.id, state.nodeKey), {
            ...latestState,
            status: 'waiting',
            outputIssues: [],
          })
          await tx.put('plan', plan.id, {
            ...latestPlan,
            status: 'awaiting_interaction',
            revision: latestPlan.revision + 1,
          })
          await this.refreshStatus(tx, plan.id)
          return { result: { status: 'applied', output: { workspaceId } } satisfies T.WorkflowCommandResult }
        }
        case 'retryWithRevision': {
          const expectedRevision =
            input.expectedRevision ?? (ticket.result.status === 'conflict' ? ticket.result.actualRevision : undefined)
          if (!expectedRevision) return { result: reject('An explicitly reviewed resource revision is required') }
          const pinnedSchema = plan.pins.commands[ticket.commandId]?.inputSchema
          const revProp =
            pinnedSchema && typeof pinnedSchema === 'object' && 'properties' in pinnedSchema && pinnedSchema.properties && typeof pinnedSchema.properties === 'object'
              ? (pinnedSchema.properties as Record<string, unknown>).expectedRevision
              : undefined
          const expectsNumber =
            !!revProp &&
            typeof revProp === 'object' &&
            (('type' in revProp && (revProp.type === 'number' || revProp.type === 'integer')) ||
              ('anyOf' in revProp &&
                Array.isArray(revProp.anyOf) &&
                revProp.anyOf.some(
                  branch => !!branch && typeof branch === 'object' && 'type' in branch && (branch.type === 'number' || branch.type === 'integer'),
                )))
          const normalizedRevision =
            expectsNumber && /^\d+$/.test(expectedRevision) ? Number(expectedRevision) : expectedRevision
          const fields = {
            ...(ticket.phase === 'compensation' ? latestState.compensationInput : latestState.input),
            expectedRevision: normalizedRevision,
          }
          await tx.put('node', nodeRowKey(plan.id, state.nodeKey), {
            ...latestState,
            ...(ticket.phase === 'compensation'
              ? { compensationInput: fields, status: 'compensating' as const }
              : { input: fields, status: 'running' as const }),
          })
          await tx.put('plan', plan.id, {
            ...latestPlan,
            status: ticket.phase === 'compensation' ? 'rolling_back' : 'running',
            revision: latestPlan.revision + 1,
          })
          return { retry: fields }
        }
        default:
          return assertNever(input.action)
      }
    })
    if ('result' in selected) return selected.result
    if ('retry' in selected) {
      if (ticket.phase === 'compensation') return this.rollback(plan.id, true)
      const result = await this.runtime.attempts.run(
        {
          commandId: ticket.commandId,
          input: selected.retry,
          planId: plan.id,
          nodeKey: state.nodeKey,
          idempotencyKey: nodeCommandKey(plan.id, state.nodeKey),
        },
        plan.pins.commands[ticket.commandId],
      )
      await this.recordCommand(plan.id, state.nodeKey, result)
      if (success(result)) await this.drive(plan.id)
      return result
    }
    await this.drive(plan.id)
    return { status: 'applied', output: { planId: plan.id } }
  }

  /**
   * List executions affected by undoing a business resource.
   * @param owner - Resource whose source action is being undone.
   * @returns frozen plan revisions requiring explicit compensation or detachment.
   */
  async rollbackPreview(owner: T.WorkflowResourceOwner): Promise<{
    needsConfirm: boolean
    plans: { id: T.WorkflowPlanId; revision: number; status: T.WorkflowPlanStatus; appliedCommands: number }[]
  }> {
    return this.runtime.db.transaction(async (tx) => {
      const associations = (await tx.all('association')).filter(row => deepEqualJson(row.owner, owner))
      const plans = (await tx.all('plan')).filter((row) => {
        const origin = row.origin
        return (
          origin.kind === 'event' &&
          associations.some(association => association.id === origin.associationId) &&
          !row.sourceDetachedAt &&
          !['rolled_back', 'cancelled'].includes(row.status)
        )
      })
      const states = await tx.all('node')
      return {
        needsConfirm: plans.length > 0,
        plans: plans.map(row => ({
          id: row.id,
          revision: row.revision,
          status: row.status,
          appliedCommands: states.filter(
            state => state.planId === row.id && state.status === 'applied' && state.resource,
          ).length,
        })),
      }
    })
  }

  /**
   * Compensate committed writes after explicit user confirmation.
   * @param planId - Reviewed execution.
   * @param confirmed - Explicit user compensation decision.
   * @param revision - Required on initial user admission; recovery resumes an already admitted rollback.
   * @returns reverse-topological, idempotent compensation or a visible conflict.
   */
  async rollback(planId: T.WorkflowPlanId, confirmed: boolean, revision?: number): Promise<T.WorkflowCommandResult> {
    if (!confirmed) return { status: 'rejected', code: 'policy', reason: 'Rollback requires explicit confirmation' }
    const start = await this.runtime.db.transaction(async (tx) => {
      const plan = await tx.get('plan', planId)
      if (!plan) return { result: { status: 'notFound' } satisfies T.WorkflowCommandResult }
      if (plan.status === 'rolled_back')
        return { result: { status: 'noop', reason: 'alreadyApplied' } satisfies T.WorkflowCommandResult }
      const openTickets = (await tx.all('ticket')).filter(row => row.planId === planId && row.status === 'open')
      if (openTickets.some(row => row.phase === 'compensation'))
        return { result: reject('Resolve the compensation conflict before resuming rollback') }
      const states = await this.planNodes(tx, plan)
      if (
        states.some(
          state =>
            state.status === 'applied' &&
            !state.resource &&
            plan.graph.nodes.some(
              node =>
                node.key === state.nodeKey &&
                node.kind === 'command' &&
                !plan.pins.commands[node.contributionId]?.readOnly,
            ),
        )
      )
        return { result: reject('A committed write has no verified resource to compensate') }
      if (!plan.rollbackStartedAt || plan.status === 'cancelled') {
        if (plan.revision !== revision)
          return {
            result: {
              status: 'conflict',
              expectedRevision: String(revision),
              actualRevision: String(plan.revision),
              reason: 'The rollback preview changed',
            } satisfies T.WorkflowCommandResult,
          }
        if (
          (await this.planNodes(tx, plan)).some(row => ['running', 'unconfirmed'].includes(row.status) ||
            ((row.status === 'waiting' || (row.status === 'blocked' && row.externalReference !== undefined)) &&
              plan.graph.nodes.some(node => node.key === row.nodeKey && node.kind === 'external'))) ||
          (await tx.all('workspace')).some(row => row.planId === planId && row.status === 'confirming')
        )
          return { result: reject('Settle admitted outcomes before compensation') }
        for (const ticket of openTickets)
          await tx.put('ticket', ticket.id, { ...ticket, status: 'resolved', revision: ticket.revision + 1 })
        if (plan.rollbackStartedAt)
          for (const state of states) {
            if (state.status === 'conflict' && state.compensationInput)
              await tx.put('node', nodeRowKey(planId, state.nodeKey), { ...state, status: 'compensating' })
          }
      }
      const value: T.WorkflowPlan = {
        ...plan,
        status: 'rolling_back',
        revision: plan.revision + 1,
        rollbackStartedAt: plan.rollbackStartedAt ?? new Date().toISOString(),
      }
      await tx.put('plan', planId, value)
      return { plan: value }
    })
    if ('result' in start) return start.result
    const plan = start.plan
    for (const key of topologicalNodeKeys(plan.graph).reverse()) {
      if (this.runtime.lifetime.signal.aborted) return { status: 'unconfirmed', reason: 'execution' }
      const action = await this.runtime.db.transaction(async (tx) => {
        const state = await tx.get('node', nodeRowKey(planId, key)),
          node = plan.graph.nodes.find(row => row.key === key)
        if (
          !state ||
          node?.kind !== 'command' ||
          !state.resource ||
          !['applied', 'compensating'].includes(state.status)
        )
          return null
        const command = plan.pins.commands[node.contributionId]
        if (command?.readOnly) return null
        if (!command?.compensate)
          throw new RemoteError('business-workflow/history-invalid', 'A frozen write has no compensation command', {})
        const input = state.compensationInput ?? { uri: state.resource.uri, expectedRevision: state.resource.revision }
        await tx.put('node', nodeRowKey(planId, key), { ...state, status: 'compensating', compensationInput: input })
        return { commandId: command.compensate, input }
      })
      if (!action) continue
      const result = await this.runtime.attempts.run(
        {
          commandId: action.commandId,
          input: action.input,
          idempotencyKey: nodeCommandKey(planId, key, true),
          planId,
          nodeKey: key,
        },
        plan.pins.commands[action.commandId],
      )
      await this.runtime.db.transaction(async (tx) => {
        const state = await tx.get('node', nodeRowKey(planId, key)),
          current = await tx.get('plan', planId)
        if (!state || !current)
          throw new RemoteError('business-workflow/history-invalid', 'Compensation lost its owning node', {})
        if (success(result))
          await tx.put('node', nodeRowKey(planId, key), { ...state, status: 'compensated', lastResult: result })
        else {
          await tx.put('node', nodeRowKey(planId, key), {
            ...state,
            status: result.status === 'unconfirmed' || result.status === 'unavailable' ? 'compensating' : 'conflict',
            lastResult: result,
          })
          await tx.put('plan', planId, {
            ...current,
            status:
              result.status === 'unconfirmed'
                ? 'result_unknown'
                : result.status === 'unavailable'
                  ? 'blocked_plugin'
                  : 'conflict',
            revision: current.revision + 1,
          })
          if (result.status !== 'unconfirmed' && result.status !== 'unavailable') {
            const attempt = await tx.get('attempt', nodeCommandKey(planId, key, true))
            await this.openTicket(tx, current, key, action.commandId, result, attempt?.id ?? null, 'compensation')
          }
        }
      })
      if (!success(result)) return result
    }
    await this.runtime.db.transaction(async (tx) => {
      const current = await tx.get('plan', planId)
      if (!current) return
      const pending = (await this.planNodes(tx, current)).some(
        state =>
          state.resource &&
          ['applied', 'compensating', 'conflict'].includes(state.status) &&
          current.graph.nodes.some(
            node =>
              node.key === state.nodeKey &&
              node.kind === 'command' &&
              !current.pins.commands[node.contributionId]?.readOnly,
          ),
      )
      if (pending)
        throw new RemoteError(
          'business-workflow/history-invalid',
          'Compensation cannot finish while a committed write remains unsettled',
          {},
        )
      for (const workspace of (await tx.all('workspace')).filter(
        row => row.planId === planId && ['pending', 'open'].includes(row.status),
      ))
        await tx.put('workspace', workspace.id, { ...workspace, status: 'dismissed', revision: workspace.revision + 1 })
      await tx.put('plan', planId, {
        ...current,
        status: 'rolled_back',
        rollbackCompletedAt: new Date().toISOString(),
        revision: current.revision + 1,
      })
    })
    return { status: 'applied', output: { planId, status: 'rolled_back' } }
  }

  /**
   * Detach a reviewed execution from its source resource.
   * @param planId - Reviewed execution.
   * @param revision - Exact version selected.
   * @returns source detachment without compensation; completed detachments accept earlier reviewed revisions.
   */
  async detach(planId: T.WorkflowPlanId, revision: number): Promise<T.WorkflowCommandResult> {
    return this.runtime.db.transaction(async (tx) => {
      const plan = await tx.get('plan', planId)
      if (!plan) return { status: 'notFound' }
      if (plan.origin.kind === 'schedule' || plan.origin.kind === 'automation')
        return { status: 'rejected', code: 'policy', reason: 'This run has no associated business source to detach' }
      if (plan.sourceDetachedAt && revision <= plan.revision) return { status: 'noop', reason: 'alreadyApplied' }
      if (plan.revision !== revision)
        return {
          status: 'conflict',
          expectedRevision: String(revision),
          actualRevision: String(plan.revision),
          reason: 'The workflow changed before detachment',
        }
      await tx.put('plan', planId, { ...plan, sourceDetachedAt: new Date().toISOString(), revision: plan.revision + 1 })
      return { status: 'applied', output: { planId, status: 'detached' } }
    })
  }
}
