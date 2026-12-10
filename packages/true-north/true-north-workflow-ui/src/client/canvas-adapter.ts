/** Original Frame projection and constrained cell transactions retain the authored business graph. */
import {
  applyCellOperations,
  createCellRegistry,
  createFrameCell,
  isEdgeCell,
  isNodeCell,
  ThemeColorMode,
  type Cell,
  type CellOperation,
  type CellRegistry,
  type CellStore,
  type CellTransaction,
  type CellUtil,
  type EdgeCell,
  type FrameMount,
  type FrameSnapshot,
  type NodeGeometry,
  type Point,
} from '@sue/board-core'
import {
  createWorkflowStartCell,
  createWorkflowTaskCell,
  createWorkflowPlugin,
  WorkflowEdgeUtil,
  WorkflowStartNodeUtil,
  WorkflowTaskNodeUtil,
  type WorkflowStartData,
} from '@sue/board-workflow'
import type { FrameAdapter, FrameIntentResult } from '@sue/board-react'
import type { WorkflowDefinitionGraph } from '@deepseek-ai/dsh-true-north-workflow/types'

/** Stable root Frame identifier retained from the original canvas. */
export const DEFINITION_FRAME_ID = 'tn-workflow-frame'
/** Stable start cell identifier retained from the original canvas. */
export const DEFINITION_START_ID = 'tn-workflow-start'
/** Start capsule width in canvas world units. */
export const DEFINITION_START_WIDTH = 164
/** Authored step card width in canvas world units. */
export const DEFINITION_NODE_WIDTH = 212
/** Shared height across start and step cells so horizontal port centers stay level. */
export const DEFINITION_NODE_HEIGHT = 64

const DEFINITION_RANK_GAP = 80
const DEFINITION_PAIRED_GAP = 60
const DEFINITION_ROW_GAP = 40
const DEFAULT_START_ORIGIN: Point = [40, 160]
const uuidV4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
/**
 * Map an authored node key to its original namespaced cell identifier.
 * @param key - Start or authored node key.
 * @returns the stable canvas cell identifier.
 */
export const definitionNodeCellId = (key: string): string =>
  key === 'start'
    ? DEFINITION_START_ID
    : `tn-workflow-node:${encodeURIComponent(key)}`
/**
 * Retain native UUID connection identities and namespace legacy authored keys.
 * @param key - Authored edge key.
 * @returns its stable canvas cell identifier.
 */
export const definitionEdgeCellId = (key: string): string =>
  uuidV4.test(key) ? key : `tn-workflow-edge:${encodeURIComponent(key)}`

/** Accepted graph or the unchanged graph with a rejected canvas intent. */
export type DefinitionCanvasResult = {
  graph: WorkflowDefinitionGraph
  result: FrameIntentResult
}
/** Structural issue that prevents a lossless original Frame projection. */
export type DefinitionCanvasIssue = {
  code: string
  message: string
  nodeKey?: string
  edgeKey?: string
  blocking: boolean
}

/**
 * Inspect projection prerequisites without repairing authored data or validating publication.
 * @param graph - Authored graph, including incomplete drafts.
 * @returns blocking structural or geometry issues.
 */
