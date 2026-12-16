---
description: "Read reminders and monthly statements in a shared native inbox. Open their destinations independently of marking them read. Ignore explicitly to mute the same source group, or mark the entire inbox read."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-notifications-ui

English | [中文](README.zh.md)

## Summary

Read reminders and monthly statements in a shared native inbox. Open their destinations independently of marking them read. Ignore explicitly to mute the same source group, or mark the entire inbox read.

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

The True North Client composition mounts this package after the notifications Remote, resources, native layout and product navigation services. The bell at the bottom of the sidebar shows the live unread count up to 99 and displays 99+ above that. Its accessible description retains the full count. The inbox reads bounded pages, localizes the Growth and Assets source names, and keeps loading and failed reads visible.

Read, all-read and ignore actions retain one exact retry identity in the renderer-owned root store after an unknown response. The retry control resends that operation; navigation never confirms a domain mutation or implicitly changes read state. Ignore explains its persistent suppression before submission.

Sources register localized title, body and source text through `trueNorthNotificationPresentation.register(source, present)`. The returned disposer belongs to the source's Cordis effect. Renderers read the current locale without modifying durable rows; an unloaded source falls back to its stored text. Read, mute and navigation fields always remain those of the original notification.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Native resources own notification records. The root store holds only page navigation and unfinished user intent. Entity targets use product navigation; panel targets require an active main registration. Registrations and command draining share the native slot lifecycle.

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

None, as inbox presentation and native navigation register no model-facing input.

#### KV Cache effect

Inbox changes do not alter the model request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Muting is permanent in this UI. Destinations supplied by unloaded domains remain visible but cannot be opened until their native registration is active.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
