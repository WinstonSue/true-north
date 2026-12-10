/** One-off composition drafts refer to existing confirmations without creating published workflows. */
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { brandString } from '@deepseek-ai/dsh-brand'
import { compositionGraph } from './composition-graph.ts'
import { nodeRowKey } from './store.ts'
import { compositionInputSchema } from './schemas.ts'
import { inspectCompositionInput } from './composition-validation.ts'
import type { WorkflowDatabase } from './store.ts'
import type { WorkflowRegistry } from './registry.ts'
import type * as W from './types.ts'

/** The workflow owns draft intent; external domains retain every proposal and confirmation. */
export class WorkflowCompositions {
  constructor(
    private readonly db: WorkflowDatabase,
    private readonly registry: WorkflowRegistry,
    private readonly signal: AbortSignal,
  ) {}

  private async inspect(
    input: W.WorkflowCompositionInput,
  ): Promise<{ pins: W.WorkflowPins; issues: W.WorkflowDefinitionIssue[] }> {
    const result = inspectCompositionInput(input, this.registry.snapshot())
    for (const node of input.nodes)
      if (!(await this.registry.resolveWorkspace(node.workspace, this.signal)))
        result.issues.push({
          code: 'unknown-contribution',
          message: 'The selected suggestion does not exist',
          nodeKey: node.key,
        })
    return result
  }

  private parse(input: W.WorkflowCompositionInput): W.WorkflowCompositionInput {
    const parsed = compositionInputSchema.safeParse(input)
    if (!parsed.success)
      throw new RemoteError('business-workflow/invalid-input', 'Composition draft fields are invalid', {
        issues: parsed.error.issues.map(issue => issue.path.join('.')),
      })
    return {
      ...parsed.data,
      edges: parsed.data.edges.map(({ interactionId, ...edge }) =>
        interactionId === undefined ? edge : { ...edge, interactionId },
      ),
    }
  }

  /**
   * Create a one-off draft with a caller-stable retry identity.
   * @param id - Exact creation identity retained across uncertain replies.
   * @param authored - Existing suggestion references and ordered edge queues.
   * @returns the same untouched draft on exact replay; a different request conflicts.
   */
  async create(
    id: W.WorkflowCompositionId,
    authored: W.WorkflowCompositionInput,
  ): Promise<W.WorkflowMutationResult<W.WorkflowCompositionDraft>> {
    const input = this.parse(authored)
    const previous = await this.db.transaction(tx => tx.get('composition', id))
    if (previous) return this.replay(previous, input)
    const { pins, issues } = await this.inspect(input)
    if (issues.length) return { status: 'rejected', issues }
    return this.db.transaction(async (tx) => {
      const existing = await tx.get('composition', id)
      if (existing) return this.replay(existing, input)
      const now = new Date().toISOString()
      const value: W.WorkflowCompositionDraft = { ...input, id, revision: 1, pins, createdAt: now, updatedAt: now }
      await tx.put('composition', id, value)
      return { status: 'updated', value }
    })
  }

  private replay(
    previous: W.WorkflowCompositionDraft,
    input: W.WorkflowCompositionInput,
  ): W.WorkflowMutationResult<W.WorkflowCompositionDraft> {
    return previous.revision === 1 &&
      deepEqualJson({ title: previous.title, nodes: previous.nodes, edges: previous.edges }, input)
      ? { status: 'updated', value: previous }
      : { status: 'conflict', actualRevision: previous.revision }
  }

  /**
   * Freeze one explicitly approved revision; exact retries retain its original plan.
   * @param id - Reviewed draft identity.
   * @param revision - Exact revision approved by the user.
   * @param confirmed - Explicit human approval of the queued commands and binding recipes.
   * @returns one frozen execution per composition revision, or a no-write decision.
   */
  async activate(
    id: W.WorkflowCompositionId,
    revision: number,
    confirmed: boolean,
  ): Promise<W.WorkflowMutationResult<W.WorkflowPlan>> {
    if (!confirmed)
      throw new RemoteError('business-workflow/invalid-input', 'Activation requires explicit approval', {
        issues: ['confirmed'],
      })
    const planId = brandString<W.WorkflowPlanId>(JSON.stringify(['composition', id, revision]))
    const previous = await this.db.transaction(tx => tx.get('plan', planId))
    if (previous) return { status: 'updated', value: previous }
    const draft = await this.db.transaction(tx => tx.get('composition', id))
    if (!draft) return { status: 'notFound' }
    if (draft.revision !== revision) return { status: 'conflict', actualRevision: draft.revision }
    const { pins, issues } = await this.inspect(draft)
    if (!deepEqualJson(pins, draft.pins))
      issues.push({ code: 'unknown-contribution', message: 'Capabilities changed; save and review the draft again' })
    if (issues.length) return { status: 'rejected', issues }
    return this.db.transaction(async (tx) => {
      const existing = await tx.get('plan', planId)
      if (existing) return { status: 'updated', value: existing }
      const current = await tx.get('composition', id)
      if (!current) return { status: 'notFound' }
      if (current.revision !== revision) return { status: 'conflict', actualRevision: current.revision }
      const input: W.WorkflowCompositionInput = { title: current.title, nodes: current.nodes, edges: current.edges }
      const value: W.WorkflowPlan = {
        id: planId,
        revision: 1,
        origin: { kind: 'composition', compositionId: id, compositionRevision: revision, input },
        graph: compositionGraph(input),
        pins: current.pins,
        eventPayload: {},
        status: 'running',
        startedAt: new Date().toISOString(),
        completedAt: null,
        rollbackStartedAt: null,
        rollbackCompletedAt: null,
        sourceDetachedAt: null,
      }
      await tx.put('plan', planId, value)
      for (const node of value.graph.nodes)
        await tx.put('node', nodeRowKey(planId, node.key), {
          planId,
          nodeKey: node.key,
          status: node.kind === 'source' ? 'waiting' : 'pending',
          input: null,
          output: null,
          resource: null,
          lastResult: null,
          outputIssues: [],
          compensationInput: null,
        })
      return { status: 'updated', value }
    })
  }

  /**
   * Replace a reviewed one-off draft without executing any queued command.
   * @param id - Draft identity.
   * @param revision - Exact authored revision.
   * @param authored - Complete replacement intent.
   * @returns a versioned update or a stale-version decision.
   */
  async save(
    id: W.WorkflowCompositionId,
    revision: number,
    authored: W.WorkflowCompositionInput,
  ): Promise<W.WorkflowMutationResult<W.WorkflowCompositionDraft>> {
    const input = this.parse(authored)
    const previous = await this.db.transaction(tx => tx.get('composition', id))
    if (!previous) return { status: 'notFound' }
    if (previous.revision !== revision) return { status: 'conflict', actualRevision: previous.revision }
    const { pins, issues } = await this.inspect(input)
    if (issues.length) return { status: 'rejected', issues }
    return this.db.transaction(async (tx) => {
      const current = await tx.get('composition', id)
      if (!current) return { status: 'notFound' }
      if (current.revision !== revision) return { status: 'conflict', actualRevision: current.revision }
      const value = { ...current, ...input, pins, revision: current.revision + 1, updatedAt: new Date().toISOString() }
      await tx.put('composition', id, value)
      return { status: 'updated', value }
    })
  }
}