export function inspectDefinitionCanvas(
  graph: WorkflowDefinitionGraph,
): DefinitionCanvasIssue[] {
  const issues: DefinitionCanvasIssue[] = []
  const nodes = new Set(['start']), edges = new Set<string>()
  for (const node of graph.nodes) {
    if (nodes.has(node.key)) issues.push({ code: 'duplicate-node', message: 'duplicate-node', nodeKey: node.key, blocking: true })
    nodes.add(node.key)
  }
  for (const edge of graph.edges) {
    if (edges.has(edge.key)) issues.push({ code: 'duplicate-edge', message: 'duplicate-edge', edgeKey: edge.key, blocking: true })
    edges.add(edge.key)
    if (!nodes.has(edge.from) || !nodes.has(edge.to) || edge.to === 'start')
      issues.push({ code: 'unknown-endpoint', message: 'unknown-endpoint', edgeKey: edge.key, blocking: true })
    if (edge.from === edge.to) issues.push({ code: 'self-loop', message: 'self-loop', edgeKey: edge.key, blocking: true })
  }
  const connections = new Set<string>()
  const incoming = new Map([...nodes].map(key => [key, 0]))
  for (const edge of graph.edges) {
    const identity = JSON.stringify([edge.from, edge.to])
    if (connections.has(identity)) issues.push({ code: 'duplicate-connection', message: 'duplicate-connection', edgeKey: edge.key, blocking: true })
    connections.add(identity)
    if (nodes.has(edge.from) && nodes.has(edge.to)) incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1)
  }
  const ready = [...nodes].filter(key => incoming.get(key) === 0)
  let visited = 0
  while (ready.length) {
    const from = ready.pop()
    if (from === undefined) break
    visited++
    for (const edge of graph.edges.filter(edge => edge.from === from && nodes.has(edge.to))) {
      const remaining = (incoming.get(edge.to) ?? 0) - 1
      incoming.set(edge.to, remaining)
      if (remaining === 0) ready.push(edge.to)
    }
  }
  if (visited !== nodes.size) issues.push({ code: 'cycle', message: 'cycle', blocking: true })
  for (const [key, point] of Object.entries(graph.layout?.positions ?? {})) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y))
      issues.push({
        code: 'invalid-position',
        message: 'Invalid workflow position',
        nodeKey: key,
        blocking: true,
      })
  }
  return issues
}

class DefinitionStartUtil extends WorkflowStartNodeUtil {
  override capabilities(store: CellStore, cell: Cell, mount: FrameMount) {
    return {
      ...super.capabilities(store, cell, mount),
      resize: false,
      rotate: false,
      edit: false,
    }
  }
  override move(
    _store: CellStore,
    cell: Cell,
    geometry: NodeGeometry,
  ): CellOperation[] {
    if (!isNodeCell(cell)) return []
    return [
      {
        type: 'replace_cell',
        cell: {
          ...cell,
          geometry,
          data: {
            ...(cell.data as WorkflowStartData),
            origin: [geometry.x, geometry.y],
          },
        },
      },
    ]
  }
}
class DefinitionTaskUtil extends WorkflowTaskNodeUtil {
  // oxlint-disable-next-line sonarjs/no-identical-functions -- Distinct engine utils require the same domain editing restrictions.
  override capabilities(store: CellStore, cell: Cell, mount: FrameMount) {
    return {
      ...super.capabilities(store, cell, mount),
      resize: false,
      rotate: false,
      edit: false,
    }
  }
}
class DefinitionEdgeUtil extends WorkflowEdgeUtil {
  override capabilities(store: CellStore, cell: Cell, mount: FrameMount) {
    return {
      ...super.capabilities(store, cell, mount),
      move: false,
      resize: false,
      rotate: false,
      edit: false,
    }
  }
}
/**
 * Create a workflow registry with domain editing policies and scene membership.
 * @returns the registry with anchor-only movement and structural editing restrictions.
 */
export function createDefinitionCanvasRegistry(): CellRegistry {
  const workflow = createWorkflowPlugin()
  const restrictions = new Map<string, CellUtil>([
    ['workflow-start', new DefinitionStartUtil()],
    ['workflow-task', new DefinitionTaskUtil()],
    ['workflow-edge', new DefinitionEdgeUtil()],
  ])
  return createCellRegistry({ plugins: [{
    ...workflow,
    install(registry) {
      workflow.install({ ...registry, register(util) {
        const restricted = restrictions.get(util.kind)
        // Workflow membership and translation remain owned by the installed plugin.
        registry.register(restricted ? Object.assign(restricted, util) : util)
      } })
    },
  }] })
}

/**
 * Compute centered, barycenter-ordered coordinates for start and every authored step.
 * @param graph - Current workflow draft, including incomplete or cyclic drafts.
 * @returns deterministic positions keyed by `'start'` and each authored node key.
 */
