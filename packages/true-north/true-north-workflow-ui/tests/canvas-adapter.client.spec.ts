/** Original engine projections and transactions preserve authored graph fields and identities. */
import assert from 'node:assert/strict'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { test } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import {
  createFrameCell,
  deleteCells,
  isEdgeCell,
  isNodeCell,
  replaceTerminal,
  snapTerminal,
  translateCellSelection,
  validateCellStore,
  type CellOperation,
  type CellStore,
  type EdgeCell,
  type NodeCell,
} from '@sue/board-core'
import { autoLayoutWorkflow, WorkflowStartNodeUtil } from '@sue/board-workflow'
import type { WorkflowDefinitionGraph, WorkflowContributionId } from '@deepseek-ai/dsh-true-north-workflow/types'
import { emptyGraph as emptyWorkflowGraph, layout } from '../src/client/editor-model.ts'
import {
  applyDefinitionCanvasTransaction,
  createDefinitionCanvasRegistry,
  DEFINITION_FRAME_ID,
  DEFINITION_START_ID,
  definitionEdgeCellId,
  definitionFrameAdapter,
  definitionNodeCellId,
  inspectDefinitionCanvas,
} from '../src/client/canvas-adapter.ts'

function required<T>(value: T | undefined): T {
  assert.ok(value !== undefined)
  return value
}
function graph(): WorkflowDefinitionGraph {
  return {
    ...emptyWorkflowGraph(),
    start: {
      eventContributionId: brandString<WorkflowContributionId>('growth.todoCompleted'),
      filter: { source: 'test' },
    },
    nodes: [
      {
        key: 'confirm',
        kind: 'workspace',
        contributionId: brandString<WorkflowContributionId>('expense.confirm'),
        config: { keep: true },
      },
      { key: 'create', kind: 'command', contributionId: brandString<WorkflowContributionId>('expense.create') },
    ],
    edges: [
      {
        key: 'e1',
        from: 'start',
        to: 'confirm',
        condition: { approved: true },
      },
      { key: 'e2', from: 'confirm', to: 'create' },
    ],
    bindings: [
      { from: 'event.payload.title', to: 'confirm.input.title' },
      { from: 'nodes.confirm.output.amount', to: 'create.input.amount' },
      { from: 'confirmation.output.amount', to: 'create.input.other' },
    ],
    layout: {
      positions: { start: { x: 40, y: 80 }, confirm: { x: 280, y: 80 } },
    },
  }
}
const registry = createDefinitionCanvasRegistry()
const snapshot = (g: WorkflowDefinitionGraph) =>
  definitionFrameAdapter.toFrameSnapshot(g).store
function node(store: CellStore, key: string): NodeCell {
  const cell = store.cells[definitionNodeCellId(key)]
  assert.ok(isNodeCell(cell))
  return cell
}
const apply = (g: WorkflowDefinitionGraph, operations: CellOperation[]) =>
  applyDefinitionCanvasTransaction(
    g,
    { id: randomUUID(), operations },
    registry,
  )
function edge(
  source: string,
  target: string,
  id = randomUUID(),
): EdgeCell {
  return {
    id,
    kind: 'workflow-edge',
    cellType: 'edge',
    source: { cellId: definitionNodeCellId(source), portId: 'out' },
    target: { cellId: definitionNodeCellId(target), portId: 'in' },
    route: { mode: 'auto' },
  }
}
const insert = (cell: EdgeCell): CellOperation => ({
  type: 'insert_cell',
  parentId: DEFINITION_FRAME_ID,
  cell,
})
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze)
    Object.freeze(value)
  }
  return value
}

test('workflow scene membership retains the domain editing policies', () => {
  const canvasRegistry = createDefinitionCanvasRegistry()
  const store = snapshot(graph())
  const start = node(store, 'start')
  const util = required(canvasRegistry.get(start.kind))
  assert.deepEqual(canvasRegistry.scenes.map(scene => scene.id), ['workflow'])
  assert.deepEqual(util.members?.(start), [
    DEFINITION_START_ID,
    definitionNodeCellId('confirm'),
    definitionNodeCellId('create'),
  ])
  const capabilities = util.capabilities?.(store, start, 'root')
  assert.equal(capabilities?.delete, false)
  assert.equal(capabilities?.resize, false)
  assert.equal(capabilities?.rotate, false)
  assert.equal(capabilities?.edit, false)
})

