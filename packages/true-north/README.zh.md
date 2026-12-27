---
description: "True North 产品组合、业务服务与 DSH 原生界面。"
kind: package-group
---

# True North

[English](README.md) | 中文

## 概述

True North 提供基于 DSH 原生外壳的个人事务界面。本组将产品配置、业务持久化和界面展示分开管理，每个业务包说明其数据和交互规则。

插件页面按面板可用宽度排版。空间充足时，成长列表在右侧展示选中记录的详情，资产页并排展示账户和账户流水。面板较窄时，这些内容改为上下排列。资料库保留文件夹导航，并限制正文预览的行长。

业务页用各自的强调色突出主操作、已开启的开关和选中项。蓝色表示执行中或未读，绿色表示完成，琥珀色提示待确认事项和冲突，红色提示失败、逾期或超支。

## 目录

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [开发备注](#dev-note)

-----

<a id="packages"></a>
## Packages

各包按产品配置和业务领域组织。

| Package | Role |
|---|---|
| [true-north-automation](true-north-automation/README.zh.md) | 事件规则、内部个人事务、业务问题与复查 |
| [true-north-automation-ui](true-north-automation-ui/README.zh.md) | 自动化中的原生规则、操作与连接页面 |
| [true-north-codenote](true-north-codenote/README.zh.md) | 通过正式 CodeNote 协议提交项目请求 |
| [true-north-notification-delivery](true-north-notification-delivery/README.zh.md) | 持久桌面、飞书与 Webhook 通知投递 |
| [true-north-app](true-north-app/README.zh.md) | 个人事务应用组合 |
| [true-north-client-core](true-north-client-core/README.zh.md) | 桌面与移动共用的无 UI 客户端逻辑、资源、状态、字典与时间线折叠 |
| [true-north-ui](true-north-ui/README.zh.md) | 产品品牌、内置目录与原生账号表单 |
| [true-north-notifications](true-north-notifications/README.zh.md) | 持久业务收件箱与资源级忽略 |
| [true-north-notifications-ui](true-north-notifications-ui/README.zh.md) | 原生收件箱与通知导航 |
| [true-north-resources](true-north-resources/README.zh.md) | 通过原生 MCP 资源工具读取当前业务记录 |
| [true-north-accounts](true-north-accounts/README.zh.md) | 本机账号元信息和明确读取的找回提示 |
| [true-north-expense](true-north-expense/README.zh.md) | 个人收支、预算与已审阅账单导入 |
| [true-north-expense-ui](true-north-expense-ui/README.zh.md) | 原生账本、预算概览与导入表单 |
| [true-north-expense-agent](true-north-expense-agent/README.zh.md) | 有界账本读取与仅生成建议的工具 |
| [true-north-inventory](true-north-inventory/README.zh.md) | 库存事务和持久化重试凭据 |
| [true-north-inventory-ui](true-north-inventory-ui/README.zh.md) | 原生物资、位置和流水视图 |
| [true-north-business](true-north-business/README.zh.md) | 持久化建议与明确确认的领域命令 |
| [true-north-workflow](true-north-workflow/README.zh.md) | 已发布的业务图、精确确认和补偿 |
| [true-north-workflow-ui](true-north-workflow-ui/README.zh.md) | 原生步骤与画布编辑、运行记录和审阅决策 |
| [true-north-workflow-agent](true-north-workflow-agent/README.zh.md) | 使用当前对话建议草拟供人工审阅的一次性工作流 |
| [true-north-workflow-assist](true-north-workflow-assist/README.zh.md) | 绑定工单的冲突证据读取与仅生成建议的排查 |
| [true-north-expense-workflow](true-north-expense-workflow/README.zh.md) | 账本记账与按版本校验的工作流逆向操作 |
| [true-north-business-ui](true-north-business-ui/README.zh.md) | 对话卡片与共享审阅侧栏 |
| [true-north-inventory-agent](true-north-inventory-agent/README.zh.md) | 有界库存读取与仅生成建议的工具 |
| [true-north-inventory-workflow](true-north-inventory-workflow/README.zh.md) | 库存工作流动作与按归属校验的冲销流水 |
| [true-north-growth](true-north-growth/README.zh.md) | 目标、任务、待办、习惯与提醒 |
| [true-north-growth-ui](true-north-growth-ui/README.zh.md) | 事务管理、日历、计时器与原脑图画布 |
| [true-north-growth-agent](true-north-growth-agent/README.zh.md) | 成长查询与拆解建议 |
| [true-north-growth-workflow](true-north-growth-workflow/README.zh.md) | 成长事件、确认动作与工作流关联 |
| [true-north-library](true-north-library/README.zh.md) | 收藏、本地 Markdown 文稿与离线图片 |
| [true-north-library-ui](true-north-library-ui/README.zh.md) | 收藏夹、文稿与关联记录 |
| [true-north-library-agent](true-north-library-agent/README.zh.md) | 资料查询与整理建议 |
| [true-north-library-workflow](true-north-library-workflow/README.zh.md) | 资料事件与确认后的工作流动作 |
| [true-north-library-capture-ui](true-north-library-capture-ui/README.zh.md) | 当前标签页收藏与已注册文章采集规则 |
| [true-north-travel](true-north-travel/README.zh.md) | 行程、交通段、活动、购买项与准备动作 |
| [true-north-travel-ui](true-north-travel-ui/README.zh.md) | 行程规划、关联记录与审阅后的工作流发起 |
| [true-north-travel-agent](true-north-travel-agent/README.zh.md) | 行程查询与规划建议 |
| [true-north-travel-workflow](true-north-travel-workflow/README.zh.md) | 行程事件与跨领域工作流动作 |

<a id="related-documentation"></a>
## Related documentation

- [桌面应用](../../apps/desktop/README.zh.md) — 原生桌面载体
- [DSH 架构](../../docs/architecture.zh.md) — 插件和配置组合
- [账号目录](../../docs/subsystems/true-north-accounts.zh.md)、[业务建议](../../docs/subsystems/true-north-business.zh.md)、[账本](../../docs/subsystems/true-north-expense.zh.md)、[库存](../../docs/subsystems/true-north-inventory.zh.md)与[业务工作流](../../docs/subsystems/true-north-workflow.zh.md) — 与源码一致的类型及生成的 Cordis API

- [业务自动化](../../docs/subsystems/true-north-automation.zh.md) — 持久规则、项目操作与通知投递

- [客户端导航类型](../../docs/subsystems/true-north-client.zh.md) — 内置目录项与返回控件

<a id="dev-note"></a>
## 开发备注

无。
