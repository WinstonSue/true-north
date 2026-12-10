---
description: "发现已注册的业务动作，并使用当前对话中的已有建议草拟一次性工作流。创建草稿不会确认来源建议，也不会授权排队命令。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-workflow-agent

[English](README.md) | 中文

## 概述

发现已注册的业务动作，并使用当前对话中的已有建议草拟一次性工作流。创建草稿不会确认来源建议，也不会授权排队命令。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

与 Agent 注册表、工具、业务建议和工作流服务一起加载。能力查询使用 `maxResults`（默认 50）及完整响应的 `maxOutputBytes` 字节预算（默认 16384）。选择命令和绑定字段前先读取动作声明。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

来源别名只解析为调用方主对话中已存在且未放弃的建议。Session 与工具调用标识确定稳定的工作流草稿；精确重试不会重复创建。工作流所有者校验命令队列与字段绑定。嵌套调用及缺少活动主对话的调用会被拒绝；卸载会移除两个工具。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [应用组合](../true-north-app/README.zh.md)
- [业务确认](../true-north-business/README.zh.md)
- [工作流服务](../true-north-workflow/README.zh.md)
- [原生工作流审阅](../true-north-workflow-ui/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

### 工具与结果

#### 模型看到的内容

生成的[工作流工具声明](../../../docs/tool-catalog.zh.md#deepseek-aidsh-true-north-workflow-agent)提供能力发现与一次性建议。成功返回 `draftId`、`revision` 和 `state: awaiting_review`；人工启动与来源建议确认仍是独立操作。

#### Token 影响

请求增加两个稳定工具声明。完整能力查询页受配置的 UTF-8 字节预算约束，草稿确认结果在压缩前保留于模型历史。

#### KV Cache 影响

工具定义保留稳定前缀，调用与结果追加到历史。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 这些工具不编写可复用事件定义，不确认建议、启动运行或修改已有草稿。超大能力记录会明确列为省略项，草稿状态变化不会单独唤醒模型。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