test('projects empty and partially positioned graphs without mutating source data', () => {
  const empty = snapshot(freeze(emptyWorkflowGraph()))
  assert.equal(node(empty, 'start').geometry.x, 40)
  assert.equal(node(empty, 'start').geometry.y, 160)
  const source = freeze(graph())
  const store = snapshot(source)
  assert.deepEqual(validateCellStore(store, registry), [])
  assert.equal(node(store, 'confirm').geometry.x, 280)
  assert.ok(Number.isFinite(node(store, 'create').geometry.y))
  assert.equal(source.layout?.positions?.create, undefined)
  assert.deepEqual(
    (node(store, 'start').data as { memberIds: string[] }).memberIds,
    [
      DEFINITION_START_ID,
      definitionNodeCellId('confirm'),
      definitionNodeCellId('create'),
    ],
  )
  assert.equal(node(store, 'confirm').data, undefined)
})

test('namespaces node and edge keys, special characters and legacy UUID identities', () => {
  const source = graph()
  required(source.edges[0]).key = 'confirm'
  source.nodes.push({
    key: 'a:/%你好',
    kind: 'interaction',
    contributionId: brandString<WorkflowContributionId>('test.interaction'),
  })
  const uuid = randomUUID()
  required(source.edges[1]).key = uuid
  const store = snapshot(source)
  assert.ok(store.cells[definitionNodeCellId('confirm')])
  assert.ok(store.cells[definitionEdgeCellId('confirm')])
  assert.notEqual(
    definitionNodeCellId('confirm'),
    definitionEdgeCellId('confirm'),
  )
  assert.ok(store.cells[definitionNodeCellId('a:/%你好')])
  assert.equal(store.cells[uuid]?.id, uuid)
  assert.equal(node(store, 'a:/%你好').kind, 'workflow-task')
})

test('moves only explicitly touched positions and preserves all business fields', () => {
  const source = freeze(graph())
  const before = node(snapshot(source), 'confirm')
  const result = apply(source, [
    {
      type: 'replace_cell',
      cell: { ...before, geometry: { ...before.geometry, x: 125, y: 250 } },
    },
  ])
  assert.equal(result.result.status, 'accepted')
  assert.deepEqual(result.graph.layout?.positions?.confirm, { x: 125, y: 250 })
  assert.equal(result.graph.layout?.positions?.create, undefined)
  assert.equal(result.graph.nodes[0], source.nodes[0])
  assert.equal(result.graph.start, source.start)
  assert.equal(result.graph.bindings, source.bindings)
  assert.equal(required(result.graph.edges[0]).condition, required(source.edges[0]).condition)
  assert.equal(result.graph.rollbackPolicy, source.rollbackPolicy)
})

test('start move util moves only the anchor; batch moves and layout persist positions', () => {
  const source = graph()
  const store = snapshot(source)
  const start = node(store, 'start')
  const util = registry.get('workflow-start') as WorkflowStartNodeUtil
  const operations = util.move(store, start, {
    ...start.geometry,
    x: 12,
    y: 24,
  })
  assert.equal(operations.length, 1)
  const moved = apply(source, operations)
  assert.equal(moved.result.status, 'accepted')
  assert.deepEqual(moved.graph.layout?.positions?.start, { x: 12, y: 24 })
  assert.deepEqual(
    moved.graph.layout?.positions?.confirm,
    source.layout?.positions?.confirm,
  )
  const laidOut = layout(source)
  assert.ok(laidOut.layout?.positions?.create)
  const multi = apply(
    source,
    ['confirm', 'create'].map((key, index) => {
      const before = node(store, key)
      return {
        type: 'replace_cell',
        cell: {
          ...before,
          geometry: { ...before.geometry, x: index * 300, y: 400 },
        },
      }
    }),
  )
  assert.equal(multi.result.status, 'accepted')
  assert.equal(multi.graph.layout?.positions?.create?.y, 400)
  const nativeMulti = apply(
    source,
    translateCellSelection(
      store,
      [DEFINITION_START_ID, definitionNodeCellId('confirm')],
      [12, 24],
      registry,
    ),
  )
  assert.equal(nativeMulti.result.status, 'accepted')
  assert.deepEqual(nativeMulti.graph.layout?.positions?.start, {
    x: 52,
    y: 104,
  })
  assert.deepEqual(nativeMulti.graph.layout?.positions?.confirm, {
    x: 292,
    y: 104,
  })
  assert.equal(nativeMulti.graph.layout?.positions?.create, undefined)
})

