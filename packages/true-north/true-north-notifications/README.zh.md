---
description: "将业务提醒和账单保留在同一收件箱。更新保留最初创建时间和已读时间。按来源区分的静音设置及精确用户重试凭据可跨重启和来源卸载保留。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-notifications

[English](README.md) | 中文

## 概述

将业务提醒和账单保留在同一收件箱。更新保留最初创建时间和已读时间。按来源区分的静音设置及精确用户重试凭据可跨重启和来源卸载保留。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

本地 HTTPS 监听器从以下入口导入 `issueLocalCertificate`（`@deepseek-ai/dsh-true-north-notifications/ios-tls`）。

`issueLocalCertificate` 为本机域名或 IPv4 地址签发服务端证书。签发密钥和服务端私钥保留在主设备上，仅可将公开根证书传输给客户端。

局域网访问需要手动启用。桌面端通过私有 IPv4 接口上的 HTTPS 服务提供私人日历和配对页面。订阅和配对地址使用小写主机名。校验请求时，主机名不区分大小写，端口必须完全一致。凭据服务保存本机密钥和一台已配对 iPhone 的订阅。未静音的新消息与符合推送条件的投递请求在同一事务内写入。发送中断且结果不明时不会自动重发。Web Push 需要联网访问苹果推送服务。停用会撤销日历链接和配对。

在独立产品数据目录中以绝对 `databasePath` 挂载服务。仅在空数据库中创建第一代结构，遇到其他用途或不支持的数据库时拒绝启动。接受的文本、消息字节及分页限制见生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-true-north-notifications)。

来源按 `source` 与 `dedupeKey` 更新；规范化后内容相同不会写入或发布更新。可选 `muteKey` 默认为 `dedupeKey`，已有记录不能更改静音归属。忽略一条记录会将其标为已读，并永久抑制该来源的静音组，包括后续投递标识。来源将被静音的投递视为持久接收成功。

Host 来源在对应事项结束后调用 `markSourceRead(source, dedupeKey)`。该方法保留已有已读时间，不创建尚未投递的通知，也不预占未来投递。Remote 客户端不能调用此方法；用户明确操作仍保留各自的命令回执。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节，点击展开</summary>

单一串行 SQLite 实例将已读或静音变更与不可变命令凭据共同提交。`markAllRead` 在首次成功事务中选择所有未读通知；重试返回原凭据，保留之后到达的通知未读。快照和观察流发布按未读优先排序的有界页；`page` 通过总数、偏移及后续页标记提供历史记录。释放时先停止接纳并结束流，排空操作后再关闭 SQLite。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [通知子系统](../../../docs/subsystems/true-north-notifications.zh.md)
- [Growth](../true-north-growth/README.zh.md)
- [Expense](../true-north-expense/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

无，因为持久化收件箱不注册模型工具、提示词片段或 Session 事件。

#### KV 缓存影响

收件箱更新不改变模型请求前缀。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 静音组不提供取消静音操作。通知保留来源文本和原始创建时间，来源卸载不会删除历史。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文，点击展开</summary>

无。

</details>
