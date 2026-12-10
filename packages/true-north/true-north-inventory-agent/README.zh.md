---
description: "读取家庭实物库存，并生成供用户审阅的物资或出入库建议。建议本身不会修改库存，读取结果按页返回并限制字节数，确认库存变动时会拒绝过期的已审阅库存版本。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-inventory-agent

[English](README.md) | 中文

## 概述

读取家庭实物库存，并生成供用户审阅的物资或出入库建议。建议本身不会修改库存，读取结果按页返回并限制字节数，确认库存变动时会拒绝过期的已审阅库存版本。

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

True North 组合将此使用方与物资服务和业务确认服务一同挂载。`maxResults` 默认每次读取 50 条记录，`maxOutputBytes` 默认限制完整 JSON 响应为 16384 个 UTF-8 字节，两项配置均在加载时校验。被省略的记录和完整备注可在原生物资页面查看。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>Implementation internals — click to expand</summary>

工具读取已提交的摘要，或向所属会话追加建议。出入库建议会记录所选库存版本，不存在的库存使用版本零。确认适配器将已审阅版本和持久化命令标识传给物资事务，转换返回凭据时不会再次执行变更。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [应用组合](../true-north-app/README.zh.md)
- [物资服务](../true-north-inventory/README.zh.md)
- [原生物资页面](../true-north-inventory-ui/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

### 工具 schema

#### 模型会看到什么

生成的[物资工具定义](../../../docs/tool-catalog.zh.md#deepseek-aidsh-true-north-inventory-agent)提供 `read_inventory`、`suggest_item` 和 `suggest_movement`，工具说明区分实物库存与票务、服务、支出金额和提醒。

#### Token 影响

插件启用时增加三个稳定的工具定义。读取结果不会超过完整响应字节预算，调用参数在压缩前保留于历史中。

#### KV Cache 影响

稳定工具定义保留可复用前缀，新增调用、结果和状态通知追加到历史末尾。

### 建议结果

#### 模型会看到什么

成功建议返回 JSON，包含 `suggestionId` 和 `state: awaiting_confirmation`。这些值标识建议，不代表已提交物资记录。用户操作的凭据由[业务确认服务](../true-north-business/README.zh.md)提供。

#### Token 影响

每条建议追加一份较小结果，物资读取页的大小随选中记录和明确省略的标识增长。

#### KV Cache 影响

稳定工具定义保留可复用前缀，新增调用、结果和状态通知追加到历史末尾。

## 已知限制与待办工作

<a id="known-limitations-and-deferred-work"></a>

- 工具只覆盖家庭实物，不创建支出、购物订单或提醒任务。读取摘要不包含备注，过大的记录会明确列出其标识，完整内容仍可在原生页面查看。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>Working context for maintainers — click to expand</summary>

无。

</details>
