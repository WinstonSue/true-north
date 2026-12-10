---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-01-automation-input

[English](2026-12-01-automation-input.md) | 中文

## 概述

为持久助手输入增加自动化来源，记录所属操作、规则和输入尝试。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-01-automation-input
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-13-workflow-conflict-authority"
    after: "3ae1cb7283bbe74769d665c9a3cace9013f15f825fa6ad83b147d6f7d4e130ad"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-13-workflow-conflict-authority"
    after: "a6cd973201d6a4a59249ef4536337df6a08124c022ebb013b4fe768bb67f63f3"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-13-workflow-conflict-authority"
    after: "dc47b8c6b2fd0109c62edbf494b6f22d249a69ee162079a1080b141a33a0b376"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-13-workflow-conflict-authority"
    after: "04e5d4a4fe1042348b51644082de70dd60ae92938a8cfc8d6b20610f53484ce7"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

Session 格式保持 V4。已有来源分支及其数据保持有效，新读者继续接受旧数据。旧 V4 读者保留未知的生产方来源名称及 JSON 元数据；自动化输入继续使用已有用户消息字段，不能解释为用户业务确认。未加载此生产方时，不存在自动化执行器或结果提交权限。新增投影仅向匹配的自动化输入和当前尝试授予结果权限，未知来源不能继承权限。

<a id="verification"></a>
## 验证

真实内置 AgentLoop 助手测试通过（2 项），覆盖稳定输入身份和一轮结束但未提交结构化结果。原生 V4 JSONL 来源接纳测试通过（32 项），覆盖读写、明文和 Zstd，并保留外部生产方来源。真实 Loader 自动化组合测试在源码及构建库模式通过（2 项），覆盖账本写入前确认及精确重试。

<a id="dev-note"></a>
## 开发备注

无。
