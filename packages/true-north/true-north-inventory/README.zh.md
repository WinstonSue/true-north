---
description: "记录家庭实物、存放位置和库存流水。盘点、入库和出库会原子更新库存，版本检查可识别过期编辑，持久化命令标识可防止重试造成重复写入。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-inventory

[English](README.md) | 中文

## 概述

记录家庭实物、存放位置和库存流水。盘点、入库和出库会原子更新库存，版本检查可识别过期编辑，持久化命令标识可防止重试造成重复写入。

快照声明 `canTransfer` 后，可用 `transferStock` 移库。主机先检查两个位置的库存版本，再以同一命令标识记录出库和入库。出现冲突时两个位置的库存都保持不变。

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

True North 应用组合通过绝对路径 `databasePath` 挂载服务。原生物资页面通过生成的 Remote API 提交明确命令，每次提交在结果确定前保持同一命令标识。相同标识搭配不同输入会被拒绝，重放已提交命令会返回原有凭据，不会新增流水。

```yaml
- id: true-north-inventory
  name: '@deepseek-ai/dsh-true-north-inventory'
  config:
    databasePath: !!js dshHomePath('true-north', 'inventory.sqlite')
```

`databasePath` 必填且必须是绝对路径，服务拒绝不支持的数据库版本。

原生数据库代次按单调版本升级。第二代保留第一代的所有行和重试凭据，并为历史流水返回明确的空归属字段；它不推断旧流水的补偿权限。此升级不读取旧 True North 数据库。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现说明 — 点击展开</summary>

每个服务实例拥有独立的 SQLite 连接，并串行执行读取和事务。库存、不可变流水和重试凭据在同一事务中提交，观察者仅在提交后收到快照。插件卸载会停止观察，等待排队操作结束后再关闭数据库。物资总量和低库存补充建议均由已提交库存计算。

每次库存变动也推进物品版本，并将来源事件与流水及凭据一起提交。同进程 Workflow 适配器通过 `executeOwned` 传入真实计划及节点；wire `execute` 不接受归属。补偿要求来源凭据和审阅版本匹配，追加反向流水并保留原记录。期间独立变动会阻止旧补偿；同计划成对中和的后续步骤必须提供完整持久化证据。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [类型与 Cordis API](../../../docs/subsystems/true-north-inventory.zh.md)
- [应用组合](../true-north-app/README.zh.md) — 产品挂载配置
- [物资 Workflow](../true-north-inventory-workflow/README.zh.md) — 源事件与已审阅的逆操作
- [原生物资页面](../true-north-inventory-ui/README.zh.md) — 用户确认和失败恢复

-----

<a id="model-experience"></a>
## 模型体验

无，本包不注册 Agent 工具、提示词、Skills 或会话事件。

#### KV Cache 影响

无。

## 已知限制与待办工作

<a id="known-limitations-and-deferred-work"></a>

- 服务只记录实物数量，不提供财务核算或购物订单集成。它使用全新的产品数据库，不导入原 True North 文件。业务 Workflow 适配器和 AI 建议工具属于独立使用方，本包不注册这些能力。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护说明 — 点击展开</summary>

无。

</details>
