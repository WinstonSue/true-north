import type { Point } from '@board/core';
import {
  DEFAULT_INPUT_PORT,
  DEFAULT_OUTPUT_PORT,
  DEFAULT_START_KEY,
  canConnect,
  defaultStartPorts,
  defaultStepPorts,
  type WorkflowGraphAdapter,
  type WorkflowIntent,
  type WorkflowIntentResult,
  type WorkflowIssue,
  type WorkflowProjection,
} from '@board/workflow';
import {
  WORKFLOW_NODE_KINDS,
  validateDefinitionGraph,
  type WorkflowDefinitionEdge,
  type WorkflowDefinitionGraph,
  type WorkflowDefinitionNode,
  type WorkflowStart,
} from '@true-north/plugin-contract';

export type DefinitionCanvasNode =
  | { type: 'start'; value: WorkflowStart }
  | { type: 'node'; value: WorkflowDefinitionNode };

export type DefinitionCanvasEdge = WorkflowDefinitionEdge;

export type DefinitionNodeInput = Pick<
  WorkflowDefinitionNode,
  'kind' | 'contributionId'
> & {
  config?: Record<string, unknown>;
};

export type DefinitionNodePatch = Partial<
  Pick<WorkflowDefinitionNode, 'kind' | 'contributionId' | 'config'>
>;

export type DefinitionEdgePatch = Partial<
  Pick<WorkflowDefinitionEdge, 'condition'>
>;

export type DefinitionWorkflowIntent = WorkflowIntent<
  DefinitionNodeInput,
  DefinitionNodePatch,
  DefinitionEdgePatch
>;

export type ApplyDefinitionIntentResult = {
  graph: WorkflowDefinitionGraph;
  result: WorkflowIntentResult;
};

export const definitionGraphAdapter: WorkflowGraphAdapter<
  WorkflowDefinitionGraph,
  DefinitionCanvasNode,
  DefinitionCanvasEdge
> = {
  project(graph): WorkflowProjection<DefinitionCanvasNode, DefinitionCanvasEdge> {
    const positions = graph.layout?.positions ?? {};
    return {
      start: {
        key: DEFAULT_START_KEY,
        kind: 'start',
        role: 'start',
        ports: defaultStartPorts(),
        position: positions.start ?? { x: 40, y: 160 },
        data: { type: 'start', value: graph.start },
      },
      nodes: graph.nodes.map((node) => ({
        key: node.key,
        kind: node.kind,
        role: 'step',
        ports: defaultStepPorts(),
        position: positions[node.key],
        data: { type: 'node', value: node },
      })),
      edges: graph.edges.map((edge) => ({
        key: edge.key,
        source: {
          nodeKey: edge.from === 'start' ? DEFAULT_START_KEY : edge.from,
          portId: DEFAULT_OUTPUT_PORT,
        },
        target: {
          nodeKey: edge.to,
          portId: DEFAULT_INPUT_PORT,
        },
        data: edge,
      })),
    };
  },
};

export function definitionCanvasIssues(
  graph: WorkflowDefinitionGraph,
): WorkflowIssue[] {
  return validateDefinitionGraph(graph).map((item) => ({
    code: item.code,
    severity: 'error',
    message: item.message,
    nodeKey: item.nodeKey === 'start' ? DEFAULT_START_KEY : item.nodeKey,
    edgeKey: item.edgeKey,
  }));
}

function issue(
  code: string,
  message: string,
  extra: Partial<WorkflowIssue> = {},
): WorkflowIssue {
  return { code, severity: 'error', message, ...extra };
}

function accept(graph: WorkflowDefinitionGraph): ApplyDefinitionIntentResult {
  return { graph, result: { status: 'accepted' } };
}

function reject(
  graph: WorkflowDefinitionGraph,
  issues: WorkflowIssue[],
): ApplyDefinitionIntentResult {
  return { graph, result: { status: 'rejected', issues } };
}

function isStartKey(key: string) {
  return key === 'start' || key === DEFAULT_START_KEY;
}

function toDomainKey(key: string) {
  return isStartKey(key) ? 'start' : key;
}

function nextKey(prefix: string, existing: Iterable<string>) {
  const used = new Set(existing);
  let index = used.size + 1;
  while (used.has(`${prefix}${index}`)) index += 1;
  return `${prefix}${index}`;
}

function mergePositions(
  graph: WorkflowDefinitionGraph,
  positions: Record<string, Point>,
): WorkflowDefinitionGraph {
  const next = { ...(graph.layout?.positions ?? {}) };
  Object.entries(positions).forEach(([key, point]) => {
    next[toDomainKey(key)] = { x: point[0], y: point[1] };
  });
  return { ...graph, layout: { ...graph.layout, positions: next } };
}

function bindingReferencesNode(path: string, nodeKey: string) {
  return (
    path === nodeKey ||
    path.startsWith(`${nodeKey}.`) ||
    path === `nodes.${nodeKey}` ||
    path.startsWith(`nodes.${nodeKey}.`)
  );
}

function hasValidNodeInput(input: unknown): input is DefinitionNodeInput {
  if (!input || typeof input !== 'object') return false;
  const candidate = input as Partial<DefinitionNodeInput>;
  return (
    WORKFLOW_NODE_KINDS.includes(candidate.kind as WorkflowDefinitionNode['kind']) &&
    typeof candidate.contributionId === 'string' &&
    candidate.contributionId.length > 0
  );
}

