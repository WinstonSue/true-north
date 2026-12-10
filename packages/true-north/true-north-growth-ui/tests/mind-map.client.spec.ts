// @vitest-environment jsdom
/** The original Frame/Cell projection retains identity, source order and folded descendants. */
import { expect, it } from 'vitest'
import { createCellRegistry, isFrameCell, validateCellStore } from '@sue/board-core'
import {
  createMindPlugin,
  layoutMindCells,
  mindChildIds,
  mindTreeNodeIds,
  type MindMetricsOptions,
} from '@sue/board-mind'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { GrowthGoal, GrowthId } from '@deepseek-ai/dsh-true-north-growth/types'
import {
  GOAL_FRAME_ID,
  goalMindCellId,
  goalMindEdgeId,
  projectGoalMind,
  resolveGoalMindTarget,
  retainGoalMindCollapsed,
} from '../src/client/mind-map.ts'

function goal(id: string, parent: string | null = null, name = id): GrowthGoal {
  return {
    id: brandString<GrowthId>(id),
    parentId: parent === null ? null : brandString<GrowthId>(parent),
    name,
    description: '',
    type: 'vision',
    status: 'todo',
    importance: 3,
    difficulty: 2,
    startAt: null,
    endAt: null,
    doneAt: null,
    abandonedAt: null,
    revision: 1,
    createdAt: '2026-11-14T00:00:00Z',
    updatedAt: '2026-11-14T00:00:00Z',
  }
}
function freeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
  return value
}
const metrics: MindMetricsOptions = {
  measureText: (_text, width, fontSize) => ({ width: Math.min(width, 210), height: fontSize * 3 }),
}
function validate(projection: ReturnType<typeof projectGoalMind>) {
  const registry = createCellRegistry({ plugins: [createMindPlugin()] })
  return validateCellStore(projection.snapshot.store, registry)
}

it('projects an empty frame and stable ordered forests with the original mind roots, branches and domain mappings', () => {
  const empty = projectGoalMind([])
  expect(empty.snapshot.store.rootId).toBe(GOAL_FRAME_ID)
  expect(Object.keys(empty.snapshot.store.cells)).toHaveLength(1)
  expect(validate(empty)).toEqual([])
  const goals = freeze([
      goal('north', null, '北极星'),
      goal('c1', 'north', '第一个子目标'),
      goal('deep', 'c1'),
      goal('c2', 'north'),
      goal('south'),
    ]),
    projection = projectGoalMind(goals),
    store = projection.snapshot.store
  expect(validate(projection)).toEqual([])
  expect(store.cells[goalMindCellId('north')]).toMatchObject({ kind: 'mind-root' })
  expect(store.cells[goalMindCellId('deep')]).toMatchObject({ kind: 'mind-child' })
  expect(store.cells[goalMindCellId('c1')]).toMatchObject({ content: { label: '第一个子目标' } })
  expect(mindChildIds(store, goalMindCellId('north'))).toEqual([goalMindCellId('c1'), goalMindCellId('c2')])
  expect(projection.expandableGoalIds).toEqual(new Set(['north', 'c1']))
  expect(projection.goalById.get('north')).toBe(goals[0])
  expect(projection.goalIdByCellId.get(goalMindCellId('deep'))).toBe('deep')
  expect(projection.cellIdByGoalId.get('south')).toBe(goalMindCellId('south'))
  expect(store.cells[goalMindEdgeId('deep')]).toMatchObject({
    cellType: 'edge',
    source: { cellId: goalMindCellId('c1') },
    target: { cellId: goalMindCellId('deep') },
  })
})

it('keeps synthetic frame, node and edge identities separate and encodes special characters injectively', () => {
  const ids = [GOAL_FRAME_ID, 'a/b', 'a%2Fb', 'growth:goal-edge:a/b', '百分比%:中文'],
    projection = projectGoalMind(ids.map(id => goal(id))),
    generated = [GOAL_FRAME_ID, ...ids.map(goalMindCellId), ...ids.map(goalMindEdgeId)]
  expect(new Set(generated).size).toBe(generated.length)
  for (const id of ids) {
    expect(projection.goalIdByCellId.get(goalMindCellId(id))).toBe(id)
    expect(projection.goalIdByCellId.has(goalMindEdgeId(id))).toBe(false)
  }
  expect(projection.goalIdByCellId.has(GOAL_FRAME_ID)).toBe(false)
})

it('stacks measured long-label multi-root trees by their actual engine geometry without overlap', () => {
  const goals = [
      goal('a', null, '很长的中文目标名称'.repeat(12)),
      goal('b', 'a'),
      goal('c', 'a', '子目标'.repeat(20)),
      goal('d', 'c'),
      goal('e', null, '另一个根目标'.repeat(10)),
      goal('f', 'e'),
      goal('g'),
    ],
    projection = projectGoalMind(goals, new Set(), metrics),
    store = projection.snapshot.store,
    geometry = layoutMindCells(store, GOAL_FRAME_ID, metrics)
  const bounds = ['a', 'e', 'g'].map((id) => {
    const boxes = mindTreeNodeIds(store, goalMindCellId(id)).flatMap((cellId) => {
      const box = geometry.get(cellId)
      return box ? [box] : []
    })
    return { top: Math.min(...boxes.map(box => box.y)), bottom: Math.max(...boxes.map(box => box.y + box.height)) }
  })
  expect(bounds.map(box => Number.isFinite(box.top) && Number.isFinite(box.bottom))).toEqual([true, true, true])
  expect(bounds[1]?.top).toBeGreaterThanOrEqual((bounds[0]?.bottom ?? 0) + 79)
  expect(bounds[2]?.top).toBeGreaterThanOrEqual((bounds[1]?.bottom ?? 0) + 79)
})