test('native UUID connection keeps its identity and supports immediate reconnect/delete', () => {
  const source = { ...graph(), edges: [] }
  const addedEdge = { ...edge('start', 'confirm'), data: undefined }
  const added = apply(source, [insert(addedEdge)])
  assert.equal(added.result.status, 'accepted')
  assert.equal(required(added.graph.edges[0]).key, addedEdge.id)
  const store = snapshot(added.graph)
  const currentEdge = store.cells[addedEdge.id]
  assert.ok(isEdgeCell(currentEdge))
  const reconnected = apply(added.graph, [
    {
      type: 'replace_cell',
      cell: {
        ...currentEdge,
        target: { cellId: definitionNodeCellId('create'), portId: 'in' },
      },
    },
  ])
  assert.equal(reconnected.result.status, 'accepted', JSON.stringify(reconnected.result))
  assert.equal(required(reconnected.graph.edges[0]).to, 'create')
  assert.equal(
    snapshot(reconnected.graph).cells[addedEdge.id]?.id,
    addedEdge.id,
  )
  assert.equal(
    apply(reconnected.graph, [{ type: 'remove_cell', cellId: addedEdge.id }])
      .graph.edges.length,
    0,
  )
})

test('reconnecting legacy edges preserves keys and conditions', () => {
  const source = graph()
  const store = snapshot(source)
  const current = store.cells[definitionEdgeCellId('e1')] as EdgeCell
  const target = node(store, 'create').geometry
  const terminal = snapTerminal(
    store,
    DEFINITION_FRAME_ID,
    [target.x, target.y + target.height / 2],
    'target',
    'workflow-edge',
    12,
    registry,
  )
  const result = apply(source, [
    {
      type: 'replace_cell',
      cell: replaceTerminal(store, current, 'target', terminal),
    },
  ])
  assert.equal(result.result.status, 'accepted')
  assert.deepEqual(result.graph.edges[0], { ...source.edges[0], to: 'create' })
})

test('deleting a node cleans incident edges, positions and exact binding references', () => {
  const source = graph()
  const result = apply(
    source,
    deleteCells(snapshot(source), [definitionNodeCellId('confirm')], { registry }),
  )
  assert.equal(result.result.status, 'accepted')
  assert.deepEqual(
    result.graph.nodes.map(item => item.key),
    ['create'],
  )
  assert.deepEqual(result.graph.edges, [])
  assert.equal(result.graph.layout?.positions?.confirm, undefined)
  assert.deepEqual(result.graph.bindings, [source.bindings[2]])
  assert.deepEqual(validateCellStore(snapshot(result.graph), registry), [])
})

test('invalid connections are rejected atomically without changing the graph', () => {
  const source = freeze(graph())
  const invalid = [
    edge('create', 'confirm'),
    edge('confirm', 'confirm'),
    edge('start', 'confirm'),
    edge('confirm', 'start'),
    edge('missing', 'create'),
    { ...edge('start', 'create'), data: { config: 'Injected' } },
    {
      ...edge('start', 'create'),
      source: { cellId: DEFINITION_START_ID, portId: 'in' },
    },
    {
      ...edge('start', 'create'),
      target: { point: [0, 0] as [number, number] },
    },
  ]
  for (const cell of invalid) {
    const result = apply(source, [insert(cell)])
    assert.equal(result.result.status, 'rejected')
    assert.equal(result.graph, source)
  }
})

