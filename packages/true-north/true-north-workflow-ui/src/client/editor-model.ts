/** Pure authoring operations; publication and execution are validated by the owning service. */
import { isNodeCell } from '@sue/board-core'
import {
  arrangeWorkflowPositions,
  DEFINITION_NODE_HEIGHT,
  DEFINITION_NODE_WIDTH,
  DEFINITION_START_WIDTH,
  definitionFrameAdapter,
  definitionNodeCellId,
  inspectDefinitionCanvas,
} from './canvas-adapter.ts'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'

/**
 * Start an editable, unconfigured workflow.
 * @returns a structurally valid empty draft.
 */
export function emptyGraph(): W.WorkflowDefinitionGraph {
  return {
    schemaVersion: 1,
    start: { eventContributionId: '' as W.WorkflowContributionId },
    nodes: [],
    edges: [],
    bindings: [],
    rollbackPolicy: 'confirmThenCompensate',
  }
}
function key(prefix: string, existing: readonly string[]): string {
  let index = 1
  while (existing.includes(`${prefix}${index}`)) index++
  return `${prefix}${index}`
}

/**
 * Inspect whether a command can be selected for a published action.
 * @param id - Candidate command identity.
 * @param catalog - Current registered metadata.
 * @returns whether it is read-only or has a distinct registered inverse.
 */
export function selectableCommand(id: string, catalog: W.WorkflowCatalogSnapshot): boolean {
  const command = catalog.commands[id]
  return Boolean(
    command &&
      (command.readOnly || (command.compensate && command.compensate !== id && catalog.commands[command.compensate])),
  )
}

/**
 * Find the confirmation that supplies a command's complete reviewed input.
 * @param graph - Current authored graph.
 * @param commandKey - Candidate action key.
 * @param catalog - Current confirmation-to-command declarations.
 * @returns the matching confirmation only for an exclusive, declared pair.
 */
export function confirmationFor(
  graph: W.WorkflowDefinitionGraph,
  commandKey: string,
  catalog: W.WorkflowCatalogSnapshot,
): W.WorkflowDefinitionNode | undefined {
  const incoming = graph.edges.filter(edge => edge.to === commandKey)
  const workspace = graph.nodes.find(node => node.key === incoming[0]?.from && node.kind === 'workspace')
  const command = graph.nodes.find(node => node.key === commandKey && node.kind === 'command')
  return incoming.length === 1 &&
    workspace &&
    command &&
    graph.edges.filter(edge => edge.from === workspace.key).length === 1 &&
    catalog.workspaces[workspace.contributionId]?.producesCommand === command.contributionId
    ? workspace
    : undefined
}

/**
 * Replace an independent action and discard values tied to its former capability.
 * @param graph - Current authored graph.
 * @param nodeKey - Independent step to replace.
 * @param id - Registered selectable action.
 * @param catalog - Current declarations; confirmation pairs cannot be retargeted here.
 * @returns the edited graph with related input/output bindings removed, preserving other steps and connections.
 */
export function replaceCommand(
  graph: W.WorkflowDefinitionGraph,
  nodeKey: string,
  id: W.WorkflowContributionId,
  catalog: W.WorkflowCatalogSnapshot,
): W.WorkflowDefinitionGraph {
  const node = graph.nodes.find(value => value.key === nodeKey)
  if (
    !node ||
    node.kind === 'workspace' ||
    confirmationFor(graph, nodeKey, catalog) ||
    !selectableCommand(id, catalog) ||
    (node.kind === 'command' && node.contributionId === id)
  )
    return graph
  return {
    ...graph,
    nodes: graph.nodes.map(value =>
      value.key === nodeKey ? { key: value.key, kind: 'command', contributionId: id, config: {} } : value,
    ),
    bindings: graph.bindings.filter(
      value => !value.from.startsWith(`nodes.${nodeKey}.`) && !value.to.startsWith(`nodes.${nodeKey}.`),
    ),
  }
}

/**
 * Replace the triggering event without retaining values from its former payload.
 * @param graph - Current authored graph.
 * @param id - Newly selected event identity.
 * @returns a graph without the former start filter and event-source bindings; an unchanged selection retains its draft.
 */