export function arrangeWorkflowPositions(
  graph: WorkflowDefinitionGraph,
): Record<string, { x: number; y: number }> {
  const anchor = graph.layout?.positions?.start
  const originX = anchor && Number.isFinite(anchor.x) ? anchor.x : DEFAULT_START_ORIGIN[0]
  const originY = anchor && Number.isFinite(anchor.y) ? anchor.y : DEFAULT_START_ORIGIN[1]
  const keys = ['start', ...graph.nodes.map(node => node.key)]
  const nodeByKey = new Map(graph.nodes.map(node => [node.key, node]))
  const sourceOrder = new Map(keys.map((key, index) => [key, index]))
  const incoming = new Map(keys.map(key => [key, [] as string[]]))
  const outgoing = new Map(keys.map(key => [key, [] as string[]]))
  for (const edge of graph.edges) {
    if (!sourceOrder.has(edge.from) || !sourceOrder.has(edge.to) || edge.from === edge.to) continue
    incoming.get(edge.to)?.push(edge.from)
    outgoing.get(edge.from)?.push(edge.to)
  }
  const ranks = new Map<string, number>([['start', 0]])
  const visiting = new Set<string>()
  const rankOf = (key: string): number => {
    const cached = ranks.get(key)
    if (cached !== undefined) return cached
    if (visiting.has(key)) return 1
    visiting.add(key)
    const parents = incoming.get(key) ?? []
    const rank = parents.length ? Math.max(...parents.map(rankOf)) + 1 : 1
    visiting.delete(key)
    ranks.set(key, rank)
    return rank
  }
  for (const key of keys) rankOf(key)

  const columns = new Map<number, string[]>()
  for (const key of keys) {
    const rank = ranks.get(key) ?? 0
    const bucket = columns.get(rank) ?? []
    bucket.push(key)
    columns.set(rank, bucket)
  }
  const rankIds = [...columns.keys()].sort((a, b) => a - b)
  const indexInRank = (): Map<string, number> => {
    const order = new Map<string, number>()
    for (const rank of rankIds) {
      const members = columns.get(rank) ?? []
      members.forEach((key, index) => { order.set(key, index) })
    }
    return order
  }
  const sortColumnByNeighbors = (rank: number, neighbors: Map<string, string[]>): void => {
    const members = columns.get(rank)
    if (!members || members.length <= 1) return
    const current = indexInRank()
    const score = new Map<string, number>()
    for (const key of members) {
      const linked = (neighbors.get(key) ?? []).filter(other => ranks.get(other) !== rank)
      if (!linked.length) {
        score.set(key, Number.POSITIVE_INFINITY)
        continue
      }
      const total = linked.reduce((sum, other) => sum + (current.get(other) ?? 0), 0)
      score.set(key, total / linked.length)
    }
    members.sort((a, b) => {
      const diff = (score.get(a) ?? 0) - (score.get(b) ?? 0)
      return diff !== 0 ? diff : (sourceOrder.get(a) ?? 0) - (sourceOrder.get(b) ?? 0)
    })
  }
  for (let pass = 0; pass < 2; pass++) {
    for (const rank of rankIds) if (rank > 0) sortColumnByNeighbors(rank, incoming)
    for (let i = rankIds.length - 2; i >= 1; i--) {
      const rank = rankIds[i]
      if (rank !== undefined) sortColumnByNeighbors(rank, outgoing)
    }
  }

  const widthOf = (key: string): number =>
    key === 'start' ? DEFINITION_START_WIDTH : DEFINITION_NODE_WIDTH
  const columnX = new Map<number, number>()
  let cursorX = originX
  for (let i = 0; i < rankIds.length; i++) {
    const rank = rankIds[i]
    if (rank === undefined) continue
    const members = columns.get(rank) ?? []
    columnX.set(rank, cursorX)
    const width = Math.max(...members.map(widthOf))
    const nextRank = rankIds[i + 1]
    const nextMembers = nextRank === undefined ? [] : (columns.get(nextRank) ?? [])
    const pairedOnly =
      members.length > 0 &&
      members.length === nextMembers.length &&
      members.every((key) => {
        const out = outgoing.get(key) ?? []
        const target = out[0]
        return (
          out.length === 1 &&
          target !== undefined &&
          nextMembers.includes(target) &&
          nodeByKey.get(key)?.kind === 'workspace' &&
          nodeByKey.get(target)?.kind === 'command' &&
          (incoming.get(target)?.length ?? 0) === 1
        )
      })
    cursorX += width + (pairedOnly ? DEFINITION_PAIRED_GAP : DEFINITION_RANK_GAP)
  }

  const midY = originY + DEFINITION_NODE_HEIGHT / 2
  const pitch = DEFINITION_NODE_HEIGHT + DEFINITION_ROW_GAP
  const positions: Record<string, { x: number; y: number }> = {}
  for (const rank of rankIds) {
    const members = columns.get(rank) ?? []
    const x = columnX.get(rank) ?? originX
    if (members.length === 1) {
      const key = members[0]
      if (key === undefined) continue
      const parents = (incoming.get(key) ?? []).flatMap((parent) => {
        const point = positions[parent]
        return point ? [point] : []
      })
      const alignedY =
        key === 'start'
          ? originY
          : parents.length
            ? Math.round(parents.reduce((sum, point) => sum + point.y, 0) / parents.length)
            : originY
      positions[key] = { x, y: alignedY }
      continue
    }
    const height = members.length * DEFINITION_NODE_HEIGHT + (members.length - 1) * DEFINITION_ROW_GAP
    const topY = Math.round(midY - height / 2)
    members.forEach((key, index) => {
      positions[key] = { x, y: topY + index * pitch }
    })
  }
  return positions
}

