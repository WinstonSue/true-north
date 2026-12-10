/** Structural DAG validation and stable topological order for personal-affairs workflows. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type {
  WorkflowContributionId,
  WorkflowDefinitionGraph,
  WorkflowDefinitionIssue,
  WorkflowPrimitiveCatalog,
} from './types.ts'
import { inspectPublishedWorkflow } from './validation.ts'

const START_NODE_KEY = 'start'

/**
 * Start an unconfigured editable draft.
 * @returns an empty graph which can be saved but cannot be published.
 */
export function emptyWorkflowGraph(): WorkflowDefinitionGraph {
  return {
    schemaVersion: 1,
    start: { eventContributionId: brandString<WorkflowContributionId>('') },
    nodes: [],
    edges: [],
    bindings: [],
    rollbackPolicy: 'confirmThenCompensate',
  }
}

function hasCycle(nodes: string[], edges: Array<{ from: string; to: string }>): string[] | null {
  const outgoing = new Map<string, string[]>()
  for (const key of nodes) outgoing.set(key, [])
  for (const edge of edges) {
    outgoing.get(edge.from)?.push(edge.to)
  }
  const visiting = new Set<string>()
  const visited = new Set<string>()
  const stack: string[] = []

  function visit(key: string): string[] | null {
    if (visited.has(key)) return null
    if (visiting.has(key)) {
      const start = stack.indexOf(key)
      return stack.slice(start >= 0 ? start : 0).concat(key)
    }
    visiting.add(key)
    stack.push(key)
    for (const next of outgoing.get(key) || []) {
      const cycle = visit(next)
      if (cycle) return cycle
    }
    stack.pop()
    visiting.delete(key)
    visited.add(key)
    return null
  }

  for (const key of nodes) {
    const cycle = visit(key)
    if (cycle) return cycle
  }
  return null
}

/**
 * Check structural draft integrity without requiring registered capabilities.
 * @param graph - Editable graph; empty graphs are allowed.
 * @returns duplicate, endpoint, cycle and path issues.
 */
export function validateDefinitionGraph(
  graph: Pick<WorkflowDefinitionGraph, 'edges' | 'bindings'> & { nodes: { key: string }[] },
): WorkflowDefinitionIssue[] {
  const issues: WorkflowDefinitionIssue[] = []

  const nodeKeys = new Set<string>()
  for (const node of graph.nodes) {
    if (node.key === START_NODE_KEY) {
      issues.push({ code: 'duplicate-node', message: '"start" is reserved', nodeKey: node.key })
      continue
    }
    if (nodeKeys.has(node.key)) {
      issues.push({ code: 'duplicate-node', message: `Duplicate node key "${node.key}"`, nodeKey: node.key })
      continue
    }
    nodeKeys.add(node.key)
  }

  const known = new Set(nodeKeys)
  known.add(START_NODE_KEY)
  const edgeKeys = new Set<string>()
  const edgePairs = new Set<string>()
  for (const edge of graph.edges) {
    const pair = JSON.stringify([edge.from, edge.to])
    if (edgePairs.has(pair))
      issues.push({ code: 'duplicate-connection', message: 'Duplicate workflow connection', edgeKey: edge.key })
    edgePairs.add(pair)
    if (edgeKeys.has(edge.key)) {
      issues.push({ code: 'duplicate-edge', message: `Duplicate edge key "${edge.key}"`, edgeKey: edge.key })
    }
    edgeKeys.add(edge.key)
    if (edge.from === edge.to) {
      issues.push({ code: 'self-loop', message: `Edge "${edge.key}" is a self-loop`, edgeKey: edge.key })
    }
    if (!known.has(edge.from)) {
      issues.push({
        code: 'unknown-endpoint',
        message: `Edge "${edge.key}" from unknown node "${edge.from}"`,
        edgeKey: edge.key,
      })
    }
    if (!known.has(edge.to) || edge.to === START_NODE_KEY) {
      issues.push({
        code: 'unknown-endpoint',
        message: `Edge "${edge.key}" to unknown node "${edge.to}"`,
        edgeKey: edge.key,
      })
    }
  }

  const cycle = hasCycle([START_NODE_KEY, ...nodeKeys], graph.edges)
  if (cycle) {
    issues.push({ code: 'cycle', message: `Workflow graph cycle: ${cycle.join(' -> ')}` })
  }

  for (const binding of graph.bindings) {
    if (!binding.from.includes('.') || !binding.to.includes('.')) {
      issues.push({
        code: 'invalid-binding',
        message: `Binding "${binding.from}" -> "${binding.to}" must use dotted paths`,
      })
    }
  }

  return issues
}

/**
 * Check both structural and executable graph semantics.
 * @param graph - Graph selected for publication or recovery.
 * @param catalog - Current or pinned capability metadata.
 * @returns all issues preventing safe execution.
 */
export function validatePublishedGraph(
  graph: WorkflowDefinitionGraph,
  catalog: WorkflowPrimitiveCatalog,
): WorkflowDefinitionIssue[] {
  return [...validateDefinitionGraph(graph), ...inspectPublishedWorkflow(graph, catalog)]
}

/**
 * Order graph nodes with every predecessor before its consumers.
 * @param graph - Structurally validated acyclic graph.
 * @returns authored node keys in stable topological order, excluding start.
 */
export function topologicalNodeKeys(
  graph: Pick<WorkflowDefinitionGraph, 'edges'> & { nodes: { key: string }[] },
): string[] {
  const keys = graph.nodes.map(node => node.key)
  const incoming = new Map<string, number>()
  const outgoing = new Map<string, string[]>()
  for (const key of keys) {
    incoming.set(key, 0)
    outgoing.set(key, [])
  }
  for (const edge of graph.edges) {
    if (edge.from === START_NODE_KEY) continue
    if (!incoming.has(edge.to) || !outgoing.has(edge.from)) continue
    incoming.set(edge.to, (incoming.get(edge.to) || 0) + 1)
    outgoing.get(edge.from)?.push(edge.to)
  }
  const queue = keys.filter(key => (incoming.get(key) || 0) === 0)
  const ordered: string[] = []
  for (const key of queue) {
    ordered.push(key)
    for (const next of outgoing.get(key) || []) {
      const count = (incoming.get(next) || 0) - 1
      incoming.set(next, count)
      if (count === 0) queue.push(next)
    }
  }
  return ordered
}