export function replaceStart(
  graph: W.WorkflowDefinitionGraph,
  id: W.WorkflowContributionId,
): W.WorkflowDefinitionGraph {
  return graph.start.eventContributionId === id
    ? graph
    : {
      ...graph,
      start: { eventContributionId: id },
      bindings: graph.bindings.filter(value => !value.from.startsWith('event.')),
    }
}

/**
 * Restore the complete confirmation output as its declared command's sole input.
 * @param graph - Current authored graph.
 * @param nodeKey - Paired command key.
 * @param catalog - Current pair declarations.
 * @returns a graph with the paired command's fixed input and overlapping assignments replaced.
 */
export function restoreConfirmationInput(
  graph: W.WorkflowDefinitionGraph,
  nodeKey: string,
  catalog: W.WorkflowCatalogSnapshot,
): W.WorkflowDefinitionGraph {
  const workspace = confirmationFor(graph, nodeKey, catalog)
  if (!workspace) return graph
  const target = `nodes.${nodeKey}.input`
  return {
    ...graph,
    nodes: graph.nodes.map(node => (node.key === nodeKey ? { ...node, config: {} } : node)),
    bindings: [
      ...graph.bindings.filter(value => value.to !== target && !value.to.startsWith(`${target}.`)),
      { from: `nodes.${workspace.key}.output`, to: target },
    ],
  }
}

/**
 * Remove one authored assignment, including duplicate copies of that assignment.
 * @param graph - Current draft.
 * @param binding - Exact source and destination selected by the user.
 * @returns a graph retaining every different assignment.
 */
export function removeBinding(graph: W.WorkflowDefinitionGraph, binding: W.WorkflowBinding): W.WorkflowDefinitionGraph {
  return {
    ...graph,
    bindings: graph.bindings.filter(value => value.from !== binding.from || value.to !== binding.to),
  }
}

/**
 * Remove unsupported edge conditions while retaining the authored dependencies.
 * @param graph - Current draft.
 * @returns the same connections and keys without conditions.
 */
export function removeConditions(graph: W.WorkflowDefinitionGraph): W.WorkflowDefinitionGraph {
  return { ...graph, edges: graph.edges.map(({ condition: _condition, ...edge }) => edge) }
}

/**
 * Add a catalog step and its paired command when it requires confirmation.
 * @param graph - Current authored draft.
 * @param id - Registered command or confirmation identity.
 * @param kind - Authored step kind.
 * @param catalog - Current capability metadata.
 * @returns a detached graph; an unavailable paired command leaves the draft unchanged.
 */
export function addStep(
  graph: W.WorkflowDefinitionGraph,
  id: W.WorkflowContributionId,
  kind: 'command' | 'workspace' | 'external',
  catalog: W.WorkflowCatalogSnapshot,
): W.WorkflowDefinitionGraph {
  const first = key(
    'step',
    graph.nodes.map(node => node.key),
  )
  const nodes: W.WorkflowDefinitionNode[] = [...graph.nodes, { key: first, kind, contributionId: id, config: {} }]
  const edges = [...graph.edges],
    bindings = [...graph.bindings]
  if (!graph.nodes.length)
    edges.push({
      key: key(
        'edge',
        edges.map(edge => edge.key),
      ),
      from: 'start',
      to: first,
    })
  if (kind === 'workspace') {
    const commandId = catalog.workspaces[id]?.producesCommand
    if (!commandId || !catalog.commands[commandId]) return graph
    const second = key(
      'step',
      nodes.map(node => node.key),
    )
    nodes.push({ key: second, kind: 'command', contributionId: commandId })
    edges.push({
      key: key(
        'edge',
        edges.map(edge => edge.key),
      ),
      from: first,
      to: second,
    })
    bindings.push({ from: `nodes.${first}.output`, to: `nodes.${second}.input` })
  }
  return { ...graph, nodes, edges, bindings }
}

/**
 * Remove a step together with its confirmation pair and dependent authoring references.
 * @param graph - Current draft.
 * @param selected - Selected authored node key.
 * @returns a graph retaining unrelated nodes, edges, bindings and positions.
 */
