/** Original FrameCanvas projects authored graphs; native services validate connection edits. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { isEdgeCell } from '@sue/board-core'
import {
  FrameCanvas,
  type FrameCanvasController,
  type FrameIntentResult,
  type FrameRenderContext,
  type FrameRenderExtension,
} from '@sue/board-react'
import { createWorkflowFrameExtensions, createWorkflowUIPlugin } from '@sue/board-react-workflow'
import {
  Button,
  IconFullscreenOutlineRegular,
  IconLinkOutlineRegular,
  IconPlayOutlineRegular,
  IconPlusOutlineRegular,
  IconShieldOutlineRegular,
  IconSlidersTwoOutlineRegular,
  IconWorkspaceTreeOutlineRegular,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { WorkflowActions, WorkflowText } from './types.ts'
import { CATALOG_NODE_MIME, readCatalogDrag, type CatalogNodeInput } from './catalog-drag.ts'
import {
  applyDefinitionCanvasTransaction,
  createDefinitionCanvasRegistry,
  DEFINITION_FRAME_ID,
  DEFINITION_START_ID,
  definitionFrameAdapter,
  definitionNodeCellId,
  inspectDefinitionCanvas,
} from './canvas-adapter.ts'
import { en } from './locales.ts'
import { confirmationFor, layout } from './editor-model.ts'
import '@sue/board-react-text/style.css'
import css from './Workflow.module.css'

type Props = {
  graph: W.WorkflowDefinitionGraph
  catalog: W.WorkflowCatalogSnapshot
  selected: string
  select: (key: string) => void
  change: (graph: W.WorkflowDefinitionGraph) => void
  checkConnection: WorkflowActions['connection']
  add: (input: CatalogNodeInput, position: { x: number; y: number }) => void
  t: WorkflowText
  label: WorkflowActions['label']
  disabled: boolean
  insertion?: { label: string; open: () => void }
}
type TextKey = keyof typeof en
type NodeRole = 'start' | 'command' | 'workspace' | 'external'

function textKey(value: string | undefined): TextKey {
  return value !== undefined && Object.hasOwn(en, value) ? value as TextKey : 'canvasRejected'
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

function RoleIcon({ role }: { role: NodeRole }) {
  switch (role) {
    case 'start':
      return <IconPlayOutlineRegular size={14} />
    case 'workspace':
      return <IconShieldOutlineRegular size={14} />
    case 'external':
      return <IconLinkOutlineRegular size={14} />
    case 'command':
      return <IconSlidersTwoOutlineRegular size={14} />
  }
}

function NodeCard({ context, props }: { context: FrameRenderContext; props: Props }) {
  const { geometry, cell, selected, hovered, pending } = context
  if (!geometry) return null
  const { graph, catalog, t, label } = props
  const start = cell.id === DEFINITION_START_ID
  const node = graph.nodes.find(row => definitionNodeCellId(row.key) === cell.id)
  const role: NodeRole = start
    ? 'start'
    : node?.kind === 'workspace'
      ? 'workspace'
      : node?.kind === 'external'
        ? 'external'
        : 'command'
  const spec = start ? catalog.events[graph.start.eventContributionId]
    : node?.kind === 'workspace' ? catalog.workspaces[node.contributionId]
      : node?.kind === 'external' ? catalog.externals?.[node.contributionId]
        : node?.kind === 'event' ? catalog.events[node.contributionId] : catalog.commands[node?.contributionId ?? '']
  const kind = start ? t('start') : t(role)
  const title = label(spec?.nameKey, start ? t('start') : node?.contributionId ?? kind)
  const unconfigured = start ? !graph.start.eventContributionId : !spec
  const paired = Boolean(node && confirmationFor(graph, node.key, catalog))
  const radius = start ? geometry.height / 2 : 12
  return <g>
    <title>{title}</title>
    {selected && (
      <rect
        x={geometry.x - 3}
        y={geometry.y - 3}
        width={geometry.width + 6}
        height={geometry.height + 6}
        rx={radius + 3}
        className={css.nodeHalo}
      />
    )}
    <rect
      x={geometry.x}
      y={geometry.y}
      width={geometry.width}
      height={geometry.height}
      rx={radius}
      strokeDasharray={role === 'workspace' && !selected ? '5 3' : undefined}
      className={css.nodeOutline}
      data-kind={role}
      data-selected={selected || undefined}
      data-hovered={hovered || undefined}
    />
    <foreignObject x={geometry.x} y={geometry.y} width={geometry.width} height={geometry.height}>
      <div className={css.graphNode} data-kind={role} data-pending={pending || undefined}>
        <span className={css.nodeIcon} data-kind={role} aria-hidden="true">
          <RoleIcon role={role} />
        </span>
        <div className={css.nodeBody}>
          <strong title={title}>{title}</strong>
          <span className={css.nodeMeta}>
            <span>{kind}</span>
            {unconfigured && <span className={css.nodeDot} aria-hidden="true" />}
            {paired && <IconLinkOutlineRegular size={11} className={css.nodePairIcon} />}
          </span>
        </div>
      </div>
    </foreignObject>
  </g>
}

/**
 * Render the original workflow engine with constrained graph transactions and catalog drops.
 * @param props - Controlled graph, current catalog and native authoring actions.
 * @returns the editable canvas; connection review is read-only and executes no business action.
 */
