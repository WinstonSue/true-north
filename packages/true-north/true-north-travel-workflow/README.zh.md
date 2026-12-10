---
description: "通过原生 Workflow 提供出行资源和已审阅命令，支持持久事件交付及版本检查的完成逆操作。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-travel-workflow

[English](README.md) | 中文

## 概述

通过原生 Workflow 提供出行资源和已审阅命令，支持持久事件交付及版本检查的完成逆操作。

## 目录

- [使用本包](#use-this-package)
- [了解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

与 Travel 和 Business Workflow 一同挂载。`retryDelayMs` 默认为交付失败后等待 1000 毫秒再重试。`timeZone` 默认为 `Asia/Shanghai`，只在生成账目输入时解析采购本地时间；不存在的本地时间会被拒绝。关联可选择行程或其交通段、活动、采购和动作。

创建可通过已审阅的行程删除补偿；记录外部链接可通过清除链接补偿。外部完成需要恰好关联的待办 URI 和已审阅动作版本。其逆操作只在受影响目标版本仍匹配时恢复保存的状态。

原生出行页面选择匹配的已发布图，保存资源关联后，再请求派发或记账。每个请求使用不可变来源快照及稳定版本键，不直接创建下游记录。派发和记账模板读取该请求的精确版本，创建 Growth 待办或 Expense 账目，只记录返回的资源回执。补偿先清除本命令拥有的关联，再撤销下游创建；中途版本发生变化时会明确停止补偿。

派发模板还会为新建 Growth 待办安装固定版本的完成回写工作流。原生关联回执归属于此执行计划和节点。完成该待办会自动运行 Travel 完成图；补偿只撤销派发图拥有的关联版本。用户替换关联后，回滚会在移除链接或下游记录前停止。

-----

<a id="understand-the-implementation"></a>
## 了解实现

<details>
<summary>实现细节——点击展开</summary>

Travel 原子发件箱是 Travel 事件的唯一生产方。交付器从已持久化的事件资源派生绑定元数据，在重试中保留事件标识、来源版本、发生时刻及原生命令因果关系。只有 Workflow 持久接收事件后才确认事实交付。重试确认时，先前已接收的投影保持不可变；业务字段不同仍然报错。所有者按具体出行记录到所属行程的顺序排列。

移除时停止新交付，等待已接纳的确认完成，再释放提供方。交付失败会保留待交付事实并通过原生日志报告，重复唤醒会合并。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [出行数据](../true-north-travel/README.zh.md)
- [业务 Workflow](../true-north-workflow/README.zh.md)
- [原生出行页面](../true-north-travel-ui/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

无，因为本插件不注册 Agent 工具、提示词、Skill 或 Session 事件。

#### KV Cache 影响

无。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 派发与记账请求是人工启动事实，交付后没有取消逆操作。下游图撤销由回执拥有的效果，同时保留原始事实。请求命令可以直接调用；已发布补偿图使用它们的事件作为起点。
- 完成回写只使用精确关联的 Growth 待办和当前审阅的 Travel 版本。存在歧义的关联会被拒绝。其他命令创建的已有链接或完成效果不会变成本次补偿拥有的效果。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

[恢复测试夹具](tests/fixtures/recovery-process.ts)通过源码和构建产物 Loader 运行。它在关联或 Travel 完成操作已提交、原生命令尝试仍在运行时退出，再检查精确回执重放及补偿中的显式版本审阅。

</details>
