---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-13-true-north-business

[English](2026-11-13-true-north-business.md) | 中文

## 概述

新增必须读取的 business/proposal 会话快照，以及明确确认领域命令后记录的业务状态通知。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-13-true-north-business
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-10-27-retry-control-input"
    after: "2dbec470e50cca5a19f8cbe1a33dd208161b996f84d1dbf37b0fd2a06d63433c"
    decision: same-version
  - root: "event:business/proposal"
    previous: null
    after: "8be69095c56d2634449e82b6bd41e8fa63a7520a5cea8223810e96290b6b1f20"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-10-27-retry-control-input"
    after: "34632114fba3f0c807570ff90bd9958ff653330e53e8e457093ce3948b3b2bf0"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-10-27-retry-control-input"
    after: "f1b9ec2a9321677dc00ded21baec5c2ce3323dfc00583a117914f72a477ddfa1"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-10-27-retry-control-input"
    after: "2af5000c7085fdceb6f1b6fac8bc52ba79143fd6d1f224a15781b88c8f6f395f"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有会话事件的字段和含义保持不变。新读取器可以读取没有业务建议的旧日志。旧读取器会拒绝未知且必须读取的 business/proposal 事件，避免静默省略确认历史。true-north-business 消息来源只会在同一会话已有建议事件之后产生，因此外层必须读取事件的判别值也会阻止旧读取器在缺失决策时解释相关通知。带版本的建议校验在持久化转换无效时会停用后续确认。现有的必须读取事件拒绝机制能够防止不安全解释，因此写入格式版本保持不变。

<a id="verification"></a>
## 验证

node node_modules/vitest/vitest.mjs run packages/true-north/true-north-business/tests packages/true-north/true-north-inventory-agent/tests packages/true-north/true-north-business-ui/tests：16 个测试通过。测试覆盖真实 AgentLoop 与 JSONL 建议恢复、执行前的持久化确认、相同命令标识下的未知结果重试、可编辑且无写入的冲突、只读拒绝、卸载排空、SQLite 物资确认，以及只记录一次的凭据通知。真实 Web 应用场景已通过，覆盖两条独立建议、编辑后确认、忽略，以及页面重载后不新增库存流水。

<a id="dev-note"></a>
## 开发备注

无。
