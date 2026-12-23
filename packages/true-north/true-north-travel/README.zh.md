---
description: "通过已审阅版本和持久化重试凭据组织行程、交通段、活动、采购及准备动作。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-travel

[English](README.md) | 中文

## 概述

组织行程、交通段、活动、采购及准备动作。相对动作依据当地行程时刻计算，并支持跨日偏移。已审阅版本保护编辑与完成效果的逆向恢复；原样重试命令保留原凭据。跨域派发与记账请求会持续保存，直到 Workflow 消费方确认接收。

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

从下列入口导入请求标识函数 `actionDispatchKey` 和 `purchasePostingKey`（`@deepseek-ai/dsh-true-north-travel/keys`）。

通过绝对路径 `databasePath` 将服务挂载到独立产品数据目录。`maxTripComponents` 限制交通段、活动、采购和动作的合计数量；`eventBatchSize` 限制每批交付数量。服务创建自己的全新 SQLite 模式，并拒绝未知代次。

调用 `execute` 时传入明确命令和稳定命令标识。数据变更与成功重试凭据一同提交。相同标识搭配不同输入会被拒绝。每次更新、创建子记录和删除都携带用户审阅过的资源或行程版本。调用方请用户确认删除前，可通过 `deletePreview` 查看依赖记录和外部资源链接数量。

行程日期与时刻保留书写的当地日历值，并拒绝时区偏移。新行程草稿中的采购付款状态保持为预估；请求 CNY 记账前，用户必须明确将采购标记为已付款。准备模板只添加缺失动作，不重复创建已有模板标识。编辑模板动作时保留其采购所属的活动或交通段，拒绝无关的多重关联。完成动作可更新选定活动、交通段或采购状态；恢复时检查保存的目标版本，拒绝覆盖期间发生的编辑。

派发与记账请求保留不可变来源快照及稳定的版本身份。记录外部链接需要已审阅的 Travel 版本。外部完成必须指定恰好链接的资源。移除 Travel 聚合不会删除外部待办或账目。

命令发现已有链接或已完成动作时，不记录新的效果归属。已应用回执的精确重试保留原始归属，因此下游补偿不能清除无关的先前效果。

-----

<a id="understand-the-implementation"></a>
## 了解实现

<details>
<summary>实现细节——点击展开</summary>

一个服务实例串行执行短 SQLite 事务。每个行程是经过校验的聚合，其子资源独立计版本。聚合、凭据和不可变发件箱事实原子提交。变更观察方只接收已提交快照。消费方持久接收事实后才确认交付；恢复时保留原标识。移除插件时停止接纳新调用并关闭观察流，等待已接纳操作结束，再关闭数据库。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [业务确认](../true-north-business/README.zh.md)
- [业务 Workflow](../true-north-workflow/README.zh.md)
- [应用组合](../true-north-app/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

无，因为本包不注册 Agent 工具、提示词、Skill 或 Session 事件。

#### KV Cache 影响

无。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 本服务使用全新产品数据，不导入旧 Travel 数据库。Agent 工具、原生页面和 Workflow 交付由独立消费方提供。跨域请求本身不会创建外部待办或收支记录。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
