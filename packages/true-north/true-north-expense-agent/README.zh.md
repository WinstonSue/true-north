---
description: "读取收入、支出、预算和按币种分组的汇总，不修改账本。生成账目建议，交由用户审阅和确认。确认表单在缺少币种时预选人民币，确认金额和币种后入账。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-expense-agent

[English](README.md) | 中文

## 概述

读取收入、支出、预算和按币种分组的汇总，不修改账本。生成账目建议，交由用户审阅和确认。确认表单在缺少币种时预选人民币，确认金额和币种后入账。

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

参照 True North bundle，将本插件与账本、工具和业务确认服务一同挂载。`maxResults` 默认为 50，`maxOutputBytes` 默认为 16384；完整 JSON 页、分页信息和超大记录省略标识共用该字节预算。选择分类前先读取分类选项。用户可在确认时选择同币种资金账户。模型查询不返回账户余额。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

工具读取已提交账本快照，或向当前 Session 追加建议。创建建议时会一次性确定默认交易时间。确认执行器要求币种，将已核对字段和持久命令标识交给账本，并转换回执。卸载插件会移除工具和确认权限。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [应用组合](../true-north-app/README.zh.md)
- [业务确认](../true-north-business/README.zh.md)
- [原生账本页面](../true-north-expense-ui/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

### 工具与结果

#### 模型会看到什么

生成的[记账工具 schema](../../../docs/tool-catalog.zh.md#deepseek-aidsh-true-north-expense-agent)公开 `read_expenses` 和 `suggest_transaction`。成功建议返回 `suggestionId` 和 `state: awaiting_confirmation`；它表示已生成建议，不表示已写入账目。用户决定通过[业务确认服务](../true-north-business/README.zh.md)处理。

#### Token 影响

两个稳定工具 schema 会加入请求。查询结果受完整响应字节上限约束；建议结果和确认状态通知随历史保留，直到压缩。

#### KV Cache 影响

工具定义保持稳定前缀；调用、结果和用户决定追加至历史。

## 已知限制与待办工作

<a id="known-limitations-and-deferred-work"></a>

- 这些工具只创建账目建议，不建议预算或导入账单。读取会明确标注被省略的超大记录标识，并且从不合并币种。币种必须有明确依据，不得从语言或位置推断。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