export function removeStep(graph: W.WorkflowDefinitionGraph, selected: string): W.WorkflowDefinitionGraph {
  const removed = new Set([selected])
  for (const node of graph.nodes.filter(value => value.kind === 'workspace')) {
    const outgoing = graph.edges.filter(edge => edge.from === node.key)
    const paired = outgoing.length === 1 ? outgoing[0]?.to : undefined
    if (
      paired &&
      graph.nodes.some(value => value.key === paired && value.kind === 'command') &&
      graph.edges.filter(edge => edge.to === paired).length === 1 &&
      (node.key === selected || paired === selected)
    ) {
      removed.add(node.key)
      removed.add(paired)
    }
  }
  return {
    ...graph,
    nodes: graph.nodes.filter(node => !removed.has(node.key)),
    edges: graph.edges.filter(edge => !removed.has(edge.from) && !removed.has(edge.to)),
    bindings: graph.bindings.filter(
      binding =>
        ![...removed].some(
          node => binding.from.startsWith(`nodes.${node}.`) || binding.to.startsWith(`nodes.${node}.`),
        ),
    ),
    ...(graph.layout
      ? {
        layout: {
          ...graph.layout,
          positions: Object.fromEntries(
            Object.entries(graph.layout.positions ?? {}).filter(([node]) => !removed.has(node)),
          ),
        },
      }
      : {}),
  }
}

/**
 * Read an own property path without traversing prototype-related segments.
 * @param fields - User-authored input.
 * @param path - Dotted field path.
 * @returns the stored JSON value, or undefined for an absent or unsafe path.
 */
export function readField(fields: W.WorkflowFields, path: string): JsonValue | undefined {
  let value: JsonValue = fields
  for (const part of path.split('.')) {
    if (
      !part ||
      ['__proto__', 'prototype', 'constructor'].includes(part) ||
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      !Object.hasOwn(value, part)
    )
      return undefined
    value = value[part] ?? null
  }
  return value
}

/**
 * Stage a safe nested input edit.
 * @param fields - Existing authored fields.
 * @param path - Dotted field path.
 * @param value - Replacement JSON value; undefined removes the property.
 * @returns a detached edited object; unsafe paths leave the original unchanged.
 */
export function writeField(fields: W.WorkflowFields, path: string, value: JsonValue | undefined): W.WorkflowFields {
  const parts = path.split('.')
  if (parts.some(part => !part || ['__proto__', 'prototype', 'constructor'].includes(part))) return fields
  const copy = structuredClone(fields),
    last = parts.pop()
  if (last === undefined) return fields
  let current = copy
  for (const part of parts) {
    const existing = Object.hasOwn(current, part) ? current[part] : undefined
    const next = existing && typeof existing === 'object' && !Array.isArray(existing) ? existing : {}
    current[part] = next
    current = next
  }
  if (value === undefined) Reflect.deleteProperty(current, last)
  else current[last] = value
  return copy
}

/**
 * Stage either a fixed value or a canonical predecessor binding.
 * @param graph - Current draft.
 * @param nodeKey - Target authored node.
 * @param path - Target input property.
 * @param mode - Fixed, source or unset field mode.
 * @param value - Fixed JSON value or source path; omission clears the mode's value.
 * @returns an edited graph with overlapping assignments removed.
 */
export function setInput(
  graph: W.WorkflowDefinitionGraph,
  nodeKey: string,
  path: string,
  mode: 'fixed' | 'source' | 'unset',
  value?: JsonValue,
): W.WorkflowDefinitionGraph {
  const target = `nodes.${nodeKey}.input.${path}`
  return {
    ...graph,
    nodes: graph.nodes.map(node =>
      node.key === nodeKey
        ? { ...node, config: writeField(node.config ?? {}, path, mode === 'fixed' ? value : undefined) }
        : node,
    ),
    bindings: [
      ...graph.bindings.filter(
        binding =>
          binding.to !== target && !binding.to.startsWith(`${target}.`) && !target.startsWith(`${binding.to}.`),
      ),
      ...(mode === 'source' && typeof value === 'string' ? [{ from: value, to: target }] : []),
    ],
  }
}

/**
 * Connect a pair after the service has accepted the proposed dependency.
 * @param graph - Current draft.
 * @param from - Source key or start.
 * @param to - Destination key.
 * @returns the graph with one new uniquely identified connection.
 */
