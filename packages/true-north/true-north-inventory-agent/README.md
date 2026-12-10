---
description: "Read household physical stock and prepare item or movement suggestions for review. Suggestions do not alter inventory. Reads are paginated and byte-bounded, while confirmed stock changes reject a stale reviewed balance."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-inventory-agent

English | [中文](README.zh.md)

## Summary

Read household physical stock and prepare item or movement suggestions for review. Suggestions do not alter inventory. Reads are paginated and byte-bounded, while confirmed stock changes reject a stale reviewed balance.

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

The True North bundle mounts this consumer beside inventory and business confirmation. `maxResults` defaults to 50 records per read, and `maxOutputBytes` defaults to 16384 UTF-8 bytes including the complete JSON response. Both values are validated at load. Read omitted records and full notes from the native inventory page.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Tools read committed summaries or append a proposal to the owning Session. Movement proposals capture the selected balance revision, including revision zero for an absent balance. The confirmation adapter forwards that reviewed revision and a durable command identity to the inventory transaction, and translates its receipt without applying a second mutation.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Application composition](../true-north-app/README.md)
- [Inventory transactions](../true-north-inventory/README.md)
- [Native inventory page](../true-north-inventory-ui/README.md)

-----

<a id="model-experience"></a>
## Model Experience

### Tool schemas

#### What the model sees

The generated [inventory tool schemas](../../../docs/tool-catalog.md#deepseek-aidsh-true-north-inventory-agent) expose `read_inventory`, `suggest_item` and `suggest_movement`. Their descriptions distinguish physical stock from tickets, services, expense amounts and reminders.

#### Token effect

Three stable schemas are added while the plugin is active. Read output stays within the configured complete-response byte budget; call arguments remain in history until compaction.

#### KV Cache effect

Stable tool definitions retain a reusable prefix; new calls, results and status notices append to history.

### Suggestion results

#### What the model sees

Successful proposals return JSON containing `suggestionId` and `state: awaiting_confirmation`. These values identify a suggestion, not a committed inventory record. User-action receipts come from the [business confirmation service](../true-north-business/README.md).

#### Token effect

One small result is appended per proposal. Inventory read pages grow with the selected records and explicit omitted ids.

#### KV Cache effect

Stable tool definitions retain a reusable prefix; new calls, results and status notices append to history.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The tools cover physical household goods only. They do not create expenses, shopping orders or reminder tasks. Read summaries omit notes; an oversized record is identified explicitly and remains available in the native page.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
