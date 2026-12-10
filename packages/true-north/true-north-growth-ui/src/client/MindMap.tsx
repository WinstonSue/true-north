/** Original readonly FrameCanvas projects authoritative goals and delegates every write to reviewed domain forms. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createCellRegistry } from '@sue/board-core'
import { createMindPlugin, mindGrowthSide } from '@sue/board-mind'
import { FrameCanvas, measureBoardText, type FrameCanvasController, type FrameRenderContext } from '@sue/board-react'
import { createMindFrameExtensions } from '@sue/board-react-mind'
import '@sue/board-react-text/style.css'
import {
  Button,
  IconFullscreenOutlineRegular,
  IconPlusOutlineRegular,
  Menu,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { GrowthGoal } from '@deepseek-ai/dsh-true-north-growth/types'
import { GOAL_FRAME_ID, projectGoalMind, resolveGoalMindTarget, retainGoalMindCollapsed } from './mind-map.ts'
import css from './Growth.module.css'

type Props = PropsLocale<'trueNorthGrowth'> & {
  goals: GrowthGoal[]
  selectedId: string | null
  onSelect: (id: string) => void
  onEdit: (goal: GrowthGoal) => void
  onAdd: (parent: GrowthGoal) => void
  onAddSibling: (goal: GrowthGoal) => void
  onCopy: (goal: GrowthGoal) => void
  onDelete: (goal: GrowthGoal) => void
}

// Screen-sized fold controls stay in the engine's coordinate system and change only local view state.
function GoalFoldControl({
  context,
  collapsed,
  expandable,
  toggle,
  t,
}: PropsLocale<'trueNorthGrowth'> & {
  context: FrameRenderContext
  collapsed: boolean
  expandable: boolean
  toggle: (id: string) => void
}) {
  const { cell, geometry, scale, store } = context
  const [overControl, setOverControl] = useState(false)
  if (!geometry || !expandable || (!collapsed && !context.hovered && !context.selected && !overControl)) return null
  const side = mindGrowthSide(store, cell.id),
    unit = 1 / Math.max(0.02, scale),
    pad = 22 * unit,
    radius = 11 * unit,
    x =
      side === 'left'
        ? geometry.x - pad
        : side === 'right'
          ? geometry.x + geometry.width + pad
          : geometry.x + geometry.width / 2,
    y =
      side === 'top'
        ? geometry.y - pad
        : side === 'bottom'
          ? geometry.y + geometry.height + pad
          : geometry.y + geometry.height / 2,
    label = t(collapsed ? 'expand' : 'collapse'),
    horizontal = side === 'left' || side === 'right',
    bridge = {
      x: horizontal ? (side === 'left' ? x - radius : x - pad) : x - radius,
      y: horizontal ? y - radius : side === 'top' ? y - radius : y - pad,
      width: horizontal ? pad + radius : radius * 2,
      height: horizontal ? radius * 2 : pad + radius,
    }
  const activate = () => {
    context.select()
    toggle(cell.id)
  }
  return (
    <g
      data-mind-controls={cell.id}
      onPointerEnter={() =>{  setOverControl(true) }}
      onPointerLeave={() =>{  setOverControl(false) }}
    >
      {/* The hit region joins the node edge to its screen-sized fold button. */}
      <rect {...bridge} fill="transparent" />
      <g
        data-mind-fold={cell.id}
        role="button"
        tabIndex={0}
        aria-label={label}
        aria-expanded={!collapsed}
        className={css.foldControl}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          event.preventDefault()
          event.stopPropagation()
          event.currentTarget.ownerSVGElement?.focus()
          activate()
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          event.stopPropagation()
          activate()
        }}
      >
        <title>{label}</title>
        <circle cx={x} cy={y} r={radius} />
        <path
          d={`M ${x - radius / 2} ${y} H ${x + radius / 2}${collapsed ? ` M ${x} ${y - radius / 2} V ${y + radius / 2}` : ''}`}
          strokeWidth={1.5 * unit}
        />
      </g>
    </g>
  )
}

function readDocumentAppearance(): 'light' | 'dark' {
  return typeof document !== 'undefined' && document.body.hasAttribute('data-ds-dark-theme') ? 'dark' : 'light'
}

