/** Recoverable external admission and short observations, independent of the plan-driving worker. */
import { deepEqualJson, assertNever } from '@deepseek-ai/dsh-util-values'
import { nodeCommandKey } from './identity.ts'
import { nodeRowKey } from './store.ts'
import type { WorkflowRuntime } from './runtime.ts'
import type * as T from './types.ts'

/** One instance coalesces concurrent observations; durable nodes retain every submission identity. */
export class WorkflowExternals {
  private readonly active = new Map<string, Promise<void>>()
  private readonly requested = new Set<string>()

  constructor(private readonly runtime: WorkflowRuntime, private readonly report: (error: unknown) => void) {}

  /**
   * Start one bounded reconciliation without holding the plan-driving worker.
   * @param planId - Frozen owner of the external request.
   * @param nodeKey - Node whose input was committed before submission.
   */
  start(planId: T.WorkflowPlanId, nodeKey: string): void {
    const key = nodeRowKey(planId, nodeKey)
    if (this.runtime.lifetime.signal.aborted) return
    if (this.active.has(key)) { this.requested.add(key); return }
    const operation = this.runtime.run(() => this.reconcile(planId, nodeKey))
    this.active.set(key, operation)
    void operation.then(
      () => {
        this.active.delete(key)
        if (this.requested.delete(key)) this.start(planId, nodeKey)
      },
      (error: unknown) => { this.active.delete(key); this.requested.delete(key); this.report(error) },
    )
  }

  private async reconcile(planId: T.WorkflowPlanId, nodeKey: string): Promise<void> {
    const saved = await this.runtime.db.transaction(async (tx) => {
      const plan = await tx.get('plan', planId), state = await tx.get('node', nodeRowKey(planId, nodeKey))
      const node = plan?.graph.nodes.find(value => value.key === nodeKey)
      if (!plan || !state || node?.kind !== 'external' || !state.input || plan.rollbackStartedAt ||
        ['completed', 'cancelled', 'rolled_back'].includes(plan.status) ||
        !(['waiting', 'running', 'blocked', 'unconfirmed'].includes(state.status) ||
          (state.status === 'failed' && state.externalReference !== undefined))) return null
      const spec = plan.pins.externals?.[node.contributionId]
      return spec ? { plan, state, node, spec, input: state.input } : null
    })
    if (!saved) return
    const { node, spec } = saved
    let reference = saved.state.externalReference
    try {
      if (reference === undefined) {
        const submitted = await this.runtime.registry.invokeExternal(
          node.contributionId, spec, this.runtime.lifetime.signal, 'submit',
          (handler, signal) => handler.submit(saved.input, {
            idempotencyKey: nodeCommandKey(planId, nodeKey), planId, nodeKey, signal,
          }),
        )
        if (!submitted.available) {
          await this.record(planId, nodeKey, { status: 'blocked', externalProblem: submitted.reason })
          return
        }
        reference = submitted.value.reference
        await this.record(planId, nodeKey, { externalReference: reference })
      }
      if (this.runtime.lifetime.signal.aborted) return
      const acceptedReference = reference
      const observed = await this.runtime.registry.invokeExternal(
        node.contributionId, spec, this.runtime.lifetime.signal, 'observe',
        (handler, signal) => handler.observe(acceptedReference, signal),
      )
      if (!observed.available) {
        await this.record(planId, nodeKey, { status: 'blocked', externalProblem: observed.reason })
        return
      }
      const observation = observed.value
      switch (observation.status) {
        case 'pending':
          await this.record(planId, nodeKey, { status: 'waiting', externalProblem: observation.reason ?? null })
          return
        case 'completed': {
          const issues = spec.outputSchema ? this.runtime.registry.validate(spec.outputSchema, observation.output) : []
          await this.record(planId, nodeKey, {
            status: issues.length ? 'failed' : 'applied', output: observation.output,
            outputIssues: issues, externalProblem: issues.length ? 'invalid-output' : null,
          }, !issues.length)
          return
        }
        case 'failed':
          await this.record(planId, nodeKey, { status: 'failed', externalProblem: observation.reason })
          return
        case 'cancelled':
          await this.record(planId, nodeKey, { status: 'failed', externalProblem: observation.reason ?? 'cancelled' })
          return
        case 'unknown':
          await this.record(planId, nodeKey, { status: 'unconfirmed', externalProblem: observation.reason })
          return
        default:
          assertNever(observation)
      }
    } catch (error) {
      if (this.runtime.lifetime.signal.aborted) return
      this.report(error)
      await this.record(planId, nodeKey, {
        status: 'unconfirmed', externalProblem: error instanceof Error ? error.message : String(error),
      })
    }
  }

  private async record(
    planId: T.WorkflowPlanId,
    nodeKey: string,
    patch: Partial<T.WorkflowNodeState>,
    advance = false,
  ): Promise<void> {
    await this.runtime.db.transaction(async (tx) => {
      const key = nodeRowKey(planId, nodeKey), state = await tx.get('node', key), plan = await tx.get('plan', planId)
      if (!state || !plan) return
      const stopped = plan.rollbackStartedAt || ['cancelled', 'rolled_back'].includes(plan.status)
      const next = stopped ? { ...state, ...(patch.externalReference ? { externalReference: patch.externalReference } : {}) }
        : { ...state, ...patch }
      if (deepEqualJson(next, state)) return
      await tx.put('node', key, next)
      await tx.put('plan', planId, { ...plan, revision: plan.revision + 1 })
    })
    await this.runtime.instances.externalChanged(planId, advance)
  }
}
