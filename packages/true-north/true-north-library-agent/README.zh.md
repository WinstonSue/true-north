---
description: "分页读取有大小限制的书签与文稿元数据，并提出可供用户编辑和确认的书签建议，实际写入由原生确认服务执行。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-library-agent

[English](README.md) | 中文

## 概述

分页读取有大小限制的书签与文稿元数据，并提出可供用户编辑和确认的书签建议，实际写入由原生确认服务执行。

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

将此插件与 Library、工具及业务确认服务一同挂载。`maxResults` 默认为 50，`maxOutputBytes` 为 16384。选择文件夹前先读取其标识。完整 JSON 响应、被省略记录的标识和续页信息共同受输出限额约束。

[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-true-north-library-agent)定义可用限额。原生确认页面允许用户在执行一个持久化命令前编辑标题、网址、笔记、标签与文件夹。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节 — 点击展开</summary>

工具读取已提交元数据，或向当前 Session 追加不可变建议。建议本身不授予写入权限。已注册的确认执行器验证审阅字段，向 Library 传入稳定命令标识，并转换写入凭据。卸载会移除工具和建议类型执行器。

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

### 工具与结果

#### 模型看到什么

生成的[工具目录](../../../docs/tool-catalog.zh.md#deepseek-aidsh-true-north-library-agent)定义 `read_library` 与 `suggest_bookmark`。读取只返回有大小限制的元数据。建议返回 `suggestionId` 和 `state: awaiting_confirmation`，实际书签只有经人工确认后才写入。

#### Token 影响

两个稳定工具定义加入请求；有大小限制的读取结果、建议及确认状态会保留在历史中，直到压缩。

#### KV Cache 影响

工具定义保持稳定前缀，调用、结果与用户决定追加到历史中。

## 已知限制与待办工作

<a id="known-limitations-and-deferred-work"></a>

- 建议只创建书签。工具不采集浏览器页面、不修改文件夹，也不返回文稿正文或本地文件路径。
- 超限元数据会被省略并列出明确标识，调用方须继续分页并检查省略信息。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
