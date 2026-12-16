---
description: "知止桌面体验、数据恢复、架构和发布验证的待评估事项。"
---

# 知止产品路线图

[English](product-roadmap.md) | 中文

这份路线图记录产品与架构评审的后续事项。优先级、实施范围和目标版本待讨论。

## 目录

- [桌面体验](#roadmap-desktop)
- [数据恢复与可靠性](#roadmap-data)
- [架构与兼容性](#roadmap-architecture)
- [工程维护与发布验证](#roadmap-engineering)

<a id="roadmap-desktop"></a>

## 桌面体验

- **审批偏好与撤销。** 在低风险建议的快捷确认基础上，增加用户主动开启的「总是允许此类」偏好。明确适用的操作和执行后的撤销条件。[业务建议](subsystems/true-north-business.zh.md)
- **CodeNote 接入。** 评估生产环境的 CodeNote 适配器，让用户能将编码任务交给 T3 或其他受支持的编码服务并跟踪进度。[CodeNote 协议](../packages/true-north/true-north-codenote/README.zh.md)
- **桌面视觉验收。** 在 Electron 的浅色和深色主题、窄窗口和宽窗口下，检查「数据与备份」、带快捷操作的建议卡片和已拆分的业务页面。

<a id="roadmap-data"></a>

## 数据恢复与可靠性

- **备份恢复与迁移。** 在「数据与备份」的受管本地备份基础上，增加从备份恢复和导出至用户自选目录的入口。评估同时包含会话 JSONL、提供商凭据和账号密钥的换机加密迁移包。[备份设置](../packages/true-north/true-north-ui/src/client/DataBackupSettings.tsx)
- **由系统保管凭据。** 评估用系统钥匙串或 Electron `safeStorage` 保管账号找回提示的加密密钥与提供商凭据。明确现有 `.accounts.key` 和 `.credentials.yaml` 的迁移方式，以及换机时的数据恢复方式。[账号数据](subsystems/true-north-accounts.zh.md)
- **跨领域引用与启动容错。** 明确删除行程、收支或成长记录后，何时清理跨领域引用，何时标记为失效。覆盖工作流、通知与静音规则。评估工作流和自动化启动时如何隔离并报告损坏的历史记录，同时继续加载有效记录。
- **统一 SQLite 驱动。** 评估将剩余依赖 TypeORM 和 `sqlite3` 的存储迁至 `node:sqlite`。验证与现有业务数据库和账号数据库的兼容性，保留事务和迁移行为。

<a id="roadmap-architecture"></a>

## 架构与兼容性

- **工作流与自动化整合。** 评估共用调度器、简化业务动作执行器，以及撤销最近一次符合条件的操作。改动运行时前，明确已发布工作流、画布编辑、补偿、修订冲突、冲突工单和辅助会话的去留。为现有数据和配置明确迁移方式与升级指引。[工作流](subsystems/true-north-workflow.zh.md)、[自动化](subsystems/true-north-automation.zh.md)
- **业务包合并。** 评估将现有 37 个包按领域合并为约 12–15 个包，通过 Host、Client 入口与 agent、工作流子路径组织导出。确定包的划分之前，梳理公开导入路径、工作区依赖及其迁移方式。[业务模块](../packages/true-north/README.zh.md)
- **由插件声明会话事件。** 评估让插件声明 `business/proposal` 和 `workflow/conflict-assistance`，以替代上游 Session 核心中的已知事件名单条目。保留对现有会话日志的校验和读取能力。[会话格式](session-format-status.zh.md)

<a id="roadmap-engineering"></a>

## 工程维护与发布验证

- **结构化错误。** 对需要稳定错误码的预期业务失败使用 `HarnessError`，保留远程错误映射和可操作的提示。
- **组件维护。** 从库存开始评估剩余的大型业务组件，在编辑、状态管理或展示职责可独立时拆分。
- **评审与 CI。** 为本轮设计评审改动创建 PR，合入前核对跨平台 CI 和 `test:coverage` 检查。[测试](testing.zh.md)
