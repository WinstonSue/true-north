---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-22-growth-followup

[English](2026-12-22-growth-followup.md) | 中文

## 概述

为成长自动拆解消息记录已确认的命令标识。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-22-growth-followup
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-12-01-automation-input"
    after: "dedb25d033082f464e9354dfb6a49168c4770e42d99e6181a80a26fd8c73fdb8"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-12-01-automation-input"
    after: "a748a0d268a396eec314ecd43171ca1b2a2837b0dab3443e8c60eccaf1e5815b"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-12-01-automation-input"
    after: "735c1addc59df1ff03aee5762176e51bdd6742a7fabf9720a939f78b91a82a60"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-12-01-automation-input"
    after: "2b8b86ed3ce8ca884dc38f9d1c75206c14c02f75025dabbc28174660ca9e0638"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

沿用已有通知格式，读取方无需识别新来源即可呈现正文。旧确认记录没有后续请求标记，重放不会额外触发拆解。

<a id="verification"></a>
## 验证

成长 Agent 的 20 项测试通过，覆盖直接创建任务后的拆解对象和重复确认目标。

<a id="dev-note"></a>
## 开发备注

无。
