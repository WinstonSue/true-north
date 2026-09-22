# 目标脑图

用 Verd `MindCanvas` 投影 `GoalVo` 森林。Goal DB / `GoalService` 仍是唯一事实源，画布不持久化 `BoardElement[]`。

- 交互：选择、平移、缩放、折叠
- 双击节点打开编辑抽屉
- 右键使用 Sue `ContextMenu` 新增、编辑、复制、删除
- 操作成功后重新 `fetchGoalTree()`
