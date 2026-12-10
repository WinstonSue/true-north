---
kind: upgrade-guide
description: 知止桌面发行版使用独立 profile 和数据目录，替代原桌面宿主及原生 Agent 适配层。
---

# 知止桌面发行版

[English](guide.md) | 中文

## 变更

桌面使用保留的 `desktop` profile 和知止产品配置。请使用 DSH 模型设置；原 Codex、Claude Code 和 Cursor 运行时设置不再使用。

正式桌面数据位于系统应用数据目录下的 `TrueNorthDSH`，Harness 数据位于其中的 `harness`。开发版使用隔离的启动器目录。原知止和官方 DSH 数据保留原样，不会导入。上游更新及强制更新策略已禁用。安装包默认使用 `true-north-*` 文件名和 `app.truenorth.desktop` 标识。登录后请通过 Dock 返回。

物资建议必须经过确认才改变库存。结果未知时保留持久命令标识。会话包含必读的 `business/proposal` Session 事件；不支持的读取器会拒绝读取。

记账使用按币种分别统计的新账本。支付宝和微信账单导入先预览记录，退款和转账要求核对分类。AI 建议必须明确币种。重启后重试已提交导入会复用回执，无需原始预览。

账本第二代结构原子升级第一代，保留记录和回执，并添加持久账目事件投递。旧程序拒绝此数据库。表单、审阅后的导入与 Workflow 动作在中断投递后复用同一事件标识。

关联提供方注册可搜索的资源类型，并检查启用目标是否可用。请使用原生选择器。自定义客户端保留请求标识，以获取原子的 `associateReviewed` 结果及匹配的 `associationReceipt` 读取结果。修改选择需要另一个标识，读取不会重试写入。

业务 Workflow 的存储独立于 Agent 编排。已发布的图保留能力元数据；原生确认在重启后保留精确输入和重试标识。补偿需要明确批准，遇到资源版本冲突时暂停。一次性组合队列中的写命令必须先注册逆向命令，才能保存草稿。

工作流第六代结构升级第一至五代，保留运行和回执，并添加唯一的定时来源。请关闭应用后备份 `workflow.sqlite`；旧程序拒绝此数据库。`WorkflowPlan.origin` 新增 `schedule`。“自动化”合并工作流与定时任务，替代工作流插件卡片。计划固定绑定以“按时间启动”开始的发布版本。Schedule 第三代领域读取第一、二代，在修改时写入第三代，旧读取器拒绝新数据。客户端必须区分提示词与注册执行器任务及历史；执行器回执定位工作流运行，无需会话目标。

自定义 Library 客户端必须读取 `document().contentHash`，并将它与记录版本一同传给 `documentImages()`。Markdown 变化后需要重新打开文稿。

执行中的建议可以在明确、经领域校验的后续阶段审阅后记录 `pendingReview`。自定义客户端通过 `reviewPending` 提交；原领域命令标识保持不变。不支持该字段的建议读取器会拒绝读取。

Growth 需要 Session 投影。`growth.create-todo` 与 `growth.decompose-item` 的确认支持另行审阅工作流关联。可选 bundle 需要另行安装。删除重复模板会保留当前未完成待办。

自定义配置需要挂载两项[冲突策略](../../../../packages/true-north/true-north-workflow-assist/README.zh.md)。会话包含必读的 `workflow/conflict-assistance` 事件，不支持的读取器会拒绝读取。

## 迁移

1. 保留旧记录，切勿复用原数据库目录。
2. 执行 `pnpm install` 后通过 `pnpm dev` 启动桌面。
3. 在设置中配置模型提供方。原 Agent 设置不会填入这些字段。
4. 检查侧栏显示知止品牌、账号目录为空，并确认旧数据保持原样。
