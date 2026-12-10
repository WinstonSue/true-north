/** Deterministic compilation of reviewed edge queues into the shared execution graph. */
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { validateDefinitionGraph, validatePublishedGraph } from './graph.ts'
import { inspectCompositionInput } from './composition-validation.ts'
import type * as W from './types.ts'

/**
 * Compile explicit source receipts, queue order and optional first-command review.
 * @param input - Validated one-off intent, retained by the plan's immutable origin.
 * @returns execution nodes with collision-free generated keys and no fabricated event.
 */
export function compositionGraph(input: W.WorkflowCompositionInput): W.WorkflowExecutionGraph {
  const graph: W.WorkflowExecutionGraph = {
    schemaVersion: 1,
    start: null,
    nodes: [],
    edges: [],
    bindings: [],
    rollbackPolicy: 'confirmThenCompensate',
  }
  const sources = new Map(input.nodes.map((node, index) => [node.key, `source${index}`]))
  const sourceKey = (key: string | undefined): string => {
    const value = key === undefined ? undefined : sources.get(key)
    if (value === undefined)
      throw new RemoteError('business-workflow/history-invalid', 'An approved queue references an unknown source', {})
    return value
  }
  for (const node of input.nodes)
    graph.nodes.push({ key: sourceKey(node.key), kind: 'source', workspace: node.workspace })
  const connect = (from: string, to: string) => {
    if (!graph.edges.some(edge => edge.from === from && edge.to === to))
      graph.edges.push({ key: `connection${graph.edges.length}`, from, to })
  }
  for (const [index, edge] of input.edges.entries()) {
    const first = `queue${index}command0`,
      gate = `queue${index}review`,
      head = edge.interactionId ? gate : first
    const initial = edge.commands[0]
    if (!initial) throw new RemoteError('business-workflow/history-invalid', 'An approved queue has no commands', {})
    connect(sourceKey(edge.from), head)
    connect(sourceKey(edge.to), head)
    if (edge.interactionId) {
      graph.nodes.push({
        key: gate,
        kind: 'workspace',
        contributionId: edge.interactionId,
        config: initial.input,
      })
      connect(gate, first)
    }
    for (const [cursor, command] of edge.commands.entries()) {
      const key = `queue${index}command${cursor}`,
        previous = `queue${index}command${cursor - 1}`
      graph.nodes.push({ key, kind: 'command', contributionId: command.commandId, config: command.input })
      if (cursor > 0) connect(previous, key)
      for (const binding of command.bindings) {
        const parts = binding.from.split('.')
        let from: string
        if (parts[0] === 'nodes') {
          const source = sourceKey(parts[1])
          connect(source, head)
          from = ['nodes', source, ...parts.slice(2)].join('.')
        } else from = ['nodes', previous, ...parts.slice(1)].join('.')
        const suffix = binding.to.slice('input'.length)
        graph.bindings.push({ from, to: `nodes.${key}.input${suffix}` })
        if (cursor === 0 && edge.interactionId) graph.bindings.push({ from, to: `nodes.${gate}.input${suffix}` })
      }
    }
  }
  return graph
}

/**
 * Validate the frozen execution against its actual origin and pinned capabilities.
 * @param plan - Persisted event or one-off execution.
 * @param catalog - Pinned metadata, independent of current provider availability.
 * @returns issues that prevent new claims.
 */
export function validateExecutionGraph(
  plan: W.WorkflowPlan,
  catalog: W.WorkflowPrimitiveCatalog,
): W.WorkflowDefinitionIssue[] {
  if (plan.origin.kind !== 'composition') {
    if (plan.origin.kind === 'schedule' && plan.graph.start?.eventContributionId !== 'schedule.due')
      return [{ code: 'unsupported-semantics', message: 'A scheduled plan requires a time trigger' }]
    if (!plan.graph.start || plan.graph.nodes.some(node => node.kind === 'source'))
      return [{ code: 'unsupported-semantics', message: 'An event plan must retain its published graph' }]
    return validatePublishedGraph(
      { ...plan.graph, start: plan.graph.start, nodes: plan.graph.nodes.filter(node => node.kind !== 'source') },
      catalog,
    )
  }
  const { issues } = inspectCompositionInput(plan.origin.input, plan.pins)
  if (issues.length) return issues
  if (!deepEqualJson(plan.graph, compositionGraph(plan.origin.input)))
    return [{ code: 'unsupported-semantics', message: 'The one-off execution differs from its approved queues' }]
  return validateDefinitionGraph(plan.graph)
}