/** Lossless original Frame/Cell projection; missing geometry uses centered dependency layout. */
export const definitionFrameAdapter: FrameAdapter<WorkflowDefinitionGraph> = {
  toFrameSnapshot(graph): FrameSnapshot {
    const blocking = inspectDefinitionCanvas(graph).filter(
      issue => issue.blocking,
    )
    if (blocking.length)
      throw new Error(blocking.map(issue => issue.message).join('; '))
    const positions = graph.layout?.positions ?? {}
    const arranged = graph.nodes.some(node => !positions[node.key])
      ? arrangeWorkflowPositions(graph)
      : undefined
    const origin: Point = [
      positions.start?.x ?? DEFAULT_START_ORIGIN[0],
      positions.start?.y ?? DEFAULT_START_ORIGIN[1],
    ]
    const root = createFrameCell(DEFINITION_FRAME_ID)
    root.view = {
      ...root.view,
      theme: {
        themeColorMode: ThemeColorMode.default,
        gridEnabled: true,
        gridSize: 24,
      },
    }
    const start = createWorkflowStartCell(DEFINITION_START_ID, origin)
    start.geometry = {
      ...start.geometry,
      width: DEFINITION_START_WIDTH,
      height: DEFINITION_NODE_HEIGHT,
      derived: false,
    }
    start.content = { label: graph.start.eventContributionId }
    start.ports = [
      { id: 'out', side: 'right', direction: 'output', offset: 0.5 },
    ]
    if (!start.data) throw new Error('Workflow start data is required')
    start.data = { ...start.data, memberIds: [
      DEFINITION_START_ID,
      ...graph.nodes.map(node => definitionNodeCellId(node.key)),
    ] }
    const cells: Record<string, Cell> = { [root.id]: root, [start.id]: start }
    for (const node of graph.nodes) {
      const point = positions[node.key] ?? arranged?.[node.key]
      const cell = createWorkflowTaskCell(definitionNodeCellId(node.key))
      cell.geometry = {
        ...cell.geometry,
        ...(point ? { x: point.x, y: point.y } : {}),
        width: DEFINITION_NODE_WIDTH,
        height: DEFINITION_NODE_HEIGHT,
        derived: false,
      }
      cell.content = { label: node.contributionId }
      cell.ports = [
        { id: 'in', side: 'left', direction: 'input', offset: 0.5 },
        { id: 'out', side: 'right', direction: 'output', offset: 0.5 },
      ]
      cells[cell.id] = cell
    }
    for (const edge of graph.edges) {
      const cell: EdgeCell = {
        id: definitionEdgeCellId(edge.key),
        kind: 'workflow-edge',
        cellType: 'edge',
        source: { cellId: definitionNodeCellId(edge.from), portId: 'out' },
        target: { cellId: definitionNodeCellId(edge.to), portId: 'in' },
        route: { mode: 'auto' },
        appearance: { strokeColor: 'var(--dsw-alias-canvas-edge)' },
      }
      cells[cell.id] = cell
    }
    root.children = [
      start.id,
      ...graph.nodes.map(node => definitionNodeCellId(node.key)),
      ...graph.edges.map(edge => definitionEdgeCellId(edge.key)),
    ]
    const store: CellStore = { rootId: root.id, cells }
    return { store }
  },
}