function useCanvasAppearance(): 'light' | 'dark' {
  const [appearance, setAppearance] = useState<'light' | 'dark'>(readDocumentAppearance)
  useEffect(() => {
    if (typeof document === 'undefined') return
    const sync = (): void => { setAppearance(readDocumentAppearance()) }
    sync()
    if (typeof MutationObserver === 'undefined') return
    const observer = new MutationObserver(sync)
    observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
    return () => { observer.disconnect() }
  }, [])
  return appearance
}

/**
 * Mount the product's original readonly mind engine with stable domain links and local folding.
 * @param props - Current goals, selection, localized controls and reviewed domain-form callbacks.
 * @returns FrameCanvas pan/zoom/selection and domain actions without persisting graph cells or native edits.
 */
export function MindMap({ goals, selectedId, onSelect, onEdit, onAdd, onAddSibling, onCopy, onDelete, t }: Props) {
  const controller = useRef<FrameCanvasController>(null),
    zoom = useRef(1),
    contextTarget = useRef<string>(),
    rightGesture = useRef<{ x: number; y: number; moved: boolean }>()
  const appearance = useCanvasAppearance()
  const [zoomLevel, setZoomLevel] = useState(1)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set()),
    [menu, setMenu] = useState<{ id: string; x: number; y: number }>()
  const metrics = useMemo(() => ({ measureText: measureBoardText }), [])
  const projection = useMemo(() => projectGoalMind(goals, collapsed, metrics), [goals, collapsed, metrics]),
    synchronizedProjection = useRef(projection),
    latest = useRef(projection),
    folds = useRef(collapsed)
  latest.current = projection
  folds.current = collapsed
  const closeMenu = useCallback(() => {
    contextTarget.current = undefined
    setMenu(undefined)
  }, [])
  const toggle = useCallback((cellId: string) => {
    const id = latest.current.goalIdByCellId.get(cellId)
    if (!id || !latest.current.expandableGoalIds.has(id)) return
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])
  const { registry, baseExtensions } = useMemo(() => {
    const registry = createCellRegistry({ plugins: [createMindPlugin()] })
    return { registry, baseExtensions: createMindFrameExtensions(registry, metrics) }
  }, [metrics])
  const extensions = useMemo(
    () =>
      baseExtensions.map((extension) => {
        const presentation = extension.presentation
        return {
          ...extension,
          ...(presentation
            ? {
              presentation: (context: FrameRenderContext) => ({
                ...presentation(context),
                color: 'var(--dsw-alias-label-primary)',
              }),
            }
            : {}),
          ...(extension.renderControls
            ? {
              renderControls: (context: FrameRenderContext) => {
                const id = latest.current.goalIdByCellId.get(context.cell.id)
                return (
                  <GoalFoldControl
                    context={context}
                    collapsed={id !== undefined && folds.current.has(id)}
                    expandable={id !== undefined && latest.current.expandableGoalIds.has(id)}
                    toggle={toggle}
                    t={t}
                  />
                )
              },
            }
            : {}),
        }
      }),
    [baseExtensions, toggle, t],
  )
  useEffect(() => {
    setCollapsed(current => retainGoalMindCollapsed(current, projection.expandableGoalIds))
    if (menu && !projection.goalById.has(menu.id)) closeMenu()
  }, [projection, menu, closeMenu])
  useEffect(() => {
    synchronizedProjection.current = projection
    const runtime = controller.current?.runtime,
      id = selectedId ? projection.cellIdByGoalId.get(selectedId) : undefined
    if (!runtime || !id || runtime.selection.ids.includes(id)) return
    runtime.select({ focus: [GOAL_FRAME_ID], ids: [id] })
  }, [selectedId, projection])
  const target = menu ? projection.goalById.get(menu.id) : undefined
  return (
    <div className={css.mapRegion} aria-label={t('mindMap')}>
      <div
        className={css.mapHost}
        onPointerDownCapture={(event) => {
          if (event.button === 2) {
            rightGesture.current = { x: event.clientX, y: event.clientY, moved: false }
            contextTarget.current = resolveGoalMindTarget(event.target, latest.current)
          }
        }}
        onPointerMoveCapture={(event) => {
          const gesture = rightGesture.current
          if (gesture && event.buttons & 2 && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 6) {
            gesture.moved = true
            closeMenu()
          }
        }}
        onPointerUp={() => {
          rightGesture.current = undefined
        }}
        onPointerCancel={() => {
          rightGesture.current = undefined
          closeMenu()
        }}
        onContextMenuCapture={(event) => {
          const id = resolveGoalMindTarget(event.target, latest.current)
          if (!id || rightGesture.current?.moved) {
            closeMenu()
            event.preventDefault()
            event.stopPropagation()
            return
          }
          contextTarget.current = id
        }}
        onDoubleClickCapture={(event) => {
          const id = resolveGoalMindTarget(event.target, latest.current),
            goal = id ? latest.current.goalById.get(id) : undefined
          if (!goal) return
          event.preventDefault()
          event.stopPropagation()
          closeMenu()
          onEdit(goal)
        }}
      >
        <FrameCanvas
          readonly
          appearance={appearance}
          ref={controller}
          value={projection.snapshot}
          registry={registry}
          extensions={extensions}
          {...(css.frameCanvas === undefined ? {} : { className: css.frameCanvas })}
          onSelectionChange={(selection) => {
            // Controlled replacement reports the previous selection before the current goal is synchronized.
            if (synchronizedProjection.current !== latest.current) return
            const id = selection.ids[0],
              goalId = id ? latest.current.goalIdByCellId.get(id) : undefined
            if (goalId && goalId !== selectedId) onSelect(goalId)
          }}
          onViewStateChange={(state) => {
            zoom.current = state.zoom
            setZoomLevel(state.zoom)
          }}
          onCanvasContextMenu={(point) => {
            const id = contextTarget.current
            if (!point || !id || rightGesture.current?.moved || !latest.current.goalById.has(id)) {
              closeMenu()
              return
            }
            setMenu({ id, x: point[0], y: point[1] })
          }}
        />
        <div className={css.mapTools}>
          <div className={css.mapToolBar}>
            <Tooltip label={t('zoomOut')} side="top">
              <Button
                size="sm"
                className={css.mapIconControl}
                aria-label={t('zoomOut')}
                onClick={() => {
                  void controller.current?.executeAction('canvas.view.set-zoom', { zoom: zoom.current / 1.2 })
                }}
              >
                <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M3 8h10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
              </Button>
            </Tooltip>
            <span className={css.mapZoomBadge} aria-hidden="true">{Math.round(zoomLevel * 100)}%</span>
            <Tooltip label={t('zoomIn')} side="top">
              <Button
                size="sm"
                className={css.mapIconControl}
                aria-label={t('zoomIn')}
                icon={<IconPlusOutlineRegular size={13} />}
                onClick={() => {
                  void controller.current?.executeAction('canvas.view.set-zoom', { zoom: zoom.current * 1.2 })
                }}
              />
            </Tooltip>
            <span className={css.mapToolDivider} aria-hidden="true" />
            <Tooltip label={t('resetView')} side="top">
              <Button
                size="sm"
                className={css.mapIconControl}
                aria-label={t('resetView')}
                icon={<IconFullscreenOutlineRegular size={13} />}
                onClick={() => {
                  void controller.current?.executeAction('canvas.view.fit')
                }}
              />
            </Tooltip>
          </div>
        </div>
      </div>
      <Menu
        open={Boolean(target)}
        anchor={<span />}
        contextual
        portal
        anchorPoint={menu}
        onClose={closeMenu}
        items={
          target
            ? [
              { id: 'edit', label: t('edit') },
              { id: 'child', label: t('addChild') },
              { id: 'sibling', label: t('addSibling') },
              { id: 'copy', label: t('copy') },
              { type: 'separator', id: 'separator' },
              { id: 'delete', label: t('remove'), danger: true },
            ]
            : []
        }
        onSelect={(action) => {
          const goal = menu ? latest.current.goalById.get(menu.id) : undefined
          closeMenu()
          if (!goal) return
          switch (action) {
            case 'edit':
              onEdit(goal)
              break
            case 'child':
              onAdd(goal)
              break
            case 'sibling':
              onAddSibling(goal)
              break
            case 'copy':
              onCopy(goal)
              break
            case 'delete':
              onDelete(goal)
              break
          }
        }}
      />
    </div>
  )
}
