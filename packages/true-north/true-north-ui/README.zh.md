---
description: "从 DSH 原生客户端的统一插件目录打开内置个人事务页面，支持搜索和筛选账号元信息、编辑本机记录以及明确显示找回提示。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-ui

[English](README.md) | 中文

## 概述

从 DSH 原生客户端的统一插件目录打开内置个人事务页面，支持搜索和筛选账号元信息、编辑本机记录以及明确显示找回提示。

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

仅主设备显示智能体工具设置、备份和维护操作。已授权浏览器使用同一套业务导航。

记录标签页和插件提供的操作沿用记录所属业务模块的主题色。

应用组合将本浏览器插件与账号服务一起挂载。从侧栏常用功能旁打开“全部”，再选择“账号管理”。选择登录网址后，页面会在工作台浏览器的新标签页打开。找回提示仅在主动显示或编辑时读取，并在对话框关闭时清理。

“全部”列出成长、资产、物资、资料库、出行和账号管理。点击星标切换常用功能，默认显示成长和资产。拖动或按 Alt 加上下方向键调整顺序，顺序和折叠状态保存在本机。返回功能目录时焦点回到原卡片。会话区提供新会话、搜索和归档筛选，置顶会话优先，其余按最近活动排序。侧栏底部的自动化和收件箱独立于功能目录。

领域页面通过只含类型的 `./client/navigation` 入口注册精确的 `tn://namespace/collection/id` 导航。提供方先读取当前记录，再返回只修改视图的同步提交回调，使用已注册根 store 的动作。原生布局接纳会使较早的读取失效；移除提供方会先取消并等待读取结束，再释放页面 store。记录缺失时保持当前视图；此操作不确认业务命令。

在会话中输入 `@` 可按名称搜索成长的目标和任务，或出行的行程。选中的引用在草稿中保留准确地址，发送后可点击。点击成长、资产、物资、资料库或出行的资源链接，可在右侧工作台查看和操作当前条目。每个插件有一个资源标签。点击**打开完整页面**可在对应插件页定位到同一条目。会话草稿会保留。找不到条目时会显示提示，并保留工作台中已打开的条目。

设置 → 智能体工具提供原有 Shell 和子智能体表单，保留原来的执行限制、模型授权及保存操作。产品声明配置插槽且仅渲染这两个配置项，上游插件管理与市场保持关闭。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现说明 — 点击展开</summary>

浏览器插件通过原生品牌插槽注册已有指南针标识和本地化产品名称。同一名称字典也向布局提供产品标题，实时跟随语言切换；卸载插件后恢复外壳标题的后备值。账号摘要使用原生客户端资源和 Remote 流监管机制，Host 入口不持有业务数据。

输入框将选中的业务引用以显示名称和准确的 `tn:` 地址写入用户消息。智能体可通过现有资源读取操作解析该地址。

业务 UI 插件注入 `trueNorthPlugins`，先注册原有 `main` 面板，再注册目录项。`register()` 接收页面标识、顺序、本地化文案和图标 Slot 组件，返回的注销函数同时释放目录项、图标和侧栏归属，由注册方的 Cordis effect 管理。页面标题区通过 `trueNorth.plugins.back` factory 渲染返回按钮，回调调用 `openDirectory(panelId)`。目录只保存返回焦点，各领域沿用现有状态和导航提供方。[客户端类型](../../../docs/subsystems/true-north-client.zh.md) 定义这些接口。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [Application bundle](../true-north-app/README.zh.md)
- [Account service](../true-north-accounts/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

无，本插件不注册 Agent 工具、提示词段落或 Skills。

#### KV Cache 影响

无。

## 已知限制与待办工作

<a id="known-limitations-and-deferred-work"></a>

- 本包依赖原生外壳和账号 Remote API。找回提示在本机以明文保存，表单草稿只保留在挂载中的页面。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护说明 — 点击展开</summary>

无。

</details>
