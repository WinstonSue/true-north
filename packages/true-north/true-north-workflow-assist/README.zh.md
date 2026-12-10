---
description: "将原生排查会话绑定到一个工作流冲突，并生成校验版本的建议供用户审阅。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-workflow-assist

[English](README.md) | 中文

## 概述

将原生排查会话绑定到一个工作流冲突，并生成校验版本的建议供用户审阅。冲突处理与命令执行仍由 Workflow 服务负责。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

将本服务与原生 Agent、会话持久化及投影、工具、Agent 预设注册表、远程访问控制及业务 Workflow 一同挂载。通过 `presetId` 指定专用预设，并同时挂载 `./policy` 与 `./preset` 子入口。独立执行策略要求当前主会话拥有自己的工单绑定，并拒绝无关或嵌套调用；排查服务不可用时，当前业务读取也被拒绝。工具声明限制保留排查工具及可用的 Growth 查询和 MCP 资源工具。产品组合单独声明 `workflow-conflict`，与个人助理预设分开。

通过原生会话控制器，以该预设创建新会话。调用仅限所有者的 `trueNorthWorkflowAssist.begin`，传入其 Agent 及用户选择的工单标识和版本。成功确认会为已入队请求创建持久化检查点。原样重试绑定会再次创建检查点，不会启动另一轮排查。不同绑定、已有内容的会话、子 Agent 或 fork 会被拒绝。工单变化后需要重新审阅。

挂载原生会话控制器后，仅限所有者的 `open(binding)` 会为该确切工单版本创建或恢复同一会话，并委托 `begin` 发起排查。并发打开会合并；移除控制器会停止新接纳并等待已接纳请求结束。Agent 的创建、恢复与释放由原生控制器负责。缺少该控制器时，`open` 返回 `unavailable`。

`maxOutputBytes` 默认为 16384 个 UTF-8 字节，限制返回的 JSON 及持久化展示元数据。`maxReasonChars` 默认为 2000。证据超限会明确报错；建议超限时需要缩短解释。这两个工具都不应用决定。通过现有 Workflow 冲突处理操作应用已审阅建议，并传入确切的工单及资源版本。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部说明 — 点击展开</summary>

必读的 `workflow/conflict-assistance` 会话事件绑定工单，并在唤醒模型前完成持久化检查点。私有且等待注册完成的会话投影恢复绑定与限制。来源元数据只用于抑制重复请求。fork 继承的上下文保留工具限制，不获得工单权限；不兼容的绑定记录会禁用排查。缺少该事件定义的读取器会拒绝这些会话。

排查服务不可用时，预设执行守卫仍然生效。工具声明限制等待两个排查工具就绪，并保留当前已注册的读取能力。每次允许的执行都检查当前主 Agent、预设及本会话绑定。证据来自 Workflow 的权威快照，并复用其诊断脱敏。建议校验当前工单状态、版本、允许动作及记录的资源版本。不可变建议元数据随原生工具结果记录；命令执行与领域事件投递仍由 Workflow 负责。

</details>

-----

<a id="further-exploration"></a>
## 进一步阅读

- [应用组合](../true-north-app/README.zh.md)
- [API 参考](../../../docs/subsystems/true-north-workflow-assist.zh.md)
- [Workflow 服务](../true-north-workflow/README.zh.md)
- [原生冲突审阅](../true-north-workflow-ui/README.zh.md)
- [会话投影](../../session/session-projection/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

### 工具与结果

#### 模型看到的内容

专用会话提供 `read_workflow_conflict` 与 `suggest_workflow_conflict_resolution`，以及四个可用的 Growth 查询工具和三个原生 MCP 资源工具。当前记录读取仅限 `true-north` 资源服务器；其他已配置服务器仍可供普通会话使用。已记录的冲突证据保持不变。初始请求明确写明：“A suggestion does not resolve the conflict.” 证据包含已记录的冲突事实及所属运行步骤。成功建议返回 `state: awaiting_review` 及确切的建议决定。工单关闭或变化时返回工具错误。

#### Token 影响

普通会话不包含这两个条件工具的 schema。已绑定排查会话包含两个排查 schema、最多七个已有业务读取 schema，以及已记录的初始请求。证据和建议结果在压缩前保留于历史中，并受配置的响应限制约束。

#### KV Cache 影响

能力提供方保持可用时，专用预设在绑定后保持稳定的工具前缀。原生收件箱和工具结果事件向历史追加排查上下文与建议。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 当前资源读取与随后用户应用决定是两个独立操作。资源变化后可能需要刷新冲突证据；建议仍受工单已记录资源版本约束，用户应用决定时执行器会核对实际版本。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