export function applyDefinitionWorkflowIntent(
  graph: WorkflowDefinitionGraph,
  intent: DefinitionWorkflowIntent,
): ApplyDefinitionIntentResult {
  switch (intent.type) {
    case 'node.add': {
      if (!hasValidNodeInput(intent.input)) {
        return reject(graph, [issue('invalid-node', 'Invalid workflow node input')]);
      }
      const key = nextKey('n', graph.nodes.map((node) => node.key));
      const node: WorkflowDefinitionNode = {
        key,
        kind: intent.input.kind,
        contributionId: intent.input.contributionId,
        ...(intent.input.config ? { config: intent.input.config } : {}),
      };
      const edges =
        graph.nodes.length === 0
          ? [
              ...graph.edges,
              {
                key: nextKey('e', graph.edges.map((edge) => edge.key)),
                from: 'start',
                to: key,
              },
            ]
          : graph.edges;
      return accept(
        mergePositions(
          { ...graph, nodes: [...graph.nodes, node], edges },
          { [key]: intent.position },
        ),
      );
    }
    case 'nodes.move':
    case 'layout.apply':
      return accept(mergePositions(graph, intent.positions));
    case 'nodes.delete': {
      if (intent.nodeKeys.some(isStartKey)) {
        return reject(graph, [
          issue('start-delete', 'Start nodes cannot be deleted', {
            nodeKey: DEFAULT_START_KEY,
          }),
        ]);
      }
      const removed = new Set(intent.nodeKeys);
      const positions = Object.fromEntries(
        Object.entries(graph.layout?.positions ?? {}).filter(
          ([key]) => !removed.has(key),
        ),
      );
      return accept({
        ...graph,
        nodes: graph.nodes.filter((node) => !removed.has(node.key)),
        edges: graph.edges.filter(
          (edge) => !removed.has(edge.from) && !removed.has(edge.to),
        ),
        bindings: graph.bindings.filter(
          (binding) =>
            !intent.nodeKeys.some(
              (key) =>
                bindingReferencesNode(binding.from, key) ||
                bindingReferencesNode(binding.to, key),
            ),
        ),
        layout: { ...graph.layout, positions },
      });
    }
    case 'node.update': {
      if (isStartKey(intent.nodeKey)) {
        return reject(graph, [
          issue('start-update', 'The start node is configured by the start event field', {
            nodeKey: DEFAULT_START_KEY,
          }),
        ]);
      }
      if (!graph.nodes.some((node) => node.key === intent.nodeKey)) {
        return reject(graph, [
          issue('node-missing', 'Node does not exist', {
            nodeKey: intent.nodeKey,
          }),
        ]);
      }
      return accept({
        ...graph,
        nodes: graph.nodes.map((node) =>
          node.key === intent.nodeKey ? { ...node, ...intent.patch } : node,
        ),
      });
    }
    case 'edge.connect': {
      const issues = canConnect(
        definitionGraphAdapter.project(graph),
        intent.source,
        intent.target,
      );
      if (issues.length) return reject(graph, issues);
      if (graph.edges.some((edge) => edge.key === intent.edgeKey)) {
        return reject(graph, [
          issue('duplicate-edge', 'An edge with this key already exists', {
            edgeKey: intent.edgeKey,
          }),
        ]);
      }
      return accept({
        ...graph,
        edges: [
          ...graph.edges,
          {
            key: intent.edgeKey,
            from: toDomainKey(intent.source.nodeKey),
            to: toDomainKey(intent.target.nodeKey),
          },
        ],
      });
    }
    case 'edge.reconnect': {
      if (!graph.edges.some((edge) => edge.key === intent.edgeKey)) {
        return reject(graph, [
          issue('edge-missing', 'Edge does not exist', {
            edgeKey: intent.edgeKey,
          }),
        ]);
      }
      const withoutCurrent = {
        ...graph,
        edges: graph.edges.filter((edge) => edge.key !== intent.edgeKey),
      };
      const issues = canConnect(
        definitionGraphAdapter.project(withoutCurrent),
        intent.source,
        intent.target,
      );
      if (issues.length) return reject(graph, issues);
      return accept({
        ...graph,
        edges: graph.edges.map((edge) =>
          edge.key === intent.edgeKey
            ? {
                ...edge,
                from: toDomainKey(intent.source.nodeKey),
                to: toDomainKey(intent.target.nodeKey),
              }
            : edge,
        ),
      });
    }
    case 'edges.delete': {
      const removed = new Set(intent.edgeKeys);
      return accept({
        ...graph,
        edges: graph.edges.filter((edge) => !removed.has(edge.key)),
      });
    }
    case 'edge.update': {
      if (!graph.edges.some((edge) => edge.key === intent.edgeKey)) {
        return reject(graph, [
          issue('edge-missing', 'Edge does not exist', {
            edgeKey: intent.edgeKey,
          }),
        ]);
      }
      return accept({
        ...graph,
        edges: graph.edges.map((edge) =>
          edge.key === intent.edgeKey ? { ...edge, ...intent.patch } : edge,
        ),
      });
    }
    case 'subgraph.duplicate':
      return reject(graph, [
        issue(
          'unsupported-intent',
          'Workflow subgraph duplication is not enabled in this editor',
        ),
      ]);
  }
}