it('folds presentation while retaining every descendant cell and the frozen authoritative records', () => {
  const goals = freeze([goal('root'), goal('parent', 'root'), goal('leaf', 'parent')]),
    expanded = projectGoalMind(goals, new Set(), metrics),
    folded = projectGoalMind(goals, new Set(['root', 'parent']), metrics)
  expect(Object.keys(folded.snapshot.store.cells).sort()).toEqual(Object.keys(expanded.snapshot.store.cells).sort())
  for (const id of ['root', 'parent'])
    expect(folded.snapshot.store.cells[goalMindCellId(id)]).toMatchObject({ data: { collapsed: true } })
  const visible = layoutMindCells(folded.snapshot.store, GOAL_FRAME_ID, metrics)
  expect(visible.has(goalMindCellId('root'))).toBe(true)
  expect(visible.has(goalMindCellId('parent'))).toBe(false)
  expect(visible.has(goalMindCellId('leaf'))).toBe(false)
  expect(expanded.snapshot.store.cells[goalMindCellId('root')]).toMatchObject({ data: { collapsed: false } })
  expect(validate(folded)).toEqual([])
})

it('retains surviving branch folds and clears removed goals and newly leaf-only goals on refresh', () => {
  const collapsed = new Set(['a', 'b', 'deleted']),
    refreshed = projectGoalMind([goal('a', null, 'Renamed'), goal('b', 'a')], collapsed),
    next = retainGoalMindCollapsed(collapsed, refreshed.expandableGoalIds)
  expect(next).toEqual(new Set(['a']))
  expect(collapsed).toEqual(new Set(['a', 'b', 'deleted']))
  expect(retainGoalMindCollapsed(next, refreshed.expandableGoalIds)).toBe(next)
  expect(refreshed.snapshot.store.cells[goalMindCellId('b')]).toMatchObject({ data: { collapsed: false } })
})

function target(cellId?: string, control = false): Element {
  const node = document.createElementNS('http://www.w3.org/2000/svg', 'g'),
    label = document.createElementNS('http://www.w3.org/2000/svg', 'text')
  if (cellId) node.setAttribute('data-cell-id', cellId)
  if (control) label.setAttribute('data-mind-fold', 'true')
  node.append(label)
  return label
}
it('resolves actual nested node labels while refusing controls, edges, background and removed targets', () => {
  const projection = projectGoalMind([goal('a'), goal('b', 'a')])
  expect(resolveGoalMindTarget(target(goalMindCellId('a')), projection)).toBe('a')
  expect(resolveGoalMindTarget(target(goalMindCellId('b')), projection)).toBe('b')
  for (const element of [
    null,
    target(),
    target(GOAL_FRAME_ID),
    target(goalMindEdgeId('b')),
    target(goalMindCellId('missing')),
    target(goalMindCellId('a'), true),
  ])
    expect(resolveGoalMindTarget(element, projection)).toBeUndefined()
  expect(resolveGoalMindTarget(target(goalMindCellId('b')), projectGoalMind([goal('a')]))).toBeUndefined()
})

it('rejects duplicate identities instead of silently overwriting an engine cell', () => {
  expect(() => projectGoalMind([goal('a'), goal('a')])).toThrow('Duplicate goal')
})

it('assigns depth-based node outlines and enables grid backdrop without CSS-var boardBackground', () => {
  const projection = projectGoalMind([goal('root'), goal('branch', 'root'), goal('leaf', 'branch')])
  const store = projection.snapshot.store
  const frame = store.cells[GOAL_FRAME_ID]
  expect(isFrameCell(frame) ? frame.view?.theme?.gridEnabled : false).toBe(true)
  expect(isFrameCell(frame) ? frame.view?.theme?.boardBackground : undefined).toBeUndefined()
  expect(store.cells[goalMindCellId('root')]).toMatchObject({
    geometry: { outline: 'roundRectangle' },
    appearance: { fill: 'var(--dsw-alias-canvas-kind-command-bg)', strokeColor: 'var(--dsw-alias-canvas-selection)' },
  })
  expect(store.cells[goalMindCellId('branch')]).toMatchObject({
    geometry: { outline: 'roundRectangle' },
    appearance: { fill: 'var(--dsw-alias-canvas-node-fill)' },
  })
  expect(store.cells[goalMindCellId('leaf')]).toMatchObject({
    geometry: { outline: 'underline' },
    appearance: { fill: 'transparent' },
  })
})
