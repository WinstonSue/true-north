/** Goal records project to the original Frame/Cell mind graph without a second persistence model. */
import {
  applyCellOperations,
  createCellRegistry,
  createFrameCell,
  isNodeCell,
  ThemeColorMode,
  type CellStore,
  type FrameSnapshot,
} from '@sue/board-core'
import {
  addMindChild,
  createMindChildCell,
  createMindPlugin,
  createMindRootCell,
  stackMindTreeRoots,
  type MindMetricsOptions,
  type MindRootData,
} from '@sue/board-mind'
import type { GrowthGoal, GrowthId } from '@deepseek-ai/dsh-true-north-growth/types'

/** Synthetic frame identity is separate from every domain node and edge identity. */
export const GOAL_FRAME_ID = 'growth:goal-frame'

/**
 * Encode a domain identity in the original stable node namespace.
 * @param id - Current goal identity.
 * @returns its frame-local node identity.
 */
export function goalMindCellId(id: string): string {
  return `growth:goal:${encodeURIComponent(id)}`
}

/**
 * Encode a child identity in the original stable branch namespace.
 * @param id - Child goal identity.
 * @returns its incoming mind-branch identity.
 */
export function goalMindEdgeId(id: string): string {
  return `growth:goal-edge:${encodeURIComponent(id)}`
}

/** Original frame projection and stable bidirectional links to authoritative goals. */
export interface GoalMindProjection {
  snapshot: FrameSnapshot
  goalById: ReadonlyMap<string, GrowthGoal>
  goalIdByCellId: ReadonlyMap<string, GrowthId>
  cellIdByGoalId: ReadonlyMap<string, string>
  expandableGoalIds: ReadonlySet<string>
}

/**
 * Project the committed goal forest through the product's original mind-cell constructors and measured layout.
 * @param goals - Current records in stable snapshot order; parent links define the original forest.
 * @param collapsedGoalIds - View-only folded branch identities.
 * @param metrics - Text measurement shared with the mounted mind extensions.
 * @returns the complete FrameSnapshot and domain indexes, retaining hidden descendants as cells.
 * @throws Error when duplicate goal identities would overwrite a graph cell.
 */
export function projectGoalMind(
  goals: readonly GrowthGoal[],
  collapsedGoalIds: ReadonlySet<string> = new Set(),
  metrics?: MindMetricsOptions,
): GoalMindProjection {
  const frame = createFrameCell(GOAL_FRAME_ID),
    registry = createCellRegistry({ plugins: [createMindPlugin()] })
  frame.view = {
    ...frame.view,
    theme: {
      themeColorMode: ThemeColorMode.soft,
      ...frame.view?.theme,
      gridEnabled: true,
      gridSize: 24,
    },
  }
  let store: CellStore = { rootId: frame.id, cells: { [frame.id]: frame } }
  const goalById = new Map<string, GrowthGoal>(),
    goalIdByCellId = new Map<string, GrowthId>(),
    cellIdByGoalId = new Map<string, string>(),
    expandableGoalIds = new Set<string>(),
    children = new Map<string | null, GrowthGoal[]>()
  for (const goal of goals) {
    if (goalById.has(goal.id)) throw new Error('Duplicate goal in mind map')
    goalById.set(goal.id, goal)
  }
  for (const goal of goals) {
    const parent = goal.parentId && goalById.has(goal.parentId) ? goal.parentId : null
    const siblings = children.get(parent) ?? []
    siblings.push(goal)
    children.set(parent, siblings)
  }
  const walk = (goal: GrowthGoal, parentId?: string, depth = 0) => {
    const id = goalMindCellId(goal.id)
    goalIdByCellId.set(id, goal.id)
    cellIdByGoalId.set(goal.id, id)
    const cell = parentId ? createMindChildCell(id) : createMindRootCell(id)
    cell.content = { label: goal.name }
    if (depth === 0) {
      cell.geometry = { ...cell.geometry, outline: 'roundRectangle' }
      const done = goal.status === 'done'
      const abandoned = goal.status === 'abandoned'
      cell.appearance = {
        fill: done
          ? 'var(--dsw-alias-canvas-kind-start-bg)'
          : abandoned
            ? 'var(--dsw-alias-canvas-node-fill-subtle)'
            : 'var(--dsw-alias-canvas-kind-command-bg)',
        strokeColor: done
          ? 'var(--dsw-alias-canvas-kind-start)'
          : abandoned
            ? 'var(--dsw-alias-canvas-node-border)'
            : 'var(--dsw-alias-canvas-selection)',
        colorSources: { fill: 'custom', strokeColor: 'custom' },
      }
    } else if (depth === 1) {
      cell.geometry = { ...cell.geometry, outline: 'roundRectangle' }
      cell.appearance = {
        fill: 'var(--dsw-alias-canvas-node-fill)',
        colorSources: { fill: 'custom' },
      }
    } else {
      cell.geometry = { ...cell.geometry, outline: 'underline' }
      cell.appearance = {
        fill: 'transparent',
        colorSources: { fill: 'custom' },
      }
    }
    store = applyCellOperations(
      store,
      parentId
        ? addMindChild(store, parentId, cell, goalMindEdgeId(goal.id))
        : [{ type: 'insert_cell', parentId: frame.id, cell }],
      registry,
    )
    const descendants = children.get(goal.id) ?? []
    if (descendants.length) expandableGoalIds.add(goal.id)
    for (const child of descendants) walk(child, id, depth + 1)
  }
  for (const root of children.get(null) ?? []) walk(root)
  const cells = { ...store.cells }
  for (const [goalId, cellId] of cellIdByGoalId) {
    const cell = cells[cellId]
    if (isNodeCell(cell))
      cells[cellId] = {
        ...cell,
        data: {
          ...(cell.data as MindRootData | undefined),
          collapsed: expandableGoalIds.has(goalId) && collapsedGoalIds.has(goalId),
        },
      }
  }
  store = stackMindTreeRoots({ ...store, cells }, frame.id, 80, metrics)
  return { snapshot: { store }, goalById, goalIdByCellId, cellIdByGoalId, expandableGoalIds }
}

/**
 * Keep only folds belonging to surviving expandable goals, preserving the reference when unchanged.
 * @param collapsed - Current view-only folded identities.
 * @param expandable - Branches in the latest projection.
 * @returns retained folds without modifying either input.
 */
export function retainGoalMindCollapsed(
  collapsed: ReadonlySet<string>,
  expandable: ReadonlySet<string>,
): ReadonlySet<string> {
  const next = new Set([...collapsed].filter(id => expandable.has(id)))
  return next.size === collapsed.size ? collapsed : next
}

/**
 * Resolve actual node or label hits while excluding fold controls, edges and background.
 * @param target - Native event target inside the mounted canvas.
 * @param projection - Latest graph-to-domain mapping.
 * @returns the current goal identity, or undefined for non-goal and removed targets.
 */
export function resolveGoalMindTarget(
  target: EventTarget | null,
  projection: GoalMindProjection,
): GrowthId | undefined {
  if (!(target instanceof Element) || target.closest('[data-mind-controls], [data-mind-fold]')) return undefined
  const cellId = target.closest('[data-cell-id]')?.getAttribute('data-cell-id'),
    goalId = cellId ? projection.goalIdByCellId.get(cellId) : undefined
  return goalId && projection.goalById.has(goalId) ? goalId : undefined
}
