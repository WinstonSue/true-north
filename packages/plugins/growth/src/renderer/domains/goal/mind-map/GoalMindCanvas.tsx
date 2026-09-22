import { useCallback, useMemo, useState } from 'react';
import { MindCanvas } from '@board/react-mind';
import { ContextMenu, type MenuProps } from '@sue/design-web-react';
import { Copy, Pencil, Plus, Trash2 } from 'lucide-react';
import type { GoalVo } from '@true-north/vo';
import { useGoalMindMapContext } from './context';
import {
  handleAddChild,
  handleAddSibling,
  handleCopyNode,
  handleDeleteNode,
  handleEditNode,
} from './helpers';
import { GOAL_MIND_POLICY, findGoalById, goalMindAccessors } from './verd-adapter';
import styles from './style.module.less';

interface GoalMindCanvasProps {
  goalTree: GoalVo[];
}

export default function GoalMindCanvas({ goalTree }: GoalMindCanvasProps) {
  const { fetchGoalTree } = useGoalMindMapContext();
  const [selectedId, setSelectedId] = useState<string>();

  const run = useCallback(
    async (action: (nodeId: string) => Promise<unknown>, nodeId: string) => {
      await action(nodeId);
      await fetchGoalTree();
    },
    [fetchGoalTree],
  );

  const items = useMemo<MenuProps['items']>(() => {
    if (!selectedId || !findGoalById(goalTree, selectedId)) return [];
    return [
      {
        key: 'edit',
        label: '编辑',
        icon: <Pencil size={16} />,
        onClick: () => void run(handleEditNode, selectedId),
      },
      {
        key: 'addChild',
        label: '添加子目标',
        icon: <Plus size={16} />,
        onClick: () => void run(handleAddChild, selectedId),
      },
      {
        key: 'addSibling',
        label: '添加同级目标',
        icon: <Plus size={16} />,
        onClick: () => void run(handleAddSibling, selectedId),
      },
      {
        key: 'copy',
        label: '复制',
        icon: <Copy size={16} />,
        onClick: () => void run(handleCopyNode, selectedId),
      },
      { type: 'divider', key: 'divider' },
      {
        key: 'delete',
        label: '删除',
        icon: <Trash2 size={16} />,
        onClick: () => void run(handleDeleteNode, selectedId),
      },
    ];
  }, [goalTree, run, selectedId]);

  return (
    <ContextMenu disabled={!selectedId} menu={{ items }}>
      <div
        className={styles.mapHost}
        onDoubleClick={() => {
          if (selectedId) void run(handleEditNode, selectedId);
        }}
      >
        <MindCanvas
          roots={goalTree}
          accessors={goalMindAccessors}
          policy={GOAL_MIND_POLICY}
          onSelectionChange={(ids) => setSelectedId(ids[0])}
        />
      </div>
    </ContextMenu>
  );
}
