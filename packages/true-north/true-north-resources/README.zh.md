---
description: "通过原生 MCP 资源工具读取当前的成长、账本、库存、书签和旅行资源。使用有界分页发现记录，将当前版本与工作流记录的证据分开保留。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-resources

[English](README.md) | 中文

## 概述

读取当前的成长、账本、库存、书签和旅行资源，不改变业务记录或工作流工单。通过原生 MCP 资源工具，使用有界分页发现资源和 URI 模板。资源的当前版本与工作流冲突记录的证据分开保留。记录缺失、领域插件不可用和完整读取超限具有不同的失败结果。

## 目录

- [使用本包](#use-this-package)
- [了解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

将本插件与原生 MCP 资源服务及可用的 Growth、Expense、Inventory、Library 或 Travel 服务一起挂载。在 `list_mcp_resources`、`list_mcp_resource_templates` 和 `read_mcp_resource` 中使用固定服务名 `true-north`。持续传入 `nextCursor`，直到响应不再包含它。每个发现响应列出不可用的领域，并明确标识因输出预算而省略的记录。Accounts 不提供资源。

读取已发现的 URI，获取当前完整 JSON 记录。删除后返回 `RESOURCE_NOT_FOUND`；领域缺失或已卸载时返回 `RESOURCE_PROVIDER_UNAVAILABLE`。完整读取超限时返回 `RESOURCE_OUTPUT_TOO_LARGE`，用户可到对应领域页面查看该记录。资源读取不会确认建议、执行命令、解决冲突或创建业务回执。

`pageSize` 限制每个发现页面考虑的记录数，包括省略项，默认值为 50。`maxOutputBytes` 限制包含原生 MCP 来源说明的完整模型文本，默认值为 16384 个 UTF-8 字节。发现结果按 URI 排序。每次继续分页都会读取当前数据，因此集合变化可能改变后续页面；需要完整的最新列表时，应重新开始发现。

-----

<a id="understand-the-implementation"></a>
## 了解实现

<details>
<summary>实现细节——点击展开</summary>

业务包拥有领域适配器和原有 URI 规则。通用 MCP 服务提供工具定义、按作用域查找提供方和会话结果日志。适配器使用领域已提交状态的读取 API，并序列化完整 JSON 值。可编辑记录携带其真实版本；不可变库存流水保留稳定标识及变动前后数量。本包不持有数据库或 Agent 运行时。

每个可选领域注入拥有一代读取器。移除时停止接纳、取消该代读取，并等待已接纳读取结束后再释放领域服务。移除资源插件时，先取消并等待所有读取结束，再释放 MCP 注册。调用方取消不会让尚未结束的数据库操作被提前释放。发现请求失败时，也会等待该请求已接纳的全部读取结束。活跃领域的失败保持可见，意外失败通过 `RESOURCE_READ_FAILED` 保留原因。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [原生 MCP 资源](../../mcp/mcp-resources/README.zh.md)
- [冲突排查](../true-north-workflow-assist/README.zh.md)
- [应用组合](../true-north-app/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

通过原生 MCP 资源服务间接影响模型；该服务公布固定服务器名称，并通过已有资源工具记录有界 JSON 响应、省略项和续页游标。

#### KV Cache 影响

原生 MCP 资源服务在已有提示词区域公布可用服务名。只有模型调用资源工具时，资源内容才会进入模型历史。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 本包提供原有资源集合，不提供文稿正文、任意本地文件、账户记录或独立 Agent 运行状态接口。
- 资源响应是领域当前值的读取，不是跨资源及旧工作流工单的事务。人工决策执行器仍负责最终版本校验。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
