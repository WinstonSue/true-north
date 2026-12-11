/** Frozen-graph scheduling, explicit workspace adoption and revision-checked compensation. */
import { randomUUID } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import { boundInputFor, workflowBindingErrors } from './bindings.ts'
import { validateExecutionGraph } from './composition-graph.ts'
import { workspaceCommandKey, nodeCommandKey } from './identity.ts'
import { detachWorkflowPlan, previewWorkflowRollback, rollbackWorkflowPlan } from './instance-compensation.ts'
import { resolveWorkflowTicket } from './instance-conflicts.ts'
import {
  commandForWorkspace,
  isWorkflowCommandSuccess,
  isWorkflowPlanActive,
  loadValidatedPlanNodes,
  openWorkflowTicket,
  refreshWorkflowPlanStatus,
  rejectWorkflowCommand,
} from './instance-state.ts'
import { nodeRowKey } from './store.ts'
import type { WorkflowRuntime } from './runtime.ts'
import type * as T from './types.ts'

/** Node and confirmation state derive exclusively from committed workflow records. */
export class WorkflowInstances {
  private readonly confirmingWorkspaces = new Set<T.WorkflowWorkspaceId>()

  constructor(private readonly runtime: WorkflowRuntime) {}

  private async refreshSources(planId: T.WorkflowPlanId): Promise<void> {
    const plan = await this.runtime.db.transaction(tx => tx.get('plan', planId))
    if (
      !plan ||
      plan.origin.kind !== 'composition' ||
      (!isWorkflowPlanActive(plan.status) && !['partial', 'conflict'].includes(plan.status)) ||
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
        const states = await loadValidatedPlanNodes(this.runtime, tx, plan)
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
          await openWorkflowTicket(this.runtime, tx, plan, node.key, node.contributionId, result, null, 'command')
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
      if (!isWorkflowCommandSuccess(result)) return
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
        isWorkflowCommandSuccess(result) && spec?.outputSchema
          ? this.runtime.registry.validate(spec.outputSchema, result.output ?? null)
          : []
      if (isWorkflowCommandSuccess(result) && !spec?.readOnly && !result.resource)
        outputIssues.push('A committed write did not return its compensatable resource')
      const status: T.WorkflowNodeState['status'] = isWorkflowCommandSuccess(result)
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
        ...(isWorkflowCommandSuccess(result) ? { output: result.output ?? null, resource: result.resource ?? null } : {}),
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
              : !isWorkflowCommandSuccess(result) || outputIssues.length
                ? 'partial'
                : 'running'
      await tx.put('plan', planId, { ...plan, status: next, revision: plan.revision + 1 })
      if (next === 'conflict' || next === 'partial') {
        const attempt = await tx.get('attempt', nodeCommandKey(planId, nodeKey))
        await openWorkflowTicket(this.runtime, tx, plan, nodeKey, node.contributionId, result, attempt?.id ?? null, 'command')
      }
      await refreshWorkflowPlanStatus(this.runtime, tx, planId)
    })
  }

  private async updateStatus(planId: T.WorkflowPlanId): Promise<void> {
    await this.runtime.db.transaction(tx => refreshWorkflowPlanStatus(this.runtime, tx, planId))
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
      const { command: node, confirmation } = commandForWorkspace(plan, workspace)
      if (workspace.status === 'adopted') {
        if (!deepEqualJson(workspace.submittedInput, input))
          return { result: rejectWorkflowCommand('An adopted confirmation cannot change its reviewed input') }
        const attempt = await tx.get('attempt', workspace.adoptKey)
        return {
          result:
            attempt?.result && isWorkflowCommandSuccess(attempt.result)
              ? ({ ...attempt.result, status: 'noop', reason: 'idempotentReplay' } satisfies T.WorkflowCommandResult)
              : rejectWorkflowCommand('The adopted receipt is unavailable'),
        }
      }
      if (plan.rollbackStartedAt || ['cancelled', 'rolled_back', 'completed'].includes(plan.status))
        return { result: rejectWorkflowCommand('This workflow is not accepting confirmations') }
      if (workspace.status === 'confirming') {
        if (!deepEqualJson(workspace.submittedInput, input))
          return { result: { status: 'unconfirmed', reason: 'execution' } satisfies T.WorkflowCommandResult }
      } else {
        if (!['running', 'awaiting_interaction', 'waiting_external'].includes(plan.status))
          return { result: rejectWorkflowCommand('Resolve paused workflow actions before confirming another step') }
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
        if (isWorkflowCommandSuccess(result)) {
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
            await openWorkflowTicket(this.runtime, tx, plan, node.key, node.contributionId, result, attempt?.id ?? null, 'command')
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
        await refreshWorkflowPlanStatus(this.runtime, tx, plan.id)
      })
    } finally {
      this.confirmingWorkspaces.delete(id)
    }
    if (isWorkflowCommandSuccess(result)) await this.drive(plan.id)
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
        states: await loadValidatedPlanNodes(this.runtime, tx, plan),
        workspaces: (await tx.all('workspace')).filter(row => row.planId === planId),
      }
    })
    if (
      !data ||
      !(isWorkflowPlanActive(data.plan.status) || ['partial', 'conflict'].includes(data.plan.status)) ||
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
    return resolveWorkflowTicket(this.runtime, input, {
      drive: planId => this.drive(planId),
      recordCommand: (planId, nodeKey, result) => this.recordCommand(planId, nodeKey, result),
      rollback: (planId, confirmed) => this.rollback(planId, confirmed),
    })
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
    return previewWorkflowRollback(this.runtime, owner)
  }

  /**
   * Compensate committed writes after explicit user confirmation.
   * @param planId - Reviewed execution.
   * @param confirmed - Explicit user compensation decision.
   * @param revision - Required on initial user admission; recovery resumes an already admitted rollback.
   * @returns reverse-topological, idempotent compensation or a visible conflict.
   */
  async rollback(planId: T.WorkflowPlanId, confirmed: boolean, revision?: number): Promise<T.WorkflowCommandResult> {
    return rollbackWorkflowPlan(this.runtime, planId, confirmed, revision)
  }

  /**
   * Detach a reviewed execution from its source resource.
   * @param planId - Reviewed execution.
   * @param revision - Exact version selected.
   * @returns source detachment without compensation; completed detachments accept earlier reviewed revisions.
   */
  async detach(planId: T.WorkflowPlanId, revision: number): Promise<T.WorkflowCommandResult> {
    return detachWorkflowPlan(this.runtime, planId, revision)
  }
}
