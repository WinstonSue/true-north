---
description: "在本机探测 CodeNote，且仅通过兼容的正式协议适配器提交项目工作。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-codenote

[English](README.md) | 中文

## 概述

查看 CodeNote 是否运行，并使项目任务始终通过其持久操作服务提交。只有安装的适配器确认协议版本一、持久请求身份和持久变化游标后才能提交。本包不会直接向 T3 提交项目任务。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)

<a id="use-this-package"></a>
## 使用本包

在 Cordis profile 中挂载服务。描述文件路径为空时关闭本机发现；提供的路径必须为绝对路径。

```yaml
- name: '@deepseek-ai/dsh-true-north-codenote'
  config:
    descriptorPath: ''
    requestTimeoutMs: 30000
    maxDescriptorBytes: 65536
    maxToolPages: 16
    maxToolNames: 512
```

`probeTools` 读取明确选择的 CodeNote 描述文件，核查其进程和文件私密权限，并列出 loopback `/mcp/desktop` 端点的工具。它不返回 bearer token，也不调用项目或 Space 工具。描述文件 token 由 CodeNote 桌面进程共享，并非独立的应用身份。

`registerAdapter` 在连接别名下挂载正式协议适配器。`capabilities`、`submitProjectTask`、`getOperation`、`watchOperations` 和 `cancelOperation` 使用该别名；读取能力时需明确提供别名；注册和 Host 任务方法的默认别名为 `default`。适配器缺失或不兼容时，写操作以 `codenote/protocol-unavailable` 拒绝。适配器负责 wire 验证和授权，在应答前持久接纳，拒绝以已有请求身份提交不同输入，并从持久游标恢复观察。

自动化拥有者保存原始请求和外部操作引用。订阅结束不会取消项目任务；取消操作明确选择 CodeNote 是否应中断当前执行。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节 — 点击展开</summary>

每个连接别名拥有一个按 effect 管理的适配器。写操作先检查能力，并拒绝检查期间已被替换的适配器。现有本机 MCP 端点仅用于发现。Host 释放时中止活动请求，等待其结束后再释放依赖；适配器必须在信号中止后结束。

</details>

<a id="further-exploration"></a>
## 进一步探索

- [业务工作流](../true-north-workflow/README.zh.md)
- [MCP 客户端](../../mcp/mcp-client/README.zh.md)

<a id="model-experience"></a>
## 模型体验

无，本客户端不注册模型工具、提示词片段或 Session 事件。

#### KV 缓存影响

CodeNote 状态不改变模型请求前缀。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 所需的 CodeNote 协议尚未发布，因此本包不提供内置项目操作适配器。本机 MCP 探测成功不会开启项目提交。真实跨产品任务执行需要该正式协议及其授权配置。

<a id="dev-note"></a>
### 开发备注

无。
