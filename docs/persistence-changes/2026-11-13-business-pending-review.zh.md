---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-13-business-pending-review

[English](2026-11-13-business-pending-review.md) | 中文

## 概述

为执行中的业务建议添加明确的后续阶段审阅标记，同时保留原领域命令标识。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-13-business-pending-review
baseline: false
changes:
  - root: "event:business/proposal"
    previous: "2026-11-13-true-north-business"
    after: "4c69325f8abf99c882b0a11899c75ecfbc346a73a4a2e6814d2f40834efe21fc"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

新读取器按原转换规则接受不含 pendingReview 的历史建议和检查点。带标记的 committing 到 committing 转换要求确切的前一版本，并保留 kind、标题、turn 和命令标识。只有明确注册的领域校验钩子可以授权替换输入，重放不执行领域操作。已有的严格建议校验器会拒绝新增 pendingReview 字段，其投影停用后续确认，不丢弃或截断记录。缺少该可选检查点字段时历史含义保持不变：旧第一版检查点加后续事件的恢复结果与完整重放一致；不兼容检查点则从头重建。必读的 business/proposal 事件和写入格式版本保持不变。

<a id="verification"></a>
## 验证

node node_modules/vitest/vitest.mjs run packages/true-north/true-north-business/tests/business.spec.ts packages/true-north/true-north-business-ui/tests/review.client.spec.tsx：所属定向检查通过两个文件的 25 项测试（Host 16 项、Client 9 项）。原生 Session 测试覆盖审阅 CAS、持久化失败后的精确重试、生命周期排空、严格旧读取器拒绝、无效转换拒绝及旧检查点加后续事件等价性。客户端测试保留未知的审阅提交，并阻止使用已被替代的输入确认。

TypeScript 业务建议投影测试及 Python 的 test_cot_translation_projection.py 业务用例分别通过两项检查。新增的所属本地预期采用所属 Growth 恢复录制会话中的五份建议载荷；TypeScript 直接校对这一对应关系及 Python 预期。两种 SDK 在原始事件和通知中保留 pendingReview、原命令标识和最终结果，并保持助手回复不变。所属场景的源码录制与无密钥回放也均通过独立 SQLite oracle。

<a id="dev-note"></a>
## 开发备注

无。
