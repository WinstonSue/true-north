---
description: "桌面应用组合包：在 dsh-base 之上提供渲染插件、本地认证 API 与智能体预设。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-desktop-app

[English](README.md) | 中文

## 概述

Desktop 配置在 `dsh-base` 之后加载本组合包，提供对话、设置、工作区 API 和智能体预设。Electron 拥有应用页面，并加载打包的渲染资源。Host 提供经过认证的本地通信，不提供独立浏览器应用。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

桌面配置通过以下入口的 `listenForDevices` 启动设备监听（`@deepseek-ai/dsh-desktop-app/remote-listener`）。

`listenForDevices` 通过独立接口和明确配置的 HTTPS 来源提供浏览器访问。Tailscale Serve 上游只能绑定回环地址。每次 API 请求和 WebSocket 升级都要验证设备授权。关闭监听器会断开连接，本机 Desktop Host 继续运行。 设置 `mobileDist` 后，监听器在 `/m/` 提供共用设备授权的手机网页版。

Desktop 按顺序使用 `dsh-base`、本组合包和 `dsh-true-north-app` 初始化并维护其专属配置。通过[桌面应用](../../../apps/desktop/README.zh.md)运行；CLI、SDK 和 ACP 配置保留各自的应用。配置补丁可以覆盖本组合包贡献的条目。

### 提供的功能

本组合包提供对话、设置、工作区、工具、文件、终端和定时任务的客户端插件，以及对应的 Host API。`standard`、`ptc`、`minimal` 和 `cordis` 预设声明将智能体范围的工具和提示词与共享 Host 服务分开。后续的知止组合层选择产品默认值。

Electron 从 [`desktop-renderer` 包](../../../apps/desktop-renderer/)加载页面。本地监听器提供认证、RPC、上传、流和插件资源，不提供渲染页面的 HTML 或应用资源。桌面开发监视器继续支持客户端插件 HMR。

### 本地认证

监听器默认使用 `127.0.0.1` 和系统分配的端口。`desktop-auth` 条目拒绝非回环监听地址的覆盖。Electron 通过根路由将进程 token 换成签名 Cookie，并将该凭据保存在渲染进程的 Cookie 存储之外。

有效 token 的 GET 请求返回 303 并交换 Cookie；已认证的 GET 请求返回空的 204 响应。认证缺失或无效时返回 401，其他方法返回 405。本组合包不提供 URL 公告、默认浏览器打开操作或 Web 部署参数。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

manifest 在基础层之后应用 [`cordis.patch.yml`](cordis.patch.yml) 和四份[预设补丁](presets/)。按 id 定位的补丁替换该条目的完整 `config`；后续配置、主目录和调用级补丁保留正常优先级。

[`desktop-auth` 插件](src/index.ts)通过 effect 注册根路由，并将 Cookie 签发交给 Connection。释放 fiber 时移除该路由。Connection、客户端模块和 webserver 继续负责认证 API、启动注入、插件资源和流；启动器在报告就绪前检查必需条目。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [组合包组](../README.zh.md)——配置层。
- [基础组合包](../base/README.zh.md)——共享模型、工具、持久化和安全默认值。
- [Connection](../../client/connection/README.zh.md)——认证与 RPC。
- [客户端 HMR](../../client/hmr/README.zh.md)——重新构建后的插件激活。

-----

<a id="model-experience"></a>
## 模型体验

通过[智能体预设](../../preset/agent-preset/README.zh.md)及其工具、角色设定、技能和上下文插件间接影响模型。

#### KV Cache 影响

认证和渲染通信不增加模型 token。所选预设插件的变化按各插件记录的行为影响请求前缀。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **需要桌面载体**——本组合包不提供独立 HTML 应用；Electron 渲染资源和匹配的运行时必须同时可用。
- **仅支持本地通信**——非回环监听地址会阻止认证插件激活，并使必需启动检查失败。
- **完整配置替换**——条目覆盖必须保留所属插件要求的每个字段。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
