import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_START_KEY } from '@board/workflow';
import {
  emptyWorkflowGraph,
  type WorkflowDefinitionGraph,
} from '@true-north/plugin-contract';
import {
  applyDefinitionWorkflowIntent,
  definitionGraphAdapter,
} from '../canvas-adapter.ts';

function graph(): WorkflowDefinitionGraph {
  return {
    ...emptyWorkflowGraph(),
    start: { eventContributionId: 'growth.todoCompleted' },
    nodes: [
      {
        key: 'confirm',
        kind: 'workspace',
        contributionId: 'expense.confirm',
      },
      {
        key: 'create',
        kind: 'command',
        contributionId: 'expense.create',
      },
    ],
    edges: [
      { key: 'e1', from: 'start', to: 'confirm' },
      { key: 'e2', from: 'confirm', to: 'create' },
    ],
    bindings: [
      { from: 'event.payload.title', to: 'confirm.input.title' },
      { from: 'confirm.output.amount', to: 'create.input.amount' },
    ],
    layout: {
      positions: {
        start: { x: 40, y: 80 },
        confirm: { x: 280, y: 80 },
      },
    },
  };
}

test('projects the canonical graph without changing domain keys', () => {
  const projection = definitionGraphAdapter.project(graph());
  assert.equal(projection.start?.key, DEFAULT_START_KEY);
  assert.deepEqual(projection.start?.position, { x: 40, y: 80 });
  assert.equal(projection.nodes[0]?.key, 'confirm');
  assert.equal(projection.edges[0]?.source.nodeKey, DEFAULT_START_KEY);
  assert.equal(projection.edges[0]?.target.nodeKey, 'confirm');
});

test('maps canvas positions back to the canonical start key', () => {
  const applied = applyDefinitionWorkflowIntent(graph(), {
    requestId: 'move',
    type: 'nodes.move',
    positions: {
      [DEFAULT_START_KEY]: [12, 24],
      create: [360, 80],
    },
  });
  assert.equal(applied.result.status, 'accepted');
  assert.deepEqual(applied.graph.layout?.positions?.start, { x: 12, y: 24 });
  assert.deepEqual(applied.graph.layout?.positions?.create, { x: 360, y: 80 });
});

test('adds the first node with a start edge', () => {
  const applied = applyDefinitionWorkflowIntent(emptyWorkflowGraph(), {
    requestId: 'add',
    type: 'node.add',
    input: {
      kind: 'command',
      contributionId: 'expense.create',
    },
    position: [280, 80],
  });
  assert.equal(applied.result.status, 'accepted');
  assert.equal(applied.graph.nodes.length, 1);
  assert.equal(applied.graph.edges[0]?.from, 'start');
  assert.equal(applied.graph.edges[0]?.to, applied.graph.nodes[0]?.key);
});

test('rejects a connection that would create a cycle', () => {
  const applied = applyDefinitionWorkflowIntent(graph(), {
    requestId: 'connect',
    type: 'edge.connect',
    edgeKey: 'cycle',
    source: { nodeKey: 'create', portId: 'out' },
    target: { nodeKey: 'confirm', portId: 'in' },
  });
  assert.equal(applied.result.status, 'rejected');
  assert.equal(
    applied.result.status === 'rejected'
      ? applied.result.issues?.some((item) => item.code === 'cycle')
      : false,
    true,
  );
});

test('applies auto-layout positions onto the canonical graph', () => {
  const applied = applyDefinitionWorkflowIntent(graph(), {
    requestId: 'layout',
    type: 'layout.apply',
    positions: {
      confirm: [120, 240],
      create: [360, 240],
    },
  });
  assert.equal(applied.result.status, 'accepted');
  assert.deepEqual(applied.graph.layout?.positions?.confirm, { x: 120, y: 240 });
  assert.deepEqual(applied.graph.layout?.positions?.create, { x: 360, y: 240 });
});

test('connects the start node using the domain start key', () => {
  const source = { ...graph(), edges: [] };
  const applied = applyDefinitionWorkflowIntent(source, {
    requestId: 'connect',
    type: 'edge.connect',
    edgeKey: 'e-start',
    source: { nodeKey: DEFAULT_START_KEY, portId: 'out' },
    target: { nodeKey: 'confirm', portId: 'in' },
  });
  assert.equal(applied.result.status, 'accepted');
  assert.deepEqual(applied.graph.edges.at(-1), {
    key: 'e-start',
    from: 'start',
    to: 'confirm',
  });
});

test('deleting a node removes incident edges, positions and bindings', () => {
  const applied = applyDefinitionWorkflowIntent(graph(), {
    requestId: 'delete',
    type: 'nodes.delete',
    nodeKeys: ['confirm'],
  });
  assert.equal(applied.result.status, 'accepted');
  assert.deepEqual(
    applied.graph.nodes.map((node) => node.key),
    ['create'],
  );
  assert.deepEqual(applied.graph.edges, []);
  assert.equal(applied.graph.layout?.positions?.confirm, undefined);
  assert.deepEqual(applied.graph.bindings, []);
});