export function connect(graph: W.WorkflowDefinitionGraph, from: string, to: string): W.WorkflowDefinitionGraph {
  return {
    ...graph,
    edges: [
      ...graph.edges,
      {
        key: key(
          'edge',
          graph.edges.map(edge => edge.key),
        ),
        from,
        to,
      },
    ],
  }
}

/**
 * List editable destinations after start or an action.
 * @param graph - Authored workflow.
 * @param from - Selected source.
 * @param catalog - Current confirmation declarations.
 * @returns eligible edge keys, or an empty key for a source with no outgoing links.
 */
export function insertionTargets(
  graph: W.WorkflowDefinitionGraph,
  from: string,
  catalog: W.WorkflowCatalogSnapshot,
): string[] {
  if (from !== 'start' && !['command', 'external'].includes(graph.nodes.find(node => node.key === from)?.kind ?? '')) return []
  const outgoing = graph.edges.filter(edge => edge.from === from)
  if (!outgoing.length) return ['']
  return outgoing.filter(edge =>
    edge.condition === undefined && !confirmationFor(graph, edge.to, catalog) &&
    graph.nodes.some(node => node.key === edge.to && ['command', 'workspace', 'external'].includes(node.kind)),
  ).map(edge => edge.key)
}

function reachableFrom(graph: W.WorkflowDefinitionGraph, startKey: string): Set<string> {
  const visited = new Set<string>()
  const queue = [startKey]
  while (queue.length) {
    const current = queue.pop()
    if (!current) continue
    for (const edge of graph.edges) {
      if (edge.from !== current || visited.has(edge.to)) continue
      visited.add(edge.to)
      queue.push(edge.to)
    }
  }
  return visited
}

function placeInsertedSteps(
  graph: W.WorkflowDefinitionGraph,
  from: string,
  inserted: readonly W.WorkflowDefinitionNode[],
): W.WorkflowDefinitionGraph {
  if (!graph.layout?.positions || !inserted.length || inspectDefinitionCanvas(graph).some(issue => issue.blocking))
    return graph
  const { cells } = definitionFrameAdapter.toFrameSnapshot(graph).store
  const addedKeys = new Set(inserted.map(node => node.key))
  const fromCell = cells[definitionNodeCellId(from)]
  const positions = { ...graph.layout.positions }
  const horizontalGap = 80
  const pairedGap = 60
  const verticalGap = 40
  const tailKey = inserted.at(-1)?.key
  const downstream = tailKey ? reachableFrom(graph, tailKey) : new Set<string>()

  if (isNodeCell(fromCell)) {
    const baseY = fromCell.geometry.y
    let cursorX = fromCell.geometry.x + (from === 'start' ? DEFINITION_START_WIDTH : DEFINITION_NODE_WIDTH) + horizontalGap
    const placed: { key: string; x: number; y: number; width: number; height: number }[] = []
    inserted.forEach((node, index) => {
      const width = DEFINITION_NODE_WIDTH
      placed.push({ key: node.key, x: cursorX, y: baseY, width, height: DEFINITION_NODE_HEIGHT })
      cursorX += width + (index === 0 && inserted.length === 2 ? pairedGap : horizontalGap)
    })
    const requiredRight = (placed.at(-1)?.x ?? 0) + DEFINITION_NODE_WIDTH + horizontalGap
    let shiftX = 0
    for (const key of downstream) {
      const box = positions[key]
      if (!box) continue
      const overlapsBand = Math.abs(box.y - baseY) < DEFINITION_NODE_HEIGHT + verticalGap
      if (overlapsBand && box.x < requiredRight)
        shiftX = Math.max(shiftX, requiredRight - box.x)
    }
    if (shiftX > 0) {
      for (const key of downstream) {
        const box = positions[key]
        if (box) positions[key] = { x: box.x + shiftX, y: box.y }
      }
    }
    const occupied = ['start', ...graph.nodes.map(node => node.key)]
      .filter(key => !addedKeys.has(key))
      .flatMap((key) => {
        const pos = positions[key]
        const cell = cells[definitionNodeCellId(key)]
        if (pos) {
          return [{
            x: pos.x,
            y: pos.y,
            width: key === 'start' ? DEFINITION_START_WIDTH : DEFINITION_NODE_WIDTH,
            height: DEFINITION_NODE_HEIGHT,
          }]
        }
        return isNodeCell(cell) ? [cell.geometry] : []
      })
    for (const item of placed) {
      let y = item.y
      const column = occupied
        .filter(box => item.x < box.x + box.width + verticalGap && item.x + item.width + verticalGap > box.x)
        .sort((a, b) => a.y - b.y)
      for (const box of column) {
        if (y + item.height + verticalGap <= box.y) break
        if (y < box.y + box.height + verticalGap)
          y = Math.max(y, box.y + box.height + verticalGap)
      }
      positions[item.key] = { x: item.x, y }
      occupied.push({ ...item, y })
    }
    return { ...graph, layout: { ...graph.layout, positions } }
  }
  return graph
}

