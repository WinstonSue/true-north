---
description: "Send notification summaries through configured native and HTTP destinations with persistent receipts and explicit unknown-outcome recovery."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-notification-delivery

English | [中文](README.zh.md)

## Summary

Send authorized summaries and links to desktop, Feishu, DingTalk, WeCom, Slack or Discord. Delivery history survives restarts, confirmed rejections can retry, and uncertain sends require evidence before another message is sent. Business questions and reply authorization remain with their source service.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

<a id="use-this-package"></a>
## Use this package

Mount the service with a fresh independent SQLite path and an existing credentials provider. All timing and retention limits are configuration fields.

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

`configureChannel` persists a human-authorized destination. Webhook URLs supplied directly or through a credential reference are captured into destination-bound private references. Replacing a captured reference with another URL is rejected at send time. Feishu uses an HTTPS API origin, a bearer-token credential reference and a destination chat id. Accepted requests retain their original channel configuration. Disabling a channel blocks sends.

`enqueue` commits a request before delivery; unchanged request identities return the original receipt, and changed input is rejected. Sources use a stable `subjectKey` for later message updates, separate request identities per version, and optional question identity, version, target and reply link. Desktop delivery requires an effect-scoped `registerProvider` implementation from the native host.

Confirmed Discord and Feishu message identities support updates. Slack, DingTalk and WeCom webhook channels send subsequent summaries as new messages. HTTP success alone is insufficient: each provider response is checked. Missing or invalid success receipts, connection loss, shutdown during a request and server errors retain an unknown outcome; they do not automatically resend. Rate-limit rejections can retry within the configured attempt limit.

`snapshot`, `list`, `get` and `watch` expose non-secret history. `forOperation` pages an operation and its notices, reports the complete unknown count and can filter unknown outcomes independently of newer global history. `retry` refuses unknown or active sends. `reconcileUnknown` binds evidence of presence or absence to the reviewed attempt and update time; stale evidence is rejected, and confirmed absence permits a later explicit retry. A persisted in-flight request becomes unknown on restart. Reply links carry source-owned authorization and are never interpreted by this service.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

One SQLite owner serializes acceptance and receipt commits. A single runner sends due work outside the database operation chain; its durable sending state precedes every provider call. Pending requests wait behind earlier pending or retryable requests for the same subject. A previous unknown message blocks later updates. Shutdown aborts and settles provider requests before closing SQLite, preserving any final receipt.

</details>

<a id="further-exploration"></a>
## Further Exploration

- [Persistent inbox](../true-north-notifications/README.md)
- [Slack incoming webhooks](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/), [Discord webhooks](https://docs.discord.com/developers/resources/webhook) and [Feishu messages](https://open.feishu.cn/document/server-docs/im-v1/message/create)

<a id="model-experience"></a>
## Model Experience

None, as delivery registers no model tools, prompt sections or Session events.

#### KV Cache effect

Delivery history does not alter the model request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Live external account validation requires explicitly configured test destinations. Feishu credentials are supplied by the user and are not refreshed by this service. Desktop click handling and business replies belong to the native host and automation services. Webhook channels without public message-update APIs create a follow-up message.

<a id="dev-note"></a>
### Dev Note

None.
