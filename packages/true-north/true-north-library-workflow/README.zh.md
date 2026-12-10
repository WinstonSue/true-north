---
description: "将书签、文稿和个人资料库用作业务 Workflow 资源，通过持久化命令保存书签，并在移除先前结果前审阅准确版本。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-library-workflow

[English](README.md) | 中文

## 概述

将书签、文稿和个人资料库用作业务 Workflow 资源，通过持久化命令保存书签，并在移除先前结果前审阅准确版本。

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

将此插件与 Library 及业务 Workflow 服务一同挂载。Library 命名空间提供书签草拟、创建、配对删除与读取能力。删除已创建书签需要其资源 URI 和已审阅的正整数版本，独立编辑会产生冲突。

`eventBatchSize` 默认为 100，`retryDelayMs` 为 1000。[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-true-north-library-workflow)定义投递限额。源事件在 Workflow 持久接收之前保持待投递状态。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节 — 点击展开</summary>

提供方将验证后的 Workflow 命令转换为 Library 操作。源事件转发器在加载时恢复待投递事件，保留事件标识和发生时间，并携带原生命令及计划的关联关系。确认失败后的再次投递沿用原事件标识。卸载会移除提供方、停止观察，并在释放消费者之前等待已接收的投递结束。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [Library 存储](../true-north-library/README.zh.md)
- [业务确认](../true-north-business/README.zh.md)
- [业务 Workflow](../true-north-workflow/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

无，本包不注册 Agent 工具、提示词、Skill 或 Session 事件。

#### KV Cache 影响

无。

## 已知限制与待办工作

<a id="known-limitations-and-deferred-work"></a>

- 命令仅创建、读取及移除书签。文稿采集与通用文件夹编辑仍由 Library 操作负责。
- 逆操作移除 Library 元数据并保留源文件，不覆盖期间发生的用户编辑，也不恢复任意已删除书签。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
