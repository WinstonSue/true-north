---
description: "在 DSH 原生客户端中管理物资、位置层级和库存历史，支持按文字、分类、低库存或归档状态筛选。入库、出库和盘点均通过表单确认，提交失败会保留草稿并提示下一步操作。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-inventory-ui

[English](README.md) | 中文

## 概述

在 DSH 原生客户端中管理物资、位置层级和库存历史，支持按文字、分类、低库存或归档状态筛选。入库、出库和盘点均通过表单确认，提交失败会保留草稿并提示下一步操作。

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

True North 应用组合将本浏览器插件与物资服务一起挂载。打开侧栏“插件”中的“物资”，再选择物资、位置或流水视图。初始库存会生成入库记录，归档会保留库存和历史，恢复物资后可继续出入库。有库存或子位置的位置不能删除。

库存变动建议可选择已有位置，或编辑位置名称（包括新位置）。除非用户更换位置或显式审阅当前库存，编辑器会保留已审阅的余额版本。写入仍由共享审阅表单确认。

点击会话中的物资资源链接可查看当前条目。工作台中的物资和位置操作沿用物资表单，并保存独立于完整页面的草稿。库存流水只读。

```yaml
- id: true-north-inventory-ui
  name: '@deepseek-ai/dsh-true-north-inventory-ui'
```

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现说明 — 点击展开</summary>

插件注册内置目录项和原生主面板插槽、带类型的中英文字典及客户端资源提供器。三个视图通过同一 Remote 流获取已提交的物资数据。渲染器拥有的根 store 在切换面板时保留视图选择、草稿和原待定请求。传输失败后冻结已提交命令以便原样重试，业务冲突后保留草稿供核对。精确的 `tn://inventory/items/{id}`、`locations` 和 `movements` 链接先读取当前快照，再选择并聚焦匹配行，包括已归档物资；导航不会提交或替换尚未确认结果的表单。冲销记录会明确标注，并可定位其不可变的原流水。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [应用组合](../true-north-app/README.zh.md) — 产品挂载配置
- [物资服务](../true-north-inventory/README.zh.md) — 库存事务和持久化
- [原生物资页面](../true-north-inventory-ui/README.zh.md) — 用户确认和失败恢复

-----

<a id="model-experience"></a>
## 模型体验

无，本包不注册 Agent 工具、提示词、Skills 或会话事件。

#### KV Cache 影响

无。

## 已知限制与待办工作

<a id="known-limitations-and-deferred-work"></a>

- 页面依赖原生插槽、资源及生成的物资 Remote API，不提供独立应用外壳。草稿在同一客户端运行期间可跨主入口重新挂载保留，但不会在客户端进程退出后持久保存。共享建议确认和业务 Workflow 编辑在各自所属的原生面板中进行。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护说明 — 点击展开</summary>

无。

</details>
