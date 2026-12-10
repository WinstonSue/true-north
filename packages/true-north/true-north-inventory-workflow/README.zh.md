---
description: "将物品、位置和流水接入原生业务 Workflow，使用持久化凭据执行入库、出库和盘点，并在确认补偿后追加反向流水。独立后续变更会阻止旧补偿覆盖库存。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-inventory-workflow

[English](README.md) | 中文

## 概述

将物品、位置和流水接入原生业务 Workflow，使用持久化凭据执行入库、出库和盘点，并在确认补偿后追加反向流水。独立后续变更会阻止旧补偿覆盖库存。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与待办工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

将此插件与库存及业务 Workflow 服务一同挂载。提供方保留原有创建物品、入库、出库、盘点、事件与资源能力，并提供配对补偿和只读查询。审阅工作台将用户字段绑定到确切命令，库存由领域事务修改。

`eventBatchSize` 默认为 100，`retryDelayMs` 默认为 1000。[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-true-north-inventory-workflow)定义完整字段。原生 Workflow 上下文决定计划和节点归属，作者字段不接受归属标识。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节 — 点击展开</summary>

提供方将已验证字段转换为库存命令，并将原生计划及节点交给同进程 `executeOwned`。来源凭据、归属和前后库存一起提交。补偿使用原资源和已审阅版本，领域服务会检查完整凭据及期间变更，并追加不可变反向流水；创建物品的补偿还会归档物品。

同一计划的后续步骤只有在原始流水、反向流水、双方凭据和归属均能成对核对时，才允许继续逆序回滚。跨计划、人工变更或元数据版本缺口都会产生冲突；数量相同不能替代这些证据。若持久化凭据缺失或不一致，服务会停止依赖操作并报告存储错误。

源事件按持久化顺序投递，保留标识、发生时间和原生命令及计划关联。Workflow 持久接收后才确认源事件，失败会明确报告并重试。卸载先撤销观察，再中断等待并排空已接收投递，之后才释放服务依赖。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [库存持久化与补偿](../true-north-inventory/README.zh.md)
- [业务 Workflow 权限](../true-north-workflow/README.zh.md)
- [原生库存页面](../true-north-inventory-ui/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

无，本包不注册 Agent 工具、提示词、Skill 或 Session 事件。

#### KV Cache 影响

无。

## 已知限制与待办工作

<a id="known-limitations-and-deferred-work"></a>

- 历史流水若没有真实来源凭据，不会被补造归属或自动补偿。
- 计划补偿只作用于其原节点拥有的凭据；通用 wire 调用不能冒认计划。独立后续变更必须以新的明确库存决定处理。
- 反向流水保留审计和标签，不删除原流水、物品或位置。位置已经删除时，补偿不会重建它。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
