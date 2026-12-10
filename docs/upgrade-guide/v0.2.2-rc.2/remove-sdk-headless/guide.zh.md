---
kind: upgrade-guide
description: 桌面发行移除 Harness SDK 与 headless 应用。
---

# SDK 与 headless 退役

[English](guide.md) | 中文

## 变更

TypeScript 与 Python Harness SDK、其 JSON-RPC 服务器、Python runtime wheel 和可执行程序，以及 `headless`、`sdk`、`sdk-minimal` profile 已移除。`subagent-dsh-sdk` 提供方也已移除。这些入口会报告退役错误，不会打开替代 profile。选择退役 bundle 的自定义 profile 也会在应用启动前失败。

移除的 npm 包为 `@deepseek-ai/dsh-sdk-client`、`@deepseek-ai/dsh-sdk-jsonrpc-server`、`@deepseek-ai/dsh-sdk-protocol`、`@deepseek-ai/dsh-headless`、`@deepseek-ai/dsh-sdk-app`、`@deepseek-ai/dsh-sdk-minimal` 和 `@deepseek-ai/dsh-subagent-dsh-sdk`。Python 发行包 `deepseek-harness-sdk` 与 `deepseek-harness-runtime-bin` 同时退役。自定义配置需移除 `headless-startup`、`headless-runner`、`sdk-app-startup` 和 `sdk-jsonrpc-server` 行；SDK 专属的 `DSH_MAX_TOKENS_AS_SUCCESS` 以及 headless 任务和输出选项随入口一起退役。

Desktop、ACP、插件管理，以及 Codex、Claude Code 和 ACP 子智能体提供方继续可用。桌面继续内置 Python 和 Office 运行时。业务数据库与 Session 格式不变；已有 profile、patch 和 Session 数据仍保留在磁盘。

## 迁移

1. 从桌面应用发起任务。移除对退役 profile 的调用，并从集成中移除 Harness SDK 依赖。需要自动化的集成必须显式实现受支持的 ACP 协议；退役 SDK 协议没有兼容端点。
2. 通过 `dsh plugin --profile <name>` 检查或移除旧 profile 的插件。退役 profile 不会自动转换为 ACP 或桌面 profile，其数据不会被导入或删除。
3. 从自定义配置中移除 `subagent-dsh-sdk`。新任务使用桌面现有的委派提供方。不要移除第三方提供方 SDK 或桌面 Python 运行时。
4. 确认桌面任务执行和 Session 恢复正常，并确认旧 SDK/headless 调用报告退役错误且不重写其 profile。
