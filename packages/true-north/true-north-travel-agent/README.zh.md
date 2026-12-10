---
description: "读取已保存的出行记录，生成供人工审阅的完整行程建议。只有明确确认才会创建规划记录。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-travel-agent

[English](README.md) | 中文

## 概述

读取已保存的出行记录，生成供人工审阅的完整行程建议。只有明确确认才会创建规划记录。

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

与 Travel、原生工具及 Business 确认一同挂载。`maxResults` 默认每次读取 50 条记录；`maxOutputBytes` 默认限制完整响应为 16384 UTF-8 字节，包括分页信息及省略记录标识。

在原生建议编辑器中审阅交通、活动、采购、相对基准和完成效果。确认会创建一个完整行程，采购初始为 CNY 预估付款状态。创建外部待办和采购记账需要另行由用户决定。

-----

<a id="understand-the-implementation"></a>
## 了解实现

<details>
<summary>实现细节——点击展开</summary>

封闭草稿解码器在将建议写入所属 Session 前校验日期与引用。稳定草稿键保留嵌套引用的编辑身份。Business 确认提供持久命令标识，Travel 原子提交聚合数据与重试凭据。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [出行数据](../true-north-travel/README.zh.md)
- [原生出行审阅](../true-north-travel-ui/README.zh.md)
- [业务确认](../true-north-business/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

### 工具与结果

#### 模型所见

`read_travel` 选择已保存行程、交通段、活动、采购或动作，可按行程标识和文字查询筛选。`suggest_trip` 接受结构化嵌套记录，并说明确认后只创建规划记录。成功建议返回 `suggestionId` 和 `state: awaiting_confirmation`；无效日期或基准在创建建议前返回工具错误。

#### Token 影响

本插件启用时添加两个稳定工具模式。行程模式包含全部嵌套字段与引用。读取结果受完整响应字节预算约束，过大记录通过 `omittedIds` 明示，不截断内容。调用参数与结果保留在历史中直至压缩。

#### KV Cache 影响

工具定义在读取和建议之间保持稳定。原生工具调用、结果及 Business 建议事件将新增上下文追加到 Session 历史。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 工具不会直接编辑已保存记录、创建外部待办或登记付款。完整的过大记录仍可在出行页面查看。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
