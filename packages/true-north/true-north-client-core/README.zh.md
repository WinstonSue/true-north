---
description: "知止桌面端与移动端共用的无 UI 客户端业务逻辑、资源订阅、状态仓库、多语言字典、配对解析与对话时间线折叠层。"
kind: package-reference
---

# 知止客户端共享核心层

[English](README.md) | 中文

## 概述

`@deepseek-ai/dsh-true-north-client-core` 承载桌面端插件（`packages/true-north/*-ui`）与iOS、Android 和移动网页应用（`apps/mobile`）共用的平台无关、无 UI 客户端逻辑，按业务域子路径导出资源提供器、快照状态仓库、双语字典、命令辅助函数、配对解析、实体 URI 工具及对话时间线折叠器，不依赖任何 React 视图组件或桌面布局包。

成长日历工具按主机时区确定一天的起止时刻，处理夏令时切换和跳过的日期。

## 目录

- [子路径导出](#subpath-exports)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="subpath-exports"></a>
## 子路径导出

- `@deepseek-ai/dsh-true-north-client-core` — 配对与实体 URI 工具
- `./pairing` — `truenorth-pair://v1` 与 `/pair#<token>` 解析、SHA-256 指纹格式化与多主设备目录校验
- `./navigation` — `tn://` 实体 URI 解析/格式化与领域主题色映射
- `./accounts`、`./notifications`、`./business`、`./growth`、`./expense`、`./inventory`、`./library`、`./travel`、`./workflow`、`./automation` — 各业务域无 UI 资源、状态仓库、字典与纯逻辑辅助函数
- `./conversation` — 基于 `dsh-api-session-controller/client` 的无 UI 会话事件时间线折叠器

<a id="model-experience"></a>
## 模型体验

### 面向模型的影响

#### 模型看到的内容

`./conversation` 模块根据会话事件生成展示记录，不添加工具或提示词段落。

#### Token 影响

客户端筛选不增加输入 token。

#### KV Cache 影响

展示变化不会改变请求前缀。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 旧主机不提供日历时区时，移动端使用设备时区。两端时区不同时，跨日记录可能显示在不同日期。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
