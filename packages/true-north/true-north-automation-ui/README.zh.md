---
description: "编辑自动化规则、查看业务操作、回答限定问题，并配置 CodeNote 或通知连接。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-automation-ui

[English](README.md) | 中文

## 概述

在自动化中编辑事件规则并查看操作记录。检查等待原因、触发事件和外部执行引用。回答当前业务问题，或取消后续推进，不撤销已完成的变更。通过已保存的凭据引用配置 CodeNote 和通知连接。

## 目录

- [使用此包](#use-this-package)
- [了解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

从侧栏底部进入自动化。定时任务将 AI 指令与工作流计划放在一起，可按类型、状态和名称筛选。运行记录按时间展示事件规则、工作流和各条 AI 指令最近一次投递，点击详情可打开对应记录或会话。投递只表示会话收到指令。规则草稿跨页面保留，提交结果未确认时可重试原请求。

选择已发布工作流、已授权助手预设或 CodeNote 项目动作。规则规定允许派生的事件类型、子规则和通知目标。保存规则不授予业务确认权限。

连接表单只接受凭据引用。Webhook URL 保存在凭据中；CodeNote 连接选择本机描述文件路径。编辑信息会重置可用状态，直到“检查连接”验证当前配置。外部权限审批和交付决定仍在所属应用中处理。

操作详情提供分页通知历史，并统计全部结果未知的尝试，包括较早回执。选择“待核实”可找到这些记录。确认送达或未送达前，先为显示的本次尝试记录核实依据；确认未送达不会重新发送消息。已确认失败的记录提供独立重试操作。尝试发生变化时，必须明确重新读取后才能提交依据。

-----

<a id="understand-the-implementation"></a>
## 了解实现

<details>
<summary>实现内部细节 — 点击展开</summary>

单一原生资源观察已提交的自动化快照。根注册拥有保留的草稿和一份精确的待确认请求。页头贡献共享原生导航，不导入其他功能的实现。实体导航先读取所选操作，再修改视图。自动化仅在两个主面板和定时任务侧栏入口均已注册时取得侧栏高亮归属。所需注册消失时释放高亮归属；插件卸载时同时移除观察订阅。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [自动化服务](../true-north-automation/README.zh.md)
- [工作流编辑](../true-north-workflow-ui/README.zh.md)
- [共享收件箱](../true-north-notifications-ui/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

无，此包仅提供原生界面和人工操作。

#### KV 缓存影响

导航和草稿不改变模型请求。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 操作列表显示服务当前快照；精确实体链接还会读取保留的操作。完整 Agent 对话保留在执行应用中。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