const accept = (graph: WorkflowDefinitionGraph): DefinitionCanvasResult => ({
  graph,
  result: { status: 'accepted' },
})
const reject = (
  graph: WorkflowDefinitionGraph,
  message: string,
): DefinitionCanvasResult => ({
  graph,
  result: { status: 'rejected', message },
})

function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      key =>
        Object.prototype.hasOwnProperty.call(b, key) && same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
    )
  )
}
function bindingReferencesNode(path: string, key: string) {
  return (
    path === key ||
    path.startsWith(`${key}.`) ||
    path === `nodes.${key}` ||
    path.startsWith(`nodes.${key}.`)
  )
}
function nodeMoveOnly(before: Cell, after: Cell): boolean {
  if (!isNodeCell(before) || !isNodeCell(after)) return false
  const { x: _x, y: _y, derived: _derived, ...fixedGeometry } = before.geometry
  const { x, y, derived, ...nextFixedGeometry } = after.geometry
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    (derived !== false && derived !== undefined) ||
    !same(fixedGeometry, nextFixedGeometry)
  )
    return false
  const { geometry: _g, data, ...fixed } = before
  const { geometry: _ng, data: nextData, ...nextFixed } = after
  if (!same(fixed, nextFixed)) return false
  if (before.id !== DEFINITION_START_ID) return same(data, nextData)
  const startData = data as WorkflowStartData
  // Auto layout leaves origin unchanged; the start move util updates it to the new position.
  return (
    same(nextData, startData) ||
    same(nextData, { ...startData, origin: [x, y] })
  )
}
function isGeneratedOrthogonalRoute(route: EdgeCell['route']): boolean {
  return (
    route.mode === 'orthogonal' &&
    route.origin === 'generated' &&
    Array.isArray(route.points) &&
    route.points.length >= 2 &&
    route.points.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
  )
}

function validEdgeTerminals(cell: EdgeCell, nodeKeys: Map<string, string>) {
  return (
    'cellId' in cell.source &&
    'cellId' in cell.target &&
    nodeKeys.has(cell.source.cellId) &&
    nodeKeys.has(cell.target.cellId) &&
    cell.target.cellId !== DEFINITION_START_ID &&
    cell.source.portId === 'out' &&
    cell.target.portId === 'in' &&
    same(cell.source, { cellId: cell.source.cellId, portId: 'out' }) &&
    same(cell.target, { cellId: cell.target.cellId, portId: 'in' })
  )
}

/**
 * Apply native movement, removal or connection gestures without changing business configuration.
 * @param graph - Current authored graph.
 * @param transaction - Native engine operations.
 * @param registry - Canvas registry with domain editing policies.
 * @returns a candidate graph; new and changed connections still require the native service check.
 */
