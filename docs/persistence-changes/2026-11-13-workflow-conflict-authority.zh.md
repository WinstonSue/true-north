---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-13-workflow-conflict-authority

[English](2026-11-13-workflow-conflict-authority.md) | 中文

## 概述

在原生 Session 中加入必读、不可变的工作流冲突权限记录，以及被动的排查请求来源信息。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-13-workflow-conflict-authority
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-13-true-north-business"
    after: "132653753111785d97b2e081c4da4701f4b9e6b70275e4cd4c1536683a5b9182"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-13-true-north-business"
    after: "e70b6199e3df0bb6b0b1840628915132f8ed5c266dbc4e734dbfedd112af3d35"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-13-true-north-business"
    after: "bc1ba86b36818c4c117a4900a6eecedbfa4116b203e3d0fdacff53c09fc7473d"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-13-true-north-business"
    after: "4b0270d5944694faf967119e6f7cb9bfc9f6c4fa09d5e5083b62900e9b340e75"
    decision: same-version
  - root: "event:workflow/conflict-assistance"
    previous: null
    after: "182f3408a82dd2df5bdb319769779f2a6d046f5da713952fb07ea02eba005024"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有 Session 的事件定义保持不变，仍可读取。新的排查 Session 在发起请求前记录独立的 workflow/conflict-assistance 事件，其载荷版本为 1。该事件必须读取，不能忽略：不认识此标签的旧读取器会拒绝该 Session，避免在缺少工具限制时恢复会话。当前读取器识别此标签；排查投影校验载荷，仅在存活的根 Session 中通过自身且无歧义的绑定授予权限。继承的历史与子代理历史保留限制，但不授予权限。新的消息来源种类仅提供被动归属和重复请求识别，不能授予工单权限。未知的可选来源信息不改变消息内容或执行。已有事件判别标签、写入版本及冻结的历史模式均未改写。

<a id="verification"></a>
## 验证

针对原生排查、Workflow 运行时及 TypeScript SDK 投影的检查共通过 3 个文件的 34 项测试。源码 Loader 测试在两个独立进程中通过 seed/read，恢复相同绑定；重试未发起新的模型请求，工单仍未解决。配对的 Python 原始协议投影文件通过 4 项测试。SDK 预期数据包含必读绑定事件及普通助手回复；原生模型历史测试确认诊断敏感字段被移除。

<a id="dev-note"></a>
## 开发备注

无。
