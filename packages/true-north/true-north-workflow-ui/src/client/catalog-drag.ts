/** Catalog drag data selects current registered metadata and changes only the authored graph. */
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { addStep, layout, replaceStart, selectableCommand } from './editor-model.ts'

/** The workflow palette's private drag format; files and plain text do not insert steps. */
export const CATALOG_NODE_MIME = 'application/x-true-north-workflow-node'
/** Current catalog primitive selected by a palette gesture. */
export interface CatalogNodeInput {
  kind: 'event' | 'workspace' | 'command' | 'external'
  contributionId: W.WorkflowContributionId
}
const inputSchema = z
  .object({ kind: z.enum(['event', 'workspace', 'command', 'external']), contributionId: z.string().min(1) })
  .strict()

/**
 * Decode a drag payload against the current available catalog.
 * @param value - Untrusted data supplied by the native drag event.
 * @param catalog - Current registered capabilities, including inverse declarations.
 * @returns the available primitive, or null for unsupported, malformed or stale drag data.
 */
export function readCatalogDrag(value: string, catalog: W.WorkflowCatalogSnapshot): CatalogNodeInput | null {
  let json: unknown
  try {
    json = JSON.parse(value)
  } catch (_error) {
    return null
  }
  const parsed = inputSchema.safeParse(json)
  if (!parsed.success) return null
  const { kind, contributionId } = parsed.data
  const pairedCommand = catalog.workspaces[contributionId]?.producesCommand
  const available =
    kind === 'event'
      ? Object.hasOwn(catalog.events, contributionId)
      : kind === 'external'
        ? Object.hasOwn(catalog.externals ?? {}, contributionId)
        : kind === 'command'
          ? selectableCommand(contributionId, catalog)
          : Object.hasOwn(catalog.workspaces, contributionId) &&
          pairedCommand !== undefined && selectableCommand(pairedCommand, catalog)
  return available ? { kind, contributionId: brandString<W.WorkflowContributionId>(contributionId) } : null
}

/**
 * Place a catalog primitive without moving existing authored positions.
 * @param graph - Current definition draft.
 * @param input - Available catalog primitive.
 * @param catalog - Current capability declarations.
 * @param position - World position from the native canvas, absent for click-to-add.
 * @returns the edited graph; paired commands keep their confirmation dependency and input binding.
 */
export function addCatalogNode(
  graph: W.WorkflowDefinitionGraph,
  input: CatalogNodeInput,
  catalog: W.WorkflowCatalogSnapshot,
  position?: { x: number; y: number },
): W.WorkflowDefinitionGraph {
  const next =
    input.kind === 'event'
      ? replaceStart(graph, input.contributionId)
      : addStep(graph, input.contributionId, input.kind, catalog)
  if (!position) return next
  const positions = { ...layout(graph).layout?.positions, ...graph.layout?.positions }
  if (input.kind === 'event') positions.start = position
  else
    for (const [index, node] of next.nodes.slice(graph.nodes.length).entries()) {
      positions[node.key] = { x: position.x + index * 280, y: position.y }
    }
  return { ...next, layout: { ...next.layout, positions } }
}