export function applyDefinitionCanvasTransaction(
  graph: WorkflowDefinitionGraph,
  transaction: CellTransaction,
  registry: CellRegistry,
): DefinitionCanvasResult {
  if (!transaction.operations.length) return accept(graph)
  try {
    const store = definitionFrameAdapter.toFrameSnapshot(graph).store
    const nodeKeys = new Map([
      [DEFINITION_START_ID, 'start'],
      ...graph.nodes.map(
        node =>
          [definitionNodeCellId(node.key), node.key] as [string, string],
      ),
    ])
    const nodeKey = (id: string): string => {
      const key = nodeKeys.get(id)
      if (key === undefined) throw new Error('Unknown workflow node')
      return key
    }
    const edgeKeys = new Map(
      graph.edges.map(edge => [definitionEdgeCellId(edge.key), edge.key]),
    )
    const insertedIds = new Set<string>()
    const moved = new Set<string>()
    for (const operation of transaction.operations) {
      if (operation.type === 'remove_cell') {
        if (
          operation.cellId === DEFINITION_START_ID ||
          (!nodeKeys.has(operation.cellId) && !edgeKeys.has(operation.cellId))
        )
          throw new Error('Cannot delete this workflow cell')
      } else if (operation.type === 'insert_cell') {
        const cell = operation.cell
        if (!isEdgeCell(cell)) throw new Error('Unsupported workflow insertion')
        const { data, ...connection } = cell
        if (
          cell.kind !== 'workflow-edge' ||
          operation.parentId !== DEFINITION_FRAME_ID ||
          !uuidV4.test(cell.id) ||
          store.cells[cell.id] ||
          insertedIds.has(cell.id) ||
          edgeKeys.has(cell.id) ||
          !validEdgeTerminals(cell, nodeKeys) ||
          data !== undefined ||
          !same(connection, {
            id: cell.id,
            kind: 'workflow-edge',
            cellType: 'edge',
            source: cell.source,
            target: cell.target,
            route: { mode: 'auto' },
          })
        ) {
          throw new Error('Unsupported workflow insertion')
        }
        insertedIds.add(cell.id)
      } else if (operation.type === 'replace_cell') {
        const cell = operation.cell
        const previous = store.cells[cell.id]
        if (nodeKeys.has(cell.id) && previous && nodeMoveOnly(previous, cell)) {
          if (
            !same(previous, cell) ||
            !graph.layout?.positions?.[nodeKey(cell.id)]
          )
            moved.add(cell.id)
        } else if (
          previous &&
          isEdgeCell(previous) &&
          isEdgeCell(cell) &&
          validEdgeTerminals(cell, nodeKeys)
        ) {
          const {
            source: _source,
            target: _target,
            appearance: _appearance,
            route: previousRoute,
            ...fixed
          } = previous
          const {
            source: _nextSource,
            target: _nextTarget,
            appearance,
            route: nextRoute,
            ...nextFixed
          } = cell
          // A native edge may reconnect before the controlled projection adds its theme,
          // and native auto-layout may attach generated orthogonal waypoints.
          const allowedRoute = same(previousRoute, nextRoute) || isGeneratedOrthogonalRoute(nextRoute)
          if (
            !same(fixed, nextFixed) ||
            !allowedRoute ||
            (appearance !== undefined && !same(appearance, previous.appearance))
          )
            throw new Error('Unsupported workflow edge edit')
        } else throw new Error('Unsupported workflow cell edit')
      } else throw new Error('Unsupported workflow operation')
    }
    const nextStore = applyCellOperations(
      store,
      transaction.operations,
      registry,
    )
    const removed = graph.nodes
      .filter(node => !nextStore.cells[definitionNodeCellId(node.key)])
      .map(node => node.key)
    const removedKeys = new Set(removed)
    const positions = Object.fromEntries(Object.entries(graph.layout?.positions ?? {}).filter(([key]) => !removedKeys.has(key)))
    for (const id of moved) {
      const cell = nextStore.cells[id]
      if (isNodeCell(cell))
        positions[nodeKey(id)] = {
          x: cell.geometry.x,
          y: cell.geometry.y,
        }
    }
    const edges = graph.edges.flatMap((edge) => {
      const cell = nextStore.cells[definitionEdgeCellId(edge.key)]
      if (!cell || !isEdgeCell(cell)) return []
      if (!('cellId' in cell.source) || !('cellId' in cell.target)) throw new Error('Unsupported workflow terminals')
      return [
        {
          ...edge,
          from: nodeKey(cell.source.cellId),
          to: nodeKey(cell.target.cellId),
        },
      ]
    })
    for (const id of insertedIds) {
      const cell = nextStore.cells[id]
      if (cell && isEdgeCell(cell) && 'cellId' in cell.source && 'cellId' in cell.target)
        edges.push({
          key: id,
          from: nodeKey(cell.source.cellId),
          to: nodeKey(cell.target.cellId),
        })
    }
    const next: WorkflowDefinitionGraph = {
      ...graph,
      nodes: graph.nodes.filter(node => !removedKeys.has(node.key)),
      edges,
      bindings: removed.length
        ? graph.bindings.filter(
          binding =>
            !removed.some(
              key =>
                bindingReferencesNode(binding.from, key) ||
                  bindingReferencesNode(binding.to, key),
            ),
        )
        : graph.bindings,
      ...(moved.size || removed.length
        ? { layout: { ...graph.layout, positions } }
        : {}),
    }
    const blocking = inspectDefinitionCanvas(next).find(
      issue => issue.blocking,
    )
    if (blocking) return reject(graph, blocking.code)
    return accept(same(graph, next) ? graph : next)
  } catch (error) {
    return reject(
      graph,
      error instanceof Error ? error.message : String(error),
    )
  }
}