/**
 * Build a candidate insertion while retaining authored nodes, bindings and canvas positions.
 * @param graph - Current workflow.
 * @param from - Start or an action.
 * @param edgeKey - Selected outgoing link, or an empty key to append.
 * @param input - Action or review selected from the catalog.
 * @param catalog - Current registered capabilities.
 * @returns a complete candidate and its selected node, or null for an unavailable insertion.
 */
export function insertStep(
  graph: W.WorkflowDefinitionGraph,
  from: string,
  edgeKey: string,
  input: { kind: 'command' | 'workspace' | 'external'; contributionId: W.WorkflowContributionId },
  catalog: W.WorkflowCatalogSnapshot,
): { graph: W.WorkflowDefinitionGraph; selected: string } | null {
  const command = input.kind === 'command' ? input.contributionId : catalog.workspaces[input.contributionId]?.producesCommand
  const available = input.kind === 'external'
    ? Object.hasOwn(catalog.externals ?? {}, input.contributionId)
    : command !== undefined && selectableCommand(command, catalog)
  if (!available || !insertionTargets(graph, from, catalog).includes(edgeKey))
    return null

  const next = addStep(graph, input.contributionId, input.kind, catalog)
  const first = next.nodes[graph.nodes.length]
  const last = next.nodes.at(-1)
  if (!first || !last) return null
  const edge = edgeKey ? graph.edges.find(value => value.key === edgeKey && value.from === from) : undefined
  let edited = next
  if (edge) {
    const edges = next.edges.map(value => value === edge ? { ...value, to: first.key } : value)
    edited = connect({ ...next, edges }, last.key, edge.to)
  } else if (graph.nodes.length) edited = connect(next, from, first.key)
  return { graph: placeInsertedSteps(edited, from, next.nodes.slice(graph.nodes.length)), selected: first.key }
}

/**
 * Display predecessors before their consumers while keeping invalid drafts editable.
 * @param graph - Authored draft, including legacy connections.
 * @returns each authored node with source order as the tie-breaker.
 */
export function orderedSteps(graph: W.WorkflowDefinitionGraph): W.WorkflowDefinitionNode[] {
  const keys = new Set(graph.nodes.map(node => node.key))
  const parents = new Map(graph.nodes.map(node => [node.key, new Set<string>()]))
  for (const edge of graph.edges) {
    if (keys.has(edge.from)) parents.get(edge.to)?.add(edge.from)
  }
  const ready = new Set<string>()
  const remaining = [...graph.nodes]
  const ordered: W.WorkflowDefinitionNode[] = []
  while (remaining.length) {
    const index = remaining.findIndex(node => [...(parents.get(node.key) ?? [])].every(key => ready.has(key)))
    if (index < 0) return [...ordered, ...remaining]
    const [next] = remaining.splice(index, 1)
    if (next) {
      ready.add(next.key)
      ordered.push(next)
    }
  }
  return ordered
}

/**
 * Arrange a draft in centered, crossing-minimized dependency layers without changing execution order.
 * @param graph - Current draft, including incomplete or cyclic drafts.
 * @returns detached positions for start and every authored node.
 */
export function layout(graph: W.WorkflowDefinitionGraph): W.WorkflowDefinitionGraph {
  const arranged = arrangeWorkflowPositions(graph)
  const positions: Record<string, { x: number; y: number }> = {}
  for (const key of ['start', ...graph.nodes.map(node => node.key)]) {
    const point = arranged[key]
    if (point) positions[key] = point
  }
  return { ...graph, layout: { ...graph.layout, positions } }
}
