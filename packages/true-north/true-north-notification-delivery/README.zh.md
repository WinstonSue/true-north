---
description: "通过已配置的原生和 HTTP 目标发送通知摘要，保留持久回执并明确核实未知结果。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-notification-delivery

[English](README.md) | 中文

## 概述

向桌面、飞书、钉钉、企微、Slack 或 Discord 发送已授权的摘要和链接。投递历史在重启后保留，明确拒绝可以重试，发送结果不明时需取得证据后才能再次发送。业务问题及答复授权仍由来源服务负责。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)

<a id="use-this-package"></a>
## 使用本包

以全新独立的 SQLite 路径和已有凭据提供方挂载服务。所有时间和保留上限均为配置字段。

```yaml
- name: '@deepseek-ai/dsh-true-north-notification-delivery'
  config:
    databasePath: /absolute/path/notification-delivery.sqlite
    maxHistoryItems: 100
    maxInputBytes: 65536
    maxResponseBytes: 65536
    pollIntervalMs: 5000
    retryDelayMs: 30000
    maxAttempts: 5
    requestTimeoutMs: 30000
    allowLoopbackHttp: false
```

`configureChannel` 保存人工授权的目标。直接或通过凭据引用提供的 Webhook URL 会捕获进绑定目标的私密引用。发送时会拒绝已被替换成其他 URL 的捕获引用。飞书使用 HTTPS API origin、bearer token 凭据引用和目标 chat id。已接纳请求保留原有通道配置。禁用通道会阻止发送。

`enqueue` 在投递前提交请求；不变的请求身份返回原回执，变更输入会被拒绝。来源使用稳定 `subjectKey` 标识后续消息更新，每个版本使用独立请求身份，可附加问题身份、版本、目标和答复链接。桌面投递需要原生宿主通过按 effect 管理的 `registerProvider` 实现。

已确认的 Discord 和飞书消息身份支持更新。Slack、钉钉和企微 Webhook 通道以新消息发送后续摘要。HTTP 成功本身并不足够，每个平台的应答都经过检查。成功回执缺失或无效、连接丢失、请求期间退出和服务器错误均保留未知结果，不会自动重发。限流拒绝可以在配置的尝试上限内重试。

`snapshot`、`list`、`get` 和 `watch` 提供不含秘密的历史。`forOperation` 分页读取操作及其通知，报告完整未知数量，并可独立于较新的全局历史筛选未知结果。`retry` 拒绝未知或活动中的发送。`reconcileUnknown` 将存在或未发送的证据绑定到已核实的尝试和更新时间；过期证据会被拒绝，明确未发送后可另行手动重试。持久化的活动请求在重启时转为未知。答复链接携带来源拥有的授权，本服务不解释其权限。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节 — 点击展开</summary>

一个 SQLite 拥有者串行提交接纳与回执。单个推进器在数据库操作链之外发送到期工作；每次调用提供方前先持久保存发送中状态。同一事项的待发送请求会等待此前待发送或可重试的请求。此前结果未知的消息会阻止后续更新。退出时先中止并等待提供方请求，再关闭 SQLite，保留其最终回执。

</details>

<a id="further-exploration"></a>
## 进一步探索

- [持久收件箱](../true-north-notifications/README.zh.md)
- [Slack Incoming Webhook](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/)、[Discord Webhook](https://docs.discord.com/developers/resources/webhook) 和 [飞书消息](https://open.feishu.cn/document/server-docs/im-v1/message/create)

<a id="model-experience"></a>
## 模型体验

无，投递服务不注册模型工具、提示词片段或 Session 事件。

#### KV 缓存影响

投递历史不改变模型请求前缀。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 真实外部账号验证需要明确配置的测试目标。飞书凭据由用户提供，本服务不负责刷新。桌面点击处理和业务答复由原生宿主及自动化服务负责。没有公开消息更新 API 的 Webhook 通道会创建后续消息。

<a id="dev-note"></a>
### 开发备注

无。
