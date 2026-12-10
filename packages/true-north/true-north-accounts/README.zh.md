---
description: "管理本机账号标识、登录链接、标签和找回提示。提示只在明确读取详情后显示，不会进入摘要、搜索或写入凭据。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-accounts

[English](README.md) | 中文

## 概述

管理本机账号标识、登录链接、标签和找回提示。提示只在明确读取详情后显示，不会进入摘要、搜索或写入凭据。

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

应用组合通过绝对路径 `databasePath` 挂载账号服务，可通过[内置账号页面](../true-north-ui/README.zh.md)创建和编辑记录。更新时省略找回提示会保留原值，明确提交空提示则会清除它。输入会拒绝密码、令牌及其他凭据字段。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现说明 — 点击展开</summary>

一个由 Cordis 管理的 TypeORM 连接负责初始化新的 SQLite 数据结构，并在卸载时关闭。摘要查询不读取提示字段，原生 Remote API 将摘要流与明确的详情读取分开提供。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [类型与 Cordis API](../../../docs/subsystems/true-north-accounts.zh.md)
- [Application bundle](../true-north-app/README.zh.md)
- [Product presentation](../true-north-ui/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

无，本插件不注册模型输入、Agent 工具、提示词或 Skills。

#### KV Cache 影响

无。

## 已知限制与待办工作

<a id="known-limitations-and-deferred-work"></a>

- 找回提示以本机明文保存，不导入原 True North 数据库。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护说明 — 点击展开</summary>

无。

</details>
