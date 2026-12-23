---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-22-remote-device

[English](2026-12-22-remote-device.md) | 中文

## 概述

个人浏览器提交消息时，现有消息来源的可选 principal 可以记录 remote-device 和不透明的 deviceId。收件箱、标题请求、开发者消息及工作流冲突记录共用这一来源类型。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-22-remote-device
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-12-22-growth-followup"
    after: "ffc5d07d4ca471a3c640b26fa8a225796c104fcf8cbbdc32164f53d025a8488d"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-12-22-growth-followup"
    after: "dad8ec7cc6e987f989ef1a958b69780b2c8f1015fa6cd72f28abdec0485281aa"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-12-22-growth-followup"
    after: "4b11d3b30b2ed7e4a7c568319a6695e29c05cb694ff4cbf03418a72ebd2d5c0b"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-12-22-growth-followup"
    after: "859648e6d382d02ff96b15eb578fc849dda6b90c77cf2d03eae66c26e9ee77d1"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

新版仍接受原有来源及省略身份的主设备消息。旧版继续按原有消息类型、正文和请求编号处理。新增身份标签只用于识别提交消息的浏览器，回放时不依据记录中的身份授权请求或恢复设备登录。不会写入登录凭据、邀请或 Cookie。

<a id="verification"></a>
## 验证

构建后的 true-north-business.e2e.ts 回放验证了用户消息的设备身份、文件上传、库存确认和刷新。device-auth.host.spec.ts 验证了单独撤销和授权到期。

<a id="dev-note"></a>
## 开发备注

无。
