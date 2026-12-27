---
description: "将 True North 作为个人事务桌面应用使用，提供原生会话、网页研究和本机业务页面。默认个人助手提供业务工具，按需加载 Office 工具。"
kind: package-bundle
---

# @deepseek-ai/dsh-true-north-app

[English](README.md) | 中文

## 概述

将 True North 作为个人事务桌面应用使用，提供原生会话、网页研究和本机业务页面。默认个人助手提供业务工具，按需加载 Office 工具。

配对设备可在 30 分钟内审阅自身发起的电脑端采集。确认所审阅的版本后才写入资料库。启动桌面端前设置 `TRUE_NORTH_DISABLE_DEVICE_CAPTURE=1` 可停用采集并保留网址收藏。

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

**远程访问与升级。** 升级后默认关闭远程访问。无需迁移数据库、创建账号、设置密码或安装后台服务。业务数据和智能体执行都在同一台主设备上。关闭窗口后仍能访问，完全退出会断开所有连接并作废未使用的邀请。重启后恢复配置的入口和未过期的授权。iPhone 日历和推送仍单独设置。

1. 在主设备打开「设置 → 远程访问」，选择可信私网的 IPv4 地址和端口（默认 8743）。使用本地证书时，将公开根证书导出至下载目录，安全传到另一台电脑，核对主设备显示的 SHA-256 指纹后再信任。根证书信任会影响所有网站。不要复制私钥或绕过证书错误。也可以填写主设备已有的 PEM 证书链和私钥路径，使用证书覆盖的域名。
2. 使用 Tailscale 时，可直接绑定私网接口地址，也可选择 Tailscale Serve，填写以 `.ts.net` 结尾的设备完整域名，启用本机回环端口。检查已有转发规则后，再在主设备运行页面显示的 Serve 命令。保持 Funnel 关闭。在另一台电脑检查网络权限、防火墙和 HTTPS 地址。上游端口启用不代表外部转发已生效。
3. 复制一次性链接，五分钟内在目标电脑的浏览器里打开。生成新链接会作废之前的邀请。获得链接的人可以操作智能体，并读取主设备有权访问的文件，包括工作区外的文件。将登录后的 HTTPS 地址加入书签。默认登录有效期为 30 天。换浏览器配置、换地址、清除 Cookie 或授权到期后，需要新链接。在 Chrome 或 Edge 菜单中选择安装应用，并选择在独立窗口中打开。
4. 刷新设备列表可查看连接、重命名浏览器或撤销授权。停止访问会保留授权。浏览器可以在「远程访问」中退出。首次成功安装服务工作线程后，离线启动会显示重试页。工作线程只缓存公开资源。更新前请先保存未提交的内容。若无法重连，请检查主设备、地址、端口和证书。
5. 停用远程功能时，先撤销全部授权，再停止访问，移除专用的 Serve 转发和客户端信任的公开根证书。原有业务数据留在主设备。请勿让两台主设备共用同一数据目录。

配对的桌面端可在网页预览中采集正文和视频。视频先在当前电脑下载并校验，点击「确认并保存」后通过已授权的 HTTPS 连接上传。主设备校验大小和 SHA-256 后写入自己的资料库。两端都需支持视频采集。

保留的 `desktop` profile 将本组合叠加于 `dsh-base` 和 `dsh-desktop-app` 之上。个人助手保留为默认预设。Standard、Minimal 和 PTC 保持各自执行方式；PTC 和 Minimal 遵循已有 Coding Tools 偏好。Creator、插件管理与市场、插件编写与 Cordis 界面、官方账号界面、遥测、日志上传和官方品牌展示保持关闭。第三代账本在清理历史时保留资金操作回执，避免延迟重试重复入账。

在侧栏“常用功能”旁点击“全部”，可以浏览内置功能。[产品目录说明](../true-north-ui/README.zh.md) 介绍导航与可用性，上游插件管理页保持禁用。

从品牌行打开工作台，可在使用业务页面或会话时浏览网页，也可回到已打开的标签。[右侧栏说明](../../client/ui-sidebar-right/README.zh.md#the-expand-button)介绍全局工作台。

侧栏底部的“自动化”提供“定时任务”“工作流”“事件规则”“运行记录”和“连接”视图。旁边的铃铛打开收件箱。个人事务在知止内部运行；项目编码和维护请求交给 CodeNote，由其转交 T3 编码。可保留提示词任务，也可绑定以“按时间启动”开始的已发布工作流。所选版本保持固定；立即运行、运行记录与原生确认共用现有服务。创建或修改任务需要用户明确要求，投递时应用必须保持运行。[定时任务用户指南](../../../docs/user/guide/schedule.zh.md) 说明时间规则和投递目标。

反馈与 `/feedback` 仅写入本地 Session。目标、计划审批、后台任务、委派、文件与终端视图、变更、差异和交付物沿用现有服务。从会话区新建会话。所有历史会话按置顶和最近活动统一排列，支持搜索和归档筛选。通用 API Key 引导遵循浏览器或 Electron 自身规则，品牌预览宣传弹窗保持关闭。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现说明 — 点击展开</summary>

每个 Cordis 上下文中的 `ctx.trueNorthSqliteLock.serialize(databasePath, work)` 按解析后的数据库路径排队执行初始化和写入。前一次操作失败后，下一次仍会执行。队列清空后释放该路径。

在线备份和历史清理与业务连接共用同一个 `sqlite3` 库。同一进程内的另一套 SQLite 库关闭连接时可能移除仍在使用的 WAL 文件，导致后续提交在重启后丢失。

补丁注册个人预设和原生业务插件，保留上游基础组合及 Web 组合的定义。产品数据使用独立的 True North 数据目录，功能选择由配置负责，无需修改 Agent 循环。个人助手提供业务工具，通过 Office 技能启用 Office 工具。编程和计划审批使用 Standard 或 PTC 预设。定时任务在「自动化」中管理。在个人助手中回放旧的 `schedule_list` 和 `exit_plan_mode` 调用会返回 `UNKNOWN_TOOL`。编程预设排除个人目标和习惯建议工具。业务建议仍需人工确认，账号找回提示不进入对话，沙箱权限保持不变。内部 `workflow-conflict` 预设保留受限策略，仅从用户选择入口隐藏。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [Product presentation](../true-north-ui/README.zh.md)
- [Account service](../true-north-accounts/README.zh.md)
- [个人账本](../true-north-expense/README.zh.md)
- [业务工作流编辑器](../true-north-workflow-ui/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

通过所选预设的 Native 或 PTC 工具、加载 Skill 后激活的 Office 工具、定时授权、业务确认和工单绑定的冲突调查间接影响模型。

#### KV Cache 影响

配置中的角色提示词和工具列表保持稳定，上下文压缩可替换保留的历史。

## 已知限制与待办工作

<a id="known-limitations-and-deferred-work"></a>

- 不导入原 True North 记录和会话。业务工作流通过已注册的原生适配器连接账本、物品、成长、书签、文档及出行，AI 一次性草稿通过独立人工操作启动。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护说明 — 点击展开</summary>

无。

</details>
