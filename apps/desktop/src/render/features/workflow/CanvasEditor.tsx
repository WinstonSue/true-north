import { useCallback, useRef, useState, type DragEvent } from 'react';
import type { Viewport } from '@board/core';
import {
  WORKFLOW_NODE_MIME,
  createRequestId,
  type WorkflowIntent,
  type WorkflowIntentResult,
} from '@board/workflow';
import {
  WorkflowCanvas,
  type WorkflowControlsSlotProps,
  type WorkflowNodeRenderProps,
} from '@board/react-workflow';
import { Button, Flex } from '@sue/design-web-react';
import { Maximize2, Network, ZoomIn, ZoomOut } from 'lucide-react';
import type { WorkflowDefinitionGraph } from '@true-north/plugin-contract';
import { useDefinitionDraft } from './draft';
import {
  applyDefinitionWorkflowIntent,
  definitionCanvasIssues,
  definitionGraphAdapter,
  type DefinitionCanvasEdge,
  type DefinitionCanvasNode,
  type DefinitionNodeInput,
  type DefinitionWorkflowIntent,
} from './canvas-adapter';
import useLocale from '@/utils/useLocale';
import styles from './style.module.less';

function CanvasControls({
  controller,
  autoLayout,
}: WorkflowControlsSlotProps) {
  const t = useLocale();
  return (
    <Flex gap={4} className={styles.canvasControls}>
      <Button
        size="small"
        icon={<Maximize2 size={15} />}
        title={t['workflow.editor.fitView'] || '适应画布'}
        onClick={() => controller?.fitView()}
      />
      <Button
        size="small"
        icon={<ZoomOut size={15} />}
        title={t['workflow.editor.zoomOut'] || '缩小'}
        onClick={() =>
          controller?.setZoom(
            (controller.getBoard()?.viewport.zoom ?? 1) - 0.1,
          )
        }
      />
      <Button
        size="small"
        icon={<ZoomIn size={15} />}
        title={t['workflow.editor.zoomIn'] || '放大'}
        onClick={() =>
          controller?.setZoom(
            (controller.getBoard()?.viewport.zoom ?? 1) + 0.1,
          )
        }
      />
      <Button
        size="small"
        icon={<Network size={15} />}
        title={t['workflow.editor.autoLayout'] || '自动布局'}
        onClick={autoLayout}
      />
    </Flex>
  );
}

function WorkflowNodeCard({
  role,
  kind,
  data,
  selected,
  pending,
  issues,
}: WorkflowNodeRenderProps<DefinitionCanvasNode>) {
  const t = useLocale();
  const isStart = role === 'start' || data.type === 'start';
  const contributionId =
    data.type === 'start'
      ? data.value.eventContributionId
      : data.value.contributionId;
  const kindLabel = isStart
    ? t['workflow.editor.startEvent'] || '启动事件'
    : t[`workflow.editor.kind.${kind}`] || kind;

  return (
    <div
      className={styles.workflowNode}
      data-selected={selected || undefined}
      data-pending={pending || undefined}
      data-invalid={issues.length > 0 || undefined}
    >
      <strong>{kindLabel}</strong>
      <span>{contributionId || (t['workflow.editor.unselected'] || '未选择')}</span>
    </div>
  );
}

export function CanvasEditor() {
  const { draft, setDraft, catalog } = useDefinitionDraft();
  const t = useLocale();
  const draftRef = useRef(draft);
  const [viewport, setViewport] = useState<Viewport>({ zoom: 1 });
  draftRef.current = draft;

  const onIntent = useCallback(
    (intent: WorkflowIntent): WorkflowIntentResult => {
      const current = draftRef.current;
      const applied = applyDefinitionWorkflowIntent(
        current.graph,
        intent as DefinitionWorkflowIntent,
      );
      if (applied.result.status === 'accepted') {
        const next = { ...current, graph: applied.graph };
        draftRef.current = next;
        setDraft(next);
      }
      return applied.result;
    },
    [setDraft],
  );

  const addFromCatalog = useCallback(
    (input: DefinitionNodeInput) => {
      const index = draftRef.current.graph.nodes.length;
      onIntent({
        requestId: createRequestId(),
        type: 'node.add',
        input,
        position: [280 + (index % 3) * 220, 80 + Math.floor(index / 3) * 120],
      });
    },
    [onIntent],
  );

  const drag =
    (input: DefinitionNodeInput) => (event: DragEvent<HTMLDivElement>) => {
      event.dataTransfer.effectAllowed = 'copy';
      event.dataTransfer.setData(WORKFLOW_NODE_MIME, JSON.stringify(input));
    };

  return (
    <Flex container="fill" gap={12} className={styles.canvasRow}>
      <Flex vertical container="fixed" gap={8} className={styles.palette}>
        <strong>{t['workflow.editor.primitives'] || '原语'}</strong>
        {catalog.workspaces.map((item) => (
          <div
            key={item.contributionId}
            draggable
            className={styles.paletteItem}
            onDragStart={drag({
              kind: 'workspace',
              contributionId: item.contributionId,
            })}
          >
            <Button
              size="small"
              onClick={() =>
                addFromCatalog({
                  kind: 'workspace',
                  contributionId: item.contributionId,
                })
              }
            >
              {t['workflow.editor.kind.workspace'] || '工作台'} ·{' '}
              {item.contributionId}
            </Button>
          </div>
        ))}
        {catalog.commands.map((item) => (
          <div
            key={item.contributionId}
            draggable
            className={styles.paletteItem}
            onDragStart={drag({
              kind: 'command',
              contributionId: item.contributionId,
            })}
          >
            <Button
              size="small"
              onClick={() =>
                addFromCatalog({
                  kind: 'command',
                  contributionId: item.contributionId,
                })
              }
            >
              {t['workflow.editor.kind.command'] || '命令'} ·{' '}
              {item.contributionId}
            </Button>
          </div>
        ))}
      </Flex>
      <Flex container="fill" className={styles.canvas}>
        <WorkflowCanvas<
          WorkflowDefinitionGraph,
          DefinitionCanvasNode,
          DefinitionCanvasEdge
        >
          value={draft.graph}
          adapter={definitionGraphAdapter}
          issues={definitionCanvasIssues(draft.graph)}
          policy={[
            'select',
            'pan',
            'zoom',
            'move',
            'connect',
            'delete',
            'create',
          ]}
          viewport={viewport}
          onViewportChange={setViewport}
          onIntent={onIntent}
          renderNode={(props) => <WorkflowNodeCard {...props} />}
          slots={{ controls: CanvasControls }}
        />
      </Flex>
    </Flex>
  );
}
