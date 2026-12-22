---
description: "创建相互独立的业务建议，编辑草稿不会修改记录，确认时才应用已审阅的准确内容。建议和决策在重启后仍可恢复，命令结果未知时保留重试标识，直到领域服务返回已提交凭据。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-business

[English](README.md) | 中文

## 概述

创建相互独立的业务建议，编辑草稿不会修改记录，确认时才应用已审阅的准确内容。建议和决策在重启后仍可恢复，命令结果未知时保留重试标识，直到领域服务返回已提交凭据。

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

True North 应用通过原生 Agent、会话持久化、投影、远程访问和执行策略挂载此服务。领域插件注册校验和事务命令处理器，工具只生成建议，原生用户操作负责保存、确认或忽略。

`proposeItem` 将真实工具调用的标识与稳定子项键组合，在一次调用中创建独立建议。每项保留自己的可编辑字段、决定与持久化检查点。调用方传入原执行上下文，不伪造工具调用。普通 `propose` 的标识保持不变。

命令已部分提交后，领域可提供剩余步骤的明确审阅。`reviewPending` 只通过所属类型校验后续内容，不执行该内容。建议仍保持待确认状态和同一命令标识，之后的确认继续原命令。没有此校验器的类型会拒绝编辑待确认内容。

挂载 Workflow 和 Session Query 时，本服务提供 `business.proposal` 工作区读取器。不透明引用使用 JSON 元组 `[sessionId, proposalId]`。读取器先对活跃 Session 的所属投影取快照，并在返回已应用凭据前确认该快照已持久化。冷读取使用原生预备 Session 检查，不挂载或恢复 Agent，也不注册另一套确认执行器。返回值为独立副本；来源变更通知只唤醒 Workflow 恢复。移除读取器时中止并等待已接纳的读取结束。

-----

建议类型可在确认回执持久化后请求后续对话。原会话跟踪命令，直到带有命令标识的消息进入收件箱或对话记录。没有该标记的历史回执不会触发请求。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>Implementation internals — click to expand</summary>

会话日志保存完整建议快照。确认会先持久化稳定的命令标识，再调用领域处理器。领域服务将该标识与业务变更一同提交，因此重启后可以安全重试结果未知的命令。领域注销会停止接收新操作，并等待已接收操作结束后再释放处理器。

后续步骤审阅会追加另一条 `committing` 快照，`pendingReview.fromRevision` 指明其准确的前一版本。类型、标题、轮次和命令标识保持固定。此所有者操作要求可写的活跃根会话，并在确认审阅结果前完成持久化检查点。只有与该前一版本配对、替换内容完全相同的请求才能核实结果不确定的审阅。校验失败、输入过期或卸载均不启动依赖工作。可选标记保留旧记录的含义，因此投影检查点版本 1 仍然有效；旧检查点加后续事件的恢复结果与完整回放一致。早期严格读取器会拒绝包含新标记的记录。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [类型与 Cordis API](../../../docs/subsystems/true-north-business.zh.md)
- [应用组合](../true-north-app/README.zh.md)
- [物资服务](../true-north-inventory/README.zh.md)
- [原生物资页面](../true-north-inventory-ui/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

### 用户操作状态

#### 模型会看到什么

下次进入模型的请求会收到已记录的通知，以 `Business suggestion status after user actions. Only applied receipts confirm a business write. These are status facts; do not repeat the commands.` 开头，并包含已变化的建议和提交凭据。生成建议通过领域工具返回，不会重复生成状态通知。

#### Token 影响

首次请求不增加状态通知，后续开销随变化的建议和凭据字段增长，一条已记录通知会确认其中包含的版本。

#### KV Cache 影响

稳定工具定义保留可复用前缀，新增调用、结果和状态通知追加到历史末尾。

## 已知限制与待办工作

<a id="known-limitations-and-deferred-work"></a>

- 仅允许活跃主对话的直接工具创建建议。建议字段存储在对话中，因此仅限本地查看的恢复提示不得进入建议。领域服务必须提供持久化幂等能力，否则无法安全核实未知结果。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>Working context for maintainers — click to expand</summary>

无。

</details>
