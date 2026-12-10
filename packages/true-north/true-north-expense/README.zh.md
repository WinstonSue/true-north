---
description: "管理个人收支和分类预算，按币种分别汇总。导入前先预览支付宝或微信的 CSV、XLSX 账单，再选择记录。退款和转账必须明确核对分类。已确认命令的重试回执会跨重启保留。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-expense

[English](README.md) | 中文

## 概述

管理个人收支和分类预算，按币种分别汇总。导入前先预览支付宝或微信的 CSV、XLSX 账单，再选择记录。退款和转账必须明确核对分类。已确认命令的重试回执会跨重启保留。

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

True North bundle 使用独立数据目录中的绝对 `databasePath` 挂载账本。原生表单和确认适配器以一个稳定命令标识提交已核对的精确输入。重放会返回原始已提交回执；同一标识下变更输入会被拒绝。[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-true-north-expense)说明导入限制和预览有效期设置。

已知分类必须与账目的收支类型一致；预算使用支出分类。仍可使用自定义分类名。这些规则由账本执行器执行，也适用于已确认的建议。

共享收件箱可用时，启动会同步当前选中的月度账单。上海时区每月最后一天从 00:00 起选择当月，其他日期选择上月。来源每 `statementIntervalMs` 检查月度变化（默认 3600000 毫秒），对已提交的记账、导入、删除及币种变更按 `statementDebounceMs` 合并刷新（默认 50 毫秒），并在 `notificationRetryDelayMs` 后重试原样未确认投递（默认 1000 毫秒）。每个月对应一个来源标识，更新后仍保留已读及静音状态。各币种独立汇总，包括未知币种，空月份也生成账单。目标仅打开现有 Expense 页面，不创建账单业务实体或 Workflow 事件。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

一个服务拥有 SQLite 并串行执行读取和修改。每次事务共同提交收支记录、重试回执和不可变账目事件。事件保存失败会回滚收支变更。待投递的记账、更新和删除事实在重启后保留原标识与顺序；消费方仅在持久接收后确认投递。导入的来源交易标识在删除后仍被保留。解析出的金额和日期由服务器持有；审阅只可变更分类。筛选用于选择收支汇总，每项预算仍统计完整分类、币种和日历窗口内的支出。未知币种单独保留，所有操作均不换算金额。

SQLite 第二代结构向第一代账本原子添加事件待投递表，保留已有记录和回执，不重建历史事件。旧读取方拒绝更新后的结构。[工作流适配器](../true-north-expense-workflow/README.zh.md)负责事件投递和工作流来源关系。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [类型与 Cordis API](../../../docs/subsystems/true-north-expense.zh.md)
- [应用组合](../true-north-app/README.zh.md)
- [业务确认](../true-north-business/README.zh.md)
- [记账工具](../true-north-expense-agent/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

无，因为本包不注册 Agent 工具、提示、Skill 或 Session 事件。

#### KV Cache 影响

无。

## 已知限制与待办工作

<a id="known-limitations-and-deferred-work"></a>

- 账本创建全新数据库，不导入旧 True North 数据库。账单预览是临时数据；已提交导入回执和重复交易标识会持久保存。本服务尚未注册定期账单通知和业务 Workflow 贡献。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
