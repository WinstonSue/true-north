---
description: "在原生客户端管理个人账目、预算和账单。筛选账本汇总、不换算金额地指定币种，并在导入前预览和核对记录。表单会保留结果未确认的提交，以便精确重试。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-expense-ui

[English](README.md) | 中文

## 概述

在原生客户端管理个人账目、预算和账单。筛选账本汇总、不换算金额地指定币种，并在导入前预览和核对记录。表单会保留结果未确认的提交，以便精确重试。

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

从 True North 侧栏打开“插件”，再选择“记账”。账目和预算表单仅在保存后提交。导入账单会预览所选账单，不写入收支记录；特殊记录要求明确选择收支类型和分类。AI 建议在共享审阅侧栏打开，用户可编辑详情并在确认前补选缺失币种。

在工作台打开链接指向的账目或预算后，可用账本的版本校验表单编辑这条记录。工作台独立保存草稿，并在保存后刷新摘要。

逐条修改可导入或待核对账单记录的收支类型和分类，或跨页对选中记录批量应用分类。无效和重复记录保持不可用，这些编辑不会修改服务端保存的金额和日期。导入结果不确定时，两种编辑方式均会锁定，并原样重试已审阅提交。

AI 建议审阅支持自定义分类，并提供当前收支类型下的已有分类作为建议。手工账目和预算表单保持固定下拉选择。成功确认账目后，仅在原审阅界面及其导航准入仍有效时打开工作流待处理页；后续导航或关闭审阅会阻止迟到跳转。

概览预算卡显示月度或年度周期及完整使用百分比。支出超出预算时会明确标记，仅进度条的可视值限制在最大值。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

插件注册原生导航、筛选资源和账本确认字段。Host 提供汇总、选项和预算支出。渲染器拥有的根 store 在切换面板时保留表单编辑、账单预览、已审阅选择和原待定请求；结果未确认时冻结原输入和命令标识，以便原样重试。原始上传文件仅由已挂载的文件选择器持有。导入选择只携带服务器记录标识和分类调整。精确的账目与预算链接读取完整当前快照，清除筛选并显示匹配页及记录，不会确认或替换结果未定的提交。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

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

- 分页限制渲染记录数，但每个实时资源仍包含完整匹配账本快照。账单预览在显示的时间过期，Host 重启后不会恢复。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