test('rejects unsupported edits, foreign cells and anchor deletion even in mixed batches', () => {
  const source = freeze(graph())
  const store = snapshot(source)
  const before = node(store, 'confirm')
  const existingEdge = store.cells[definitionEdgeCellId('e1')] as EdgeCell
  const invalid: CellOperation[] = [
    { type: 'remove_cell', cellId: DEFINITION_START_ID },
    { type: 'remove_cell', cellId: DEFINITION_FRAME_ID },
    { type: 'remove_cell', cellId: 'unknown' },
    {
      type: 'insert_cell',
      parentId: DEFINITION_FRAME_ID,
      cell: createFrameCell('foreign'),
    },
    {
      type: 'replace_cell',
      cell: { ...before, geometry: { ...before.geometry, width: 999 } },
    },
    {
      type: 'replace_cell',
      cell: { ...before, geometry: { ...before.geometry, rotation: 1 } },
    },
    {
      type: 'replace_cell',
      cell: { ...before, content: { label: 'Changed' } },
    },
    { type: 'replace_cell', cell: { ...before, data: { config: 'Injected' } } },
    { type: 'replace_cell', cell: { ...before, locked: true } },
    {
      type: 'replace_cell',
      cell: { ...existingEdge, route: { mode: 'orthogonal' } },
    },
    {
      type: 'replace_cell',
      cell: { ...existingEdge, labels: [{ text: 'Injected' }] } as EdgeCell,
    },
    { type: 'patch_cells', cells: {} },
    {
      type: 'move_cell',
      cellId: before.id,
      parentId: DEFINITION_FRAME_ID,
      index: 0,
    },
  ]
  const move: CellOperation = {
    type: 'replace_cell',
    cell: { ...before, geometry: { ...before.geometry, x: 999 } },
  }
  for (const operation of invalid) {
    const result = apply(source, [move, operation])
    assert.equal(result.result.status, 'rejected')
    assert.equal(result.graph, source)
  }
  const capabilities = (
    registry.get('workflow-start') as WorkflowStartNodeUtil
  ).capabilities(store, node(store, 'start'), 'root')
  assert.equal(capabilities.delete, false)
  assert.equal(capabilities.edit, false)
  assert.equal(capabilities.resize, false)
})

test('binding errors do not block structural edits, and no-op preserves source identity', () => {
  const source = { ...graph(), bindings: [{ from: 'invalid', to: 'invalid' }] }
  assert.equal(
    inspectDefinitionCanvas(source).some(issue => issue.blocking),
    false,
  )
  assert.equal(
    apply(source, autoLayoutWorkflow(snapshot(source), DEFINITION_START_ID, registry))
      .result.status,
    'accepted',
  )
  assert.equal(
    apply(
      source,
      deleteCells(snapshot(source), [definitionNodeCellId('confirm')], { registry }),
    ).result.status,
    'accepted',
  )
  assert.equal(apply(source, []).graph, source)
  assert.equal(
    apply(source, [
      { type: 'replace_cell', cell: node(snapshot(source), 'confirm') },
    ]).graph,
    source,
  )
})

test('malformed graphs block mounting without repairing or dropping source data', () => {
  const sources = [
    { ...graph(), nodes: [...graph().nodes, required(graph().nodes[0])] },
    {
      ...graph(),
      edges: [...graph().edges, { key: 'e3', from: 'create', to: 'confirm' }],
    },
    {
      ...graph(),
      edges: [...graph().edges, { key: 'e3', from: 'missing', to: 'confirm' }],
    },
    {
      ...graph(),
      edges: [...graph().edges, { key: 'e3', from: 'start', to: 'confirm' }],
    },
    { ...graph(), layout: { positions: { confirm: { x: Infinity, y: 0 } } } },
  ]
  for (const source of sources) {
    freeze(source)
    assert.ok(inspectDefinitionCanvas(source).some(issue => issue.blocking))
    assert.throws(() => snapshot(source))
    const result = apply(source, [
      { type: 'remove_cell', cellId: definitionNodeCellId('confirm') },
    ])
    assert.equal(result.graph, source)
    assert.equal(result.result.status, 'rejected')
  }
})
