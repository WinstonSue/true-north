---
description: "Retain business reminders and statements in one inbox. Updates preserve original creation and read timestamps. Source-scoped mute preferences and exact user retry receipts survive restarts and source removal."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-notifications

English | [中文](README.zh.md)

## Summary

Retain business reminders and statements in one inbox. Updates preserve original creation and read timestamps. Source-scoped mute preferences and exact user retry receipts survive restarts and source removal.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Local HTTPS listeners import `issueLocalCertificate` from `@deepseek-ai/dsh-true-north-notifications/ios-tls`.

`issueLocalCertificate` issues a server certificate for a local host name or IPv4 address. Keep the signer and server private key on the Host. Only the public root may be transferred to a client.

Local access is opt-in. The desktop serves the private calendar and pairing page on a private IPv4 interface over HTTPS. The advertised hostname is lowercase. Requests must match the configured hostname regardless of case and use the exact port. The credential provider stores per-installation keys and one paired iPhone subscription. New, unmuted inbox entries enqueue eligible deliveries in the same transaction. An interrupted send remains uncertain and is never replayed automatically. Web Push requires Internet access to Apple. Stopping access revokes the calendar link and pairing.

Mount this service with an absolute `databasePath` in the independent product data home. It creates schema generation one only in an empty database and refuses unrelated or unsupported storage. The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-true-north-notifications) owns the accepted text, message-byte and page limits.

A source upserts by `source` and `dedupeKey`; identical normalized content does not write or publish an update. Optional `muteKey` defaults to `dedupeKey` and cannot change for an existing row. Ignoring one row reads it and permanently suppresses that source’s mute group, including later delivery keys. Sources treat muted delivery as durable acceptance.

Host sources call `markSourceRead(source, dedupeKey)` when their underlying work settles. It preserves an existing read timestamp and does not create an absent notification or reserve a future delivery. It is unavailable to Remote clients; explicit user actions retain their separate command receipts.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

One serialized SQLite owner commits read or mute changes with an immutable command receipt. `markAllRead` selects all unread notifications in its first successful transaction; replay returns the original receipt and leaves subsequent arrivals unread. Snapshot and watch publish one bounded unread-first page; `page` exposes history with total, offset and continuation fields. Disposal stops admission, ends streams and drains operations before closing SQLite.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Notification subsystem](../../../docs/subsystems/true-north-notifications.md)
- [Growth](../true-north-growth/README.md)
- [Expense](../true-north-expense/README.md)

-----

<a id="model-experience"></a>
## Model Experience

None, as the durable inbox registers no model tools, prompt sections or Session events.

#### KV Cache effect

Inbox changes do not alter the model request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Muted groups have no unmute operation. Notifications retain their source text and original creation time; source unload does not delete history.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