export function Canvas(props: Props) {
  const latest = useRef(props)
  latest.current = props
  const controller = useRef<FrameCanvasController>(null)
  const revealSequence = useRef(0)
  const lifetime = useRef<AbortController | null>(null)
  const previous = useRef(props.graph)
  const synchronizedGraph = useRef(props.graph)
  const appearance = useCanvasAppearance()
  const [pending, setPending] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [notice, setNotice] = useState<TextKey | null>(null)
  const registry = useMemo(() => createDefinitionCanvasRegistry(), [])
  const extensions = useMemo<FrameRenderExtension[]>(() => {
    const workflow = createWorkflowUIPlugin()
    return [
      ...createWorkflowFrameExtensions(registry).map((extension) => {
        if (extension.kind === 'workflow-start' || extension.kind === 'workflow-task')
          return { ...extension, render: (context: FrameRenderContext) => <NodeCard context={context} props={latest.current} /> }
        if (extension.kind === 'workflow-edge') {
          const edgeExtension: FrameRenderExtension = {
            ...extension,
            themeAppearance: ({ cell }) => {
              if (!isEdgeCell(cell) || !('cellId' in cell.source) || !('cellId' in cell.target))
                return { strokeColor: 'var(--dsw-alias-canvas-edge)', fill: 'none' }
              const sourceId = cell.source.cellId
              const targetId = cell.target.cellId
              const current = latest.current
              const targetNode = current.graph.nodes.find(row => definitionNodeCellId(row.key) === targetId)
              const sourceNode = current.graph.nodes.find(row => definitionNodeCellId(row.key) === sourceId)
              const isPaired = Boolean(
                targetNode && sourceNode && confirmationFor(current.graph, targetNode.key, current.catalog)?.key === sourceNode.key,
              )
              return {
                strokeColor: isPaired ? 'var(--dsw-alias-canvas-edge-strong)' : 'var(--dsw-alias-canvas-edge)',
                fill: 'none',
              }
            },
          }
          return edgeExtension
        }
        return extension
      }),
      { plugin: { id: workflow.id, engine: workflow.engine, ...(workflow.cells ? { cells: workflow.cells } : {}) } },
    ]
  }, [registry])
  const blocked = inspectDefinitionCanvas(props.graph).some(issue => issue.blocking)
  useEffect(() => {
    const active = new AbortController()
    lifetime.current = active
    return () =>{  active.abort() }
  }, [])
  useEffect(() => {
    synchronizedGraph.current = props.graph
    const canvas = controller.current
    const before = previous.current
    previous.current = props.graph
    if (!canvas || blocked) return
    const id = definitionNodeCellId(props.selected)
    if (!canvas.runtime.store.cells[id]) return
    const inserted = props.selected !== 'start' && !before.nodes.some(node => node.key === props.selected)
    if (inserted) {
      const reveal = new AbortController()
      void canvas.revealTarget({ cellId: id, requestId: ++revealSequence.current, signal: reveal.signal })
      return () => { reveal.abort() }
    }
    else if (!canvas.runtime.selection.ids.includes(id))
      canvas.runtime.select({ focus: [DEFINITION_FRAME_ID], ids: [id] })
  }, [props.graph, props.selected, blocked])

  return <div className={css.canvas} role="region" aria-label={props.t('graph')}
    onDragOverCapture={(event) => {
      if (props.disabled || pending || blocked || !event.dataTransfer.types.includes(CATALOG_NODE_MIME)) return
      event.preventDefault()
      event.stopPropagation()
      event.dataTransfer.dropEffect = 'copy'
    }}
    onDropCapture={(event) => {
      if (props.disabled || pending || blocked || !event.dataTransfer.types.includes(CATALOG_NODE_MIME)) return
      event.preventDefault()
      event.stopPropagation()
      const input = readCatalogDrag(event.dataTransfer.getData(CATALOG_NODE_MIME), props.catalog)
      const canvas = controller.current
      if (input && canvas) {
        const [x, y] = canvas.clientToWorld(event.clientX, event.clientY)
        props.add(input, { x, y })
      }
    }}
    onPasteCapture={(event) => { event.preventDefault(); event.stopPropagation() }}
    onKeyDownCapture={(event) => {
      if ((event.metaKey || event.ctrlKey) && ['c', 'x', 'v', 'd'].includes(event.key.toLowerCase())) {
        event.preventDefault()
        event.stopPropagation()
      }
    }}>
    {blocked ? <p role="alert" className={css.canvasNotice}>{props.t('canvasInvalid')}</p> :
      <FrameCanvas<W.WorkflowDefinitionGraph> ref={controller} value={props.graph} adapter={definitionFrameAdapter}
        appearance={appearance} registry={registry} extensions={extensions} readonly={props.disabled}
        className={css.frameCanvas ?? ''}
        onIntent={async (transaction) => {
          const current = latest.current
          const active = lifetime.current
          const reject = (message: TextKey): FrameIntentResult => ({ status: 'rejected', message })
          if (current.disabled || !active || active.signal.aborted) return reject('canvasRejected')
          const isCurrent = () => !active.signal.aborted && latest.current.graph === current.graph && !latest.current.disabled
          const applied = applyDefinitionCanvasTransaction(current.graph, transaction, registry)
          if (applied.result.status === 'rejected') return reject(textKey(`issue.${applied.result.message}`))
          const next = applied.graph
          for (const edge of next.edges) {
            const before = current.graph.edges.find(row => row.key === edge.key)
            if (before?.from === edge.from && before.to === edge.to) continue
            let checked: Awaited<ReturnType<WorkflowActions['connection']>>
            try {
              checked = await current.checkConnection({ ...next, edges: next.edges.filter(row => row !== edge) }, edge.from, edge.to)
            } catch (_error) {
              // A failed read-only connection request leaves the authored graph unchanged.
              return reject('canvasRejected')
            }
            if (!isCurrent())
              return reject('canvasChanged')
            if (!checked.ok) return reject('canvasRejected')
            if (checked.value) return reject(textKey(`issue.${checked.value}`))
          }
          if (!isCurrent())
            return reject('canvasChanged')
          setNotice(null)
          if (next !== current.graph) current.change(next)
          return { status: 'accepted' }
        }}
        onReject={(result) => { if (!lifetime.current?.signal.aborted) setNotice(textKey(result.message)) }}
        onSelectionChange={(selection) => {
          const current = latest.current
          // Controlled replacement reports the previous selection before the host synchronizes the current one.
          if (synchronizedGraph.current !== current.graph) return
          const key = ['start', ...current.graph.nodes.map(node => node.key)]
            .find(value => definitionNodeCellId(value) === selection.ids[0])
          if (key && key !== current.selected) current.select(key)
        }}
        onViewStateChange={(state) => {
          setPending(state.pending)
          setZoom(state.zoom)
        }} />}
    {!blocked && notice && <p className={css.canvasNotice} role="alert">{props.t(notice)}</p>}
    <div className={css.canvasControls} aria-label={props.t('controls')}>
      <div className={css.canvasControlBar}>
        {props.insertion && (
          <Button size="sm" icon={<IconPlusOutlineRegular size={13} />} disabled={props.disabled || blocked || pending}
            aria-label={props.insertion.label} aria-haspopup="dialog" onClick={props.insertion.open}>
            {props.t('addStepHere')}
          </Button>
        )}
        <Button size="sm" icon={<IconWorkspaceTreeOutlineRegular size={13} />} disabled={props.disabled || blocked || pending}
          onClick={() => {
            props.change(layout(props.graph))
            setNotice(null)
            requestAnimationFrame(() => {
              if (!lifetime.current?.signal.aborted) void controller.current?.executeAction('canvas.view.fit')
            })
          }}>
          {props.t('autoLayout')}
        </Button>
        <span className={css.controlDivider} aria-hidden="true" />
        <Tooltip label={props.t('zoomOut')} side="top">
          <Button size="sm" className={css.iconControl} disabled={blocked} aria-label={props.t('zoomOut')}
            onClick={() => { void controller.current?.executeAction('canvas.view.zoom-out') }}>
            <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3 8h10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </Button>
        </Tooltip>
        <span className={css.zoomBadge} aria-hidden="true">{Math.round(zoom * 100)}%</span>
        <Tooltip label={props.t('zoomIn')} side="top">
          <Button size="sm" className={css.iconControl} disabled={blocked} aria-label={props.t('zoomIn')}
            icon={<IconPlusOutlineRegular size={13} />}
            onClick={() => { void controller.current?.executeAction('canvas.view.zoom-in') }} />
        </Tooltip>
        <Tooltip label={props.t('fit')} side="top">
          <Button size="sm" className={css.iconControl} disabled={blocked} aria-label={props.t('fit')}
            icon={<IconFullscreenOutlineRegular size={13} />}
            onClick={() => { void controller.current?.executeAction('canvas.view.fit') }} />
        </Tooltip>
      </div>
    </div>
  </div>
}
