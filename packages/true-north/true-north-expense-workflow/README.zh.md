---
description: "通过业务工作流记录审阅过的账目，并用版本校验后的删除进行补偿。在精确重试时保留账本回执和默认日期。观察已提交的记账和删除事件。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-expense-workflow

[English](README.md) | 中文

## 概述

通过业务工作流记录审阅过的账目，并用版本校验后的删除进行补偿。关联的待办完成时打开支出审阅，填写金额字段并确认后记账。在精确重试时保留账本回执和默认日期。观察已提交的记账和删除事件。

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

将本插件与原生账本和业务工作流服务一起挂载。确认表单使用已声明的账目字段；命令执行器在写入前要求明确币种，并校验领域数据。未指定收支类型时按支出处理，此默认值由字段元数据声明，并在确认表单中显示。账本负责原子变更和重试回执。交易时间缺省时，工作流提供首次接纳时间，因此中断后的重试不会改变默认日期。

账本表单、审阅后的导入和工作流命令共用记账、更新及删除事件。账目自身的关联优先于个人账本关联。[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-true-north-expense-workflow)说明投递批量大小和重试间隔。

资源关联提供具名的个人账本与分页的当前账目。账目搜索按说明、分类、币种或记录标识的字面文本匹配，排除已删除的记录；已选名称从当前账本读取。

待办完成后记账的模板会导入为已发布定义。将其关联到 Growth 待办并完成该待办后，会打开包含完成时标题和时间的审阅。确认表单在缺少币种时预选人民币，确认金额和币种后入账。仅保存字段不会产生账目。之后编辑源待办不会改变已采集字段。回滚计划时，只有账目版本仍与记录一致才会删除该账目，已完成的待办会保留。

-----

<a id="understand-the-implementation"></a>
## 了解实现

<details>
<summary>实现细节——点击展开</summary>

提供方贡献记账、按版本执行的逆向删除、确认元数据和事件声明。账本原子保存的待投递表是唯一事件来源，因此命令回执不会再次产生记账事件。转发器在启动时恢复待投递事实，保留其标识和发生时间，并在 Workflow 提交事件及投递任务后确认每条事实。确认中断时可以安全重放同一事件。失败时保留待投递事实，通过默认日志报告，并按配置间隔重试；重复唤醒会被合并。

转发器先提供账目所有者，再提供 `expense` / `ledger` / `personal`。原生命令来源查询保留 Workflow 尝试和计划标识，包括递归保护。提供方注册和转发器执行均属于 Cordis effect；移除时停止新投递，等待已接纳投递结束，再释放能力注册。已发布计划保留原有元数据。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [应用组合](../true-north-app/README.zh.md)
- [工作流服务](../true-north-workflow/README.zh.md)
- [原生账本](../true-north-expense/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

无，本插件不注册 Agent 工具、提示词、Skill 或 Session 事件。

#### KV Cache 影响

无。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 账本支持事件待投递表之前已提交的写入不补发历史事件。本插件不打开原应用数据库。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
