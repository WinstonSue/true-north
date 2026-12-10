---
description: "Save personal-affairs automation rules, retain questions and review appointments, and observe native or CodeNote execution across restarts."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-automation

English | [中文](README.zh.md)

## Summary

Run authorized personal-affairs rules from manual requests, schedules and business events. Keep unfinished operations, business questions and review appointments across restarts. Personal tasks use native assistants or published business workflows; project requests go through CodeNote. A finished Agent turn alone does not complete a business operation.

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

Mount `session-projection` before this service and set an absolute `databasePath` in the product's separate data home. Configure storage and observation limits through the [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-true-north-automation). The service opens its own SQLite database; credentials remain with the existing credential service.

Humans save or enable rules with stable request identities. Each operation freezes the selected rule revision, action, result schema and permitted child rules. Changing a rule affects future admissions. Business rules require the committed event feed before activation and exclude facts at or before that activation's source cursor. Historical replay is explicit. Reusing a request or source event identity with changed content rejects.

Events for the same rule revision and matter join pending work. Once execution starts, later events form separate work. The operation retains every triggering event; its input fields reflect the latest pending material. Native snapshots include every unfinished operation and open question, with a bounded window of recent settled records. Exact request retries return their original receipt even after later matter updates.

Execution providers acknowledge durable admission and retain the original reference. Short observations reconcile known references; unknown submissions without a reference remain unresolved. Observed completions share the configured byte limit with other automation results. Removing a provider aborts and drains its admitted calls. Late observations cannot complete work after removal, and service shutdown preserves external execution.

An assistant result can ask business questions or schedule keyed reviews without completing the operation. Answers are revision-bound and count once. Waiting preserves ancestry and releases execution; continuation retains the same logical operation. Final output must satisfy the frozen result schema. Derived events are limited to the rule's event types and inherited child grants; the default depth limit is eight. Over-limit events remain visible as blocked work. Questions suppress duplicate review waiting.

Cancellation closes unanswered questions and pending reviews. Unstarted work ends immediately; accepted execution remains `cancel_pending` until interruption is confirmed. Cancellation and compensation do not undo committed business changes. Native workflow confirmations retain their own authorization.

Manual review appointments accept only unstarted work or a change to an existing review wait. They cannot restart running, cancelled, blocked or unknown work. Assistant result submission requires the current Session and admitted automation attempt; runtime context and business receipts preserve that authority, while human steering or another wake ends it.

Notification connections save credential references. DingTalk, WeCom, Slack and Discord Webhook URLs belong in credentials and cannot be stored as connection endpoints. Feishu accepts an HTTPS API origin. Optional HTTP ingress and expiring question-scoped answer links use the existing Web server; their routes require explicit configuration.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

One service owns serialized SQLite transactions, exact-input receipts and operation recovery. Routing, result acceptance, questions, reviews and derived event admission commit locally before observers wake. Network and Agent execution stay outside the writer. Independent execution providers register through lifecycle scopes. Workflow facts use a separate read cursor and never consume another domain's outbox; each rule revision retains its own source-activation position.

The workflow feed polls at `pollIntervalMs` even without change notices. A failed admission retains its cursor for exact retry; unloading cancels the next poll and drains active admission.

A constant-size Host Session projection retains the last admitted automation input and the current turn's authority. Assistant adapters and result tools read it through this service. Shutdown retains a usable projection reader until accepted execution drains, then closes SQLite.

Structured failures preserve machine-readable automation codes across tools and remote APIs. Corrupt stored identities stop further database mutations. Execution state, business waiting and unknown effects remain separate in operation records.

Business-event admission, question waiting, scheduled reviews and causal ancestry draw on [agent-autoloop at the pinned revision](https://github.com/KKKKhazix/agent-autoloop/tree/9e424ebbcefd36fd0c723e41d6319c5768f97c28). The [source notice](NOTICE.agent-autoloop) identifies the reviewed files, and the [complete MIT license](LICENSE.agent-autoloop) retains Copyright (c) 2026 数字生命卡兹克. This adaptation covers business mechanisms; execution stays with native services and CodeNote, without Autoloop's independent host, workers or external Agent execution platform.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Application composition](../true-north-app/README.md) — product-owned wiring
- [Business workflows](../true-north-workflow/README.md) — published versions and native confirmation
- [Business inbox](../true-north-notifications/README.md) — read and mute state
- [Schedule](../../schedule/schedule/README.md) — time calculation and durable admission

-----

<a id="model-experience"></a>
## Model Experience

### Rule discovery and task requests

#### What the model sees

The generated [automation tools](../../../docs/tool-catalog.md#deepseek-aidsh-true-north-automation) expose enabled rule ids, titles and action categories through `read_automation_rules`; `nextOffset` continues the bounded page and `omittedIds` identifies oversized records. `run_automation` selects personal rules, `submit_project_task` selects CodeNote project rules, and `read_automation_operation` reads saved progress. Submission returns an operation id, status and reference that acknowledge durable acceptance; business completion is a separate fact.

#### Token effect

Stable tool definitions join requests. Rule and operation pages share the complete-response byte budget, and their returned records remain in conversation history until compaction.

#### KV Cache effect

Tool definitions retain a stable prefix. Rule data, requests and observed progress append as calls and results without replacing that prefix.

### Operation-bound result material

#### What the model sees

A native automation Session receives its operation's task instructions, event material and recorded answers. `submit_automation_result` carries the outcome, summary, output, questions, notices, reviews and authorized derived events. Only the current Session's admitted attempt may submit; an ordinary conversation cannot complete an automation operation. Business questions preserve their own confirmation authority, and complete conversations stay with their execution owner.

##### Task notice

```markdown
This is personal-affairs automation. Project coding requests go through CodeNote. Submit the complete result with submit_automation_result; a finished turn alone does not complete this operation.
```

#### Token effect

Continuation adds the current operation material and recorded answers. Structured results are retained in the Session; unreported execution usage remains unknown, and this service does not estimate tokens or costs.

#### KV Cache effect

Operation input and continuation append to the native conversation. The stable task notice and tool definitions remain reusable while event material and answers vary.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Native assistants, workflows, schedules and external destinations require their corresponding product services. The core does not install missing executors or manage Agent processes.
- Project execution depends on CodeNote's persistent request and observation protocol. This package does not connect directly to T3 or own repository delivery policy.
- Unknown submissions without a confirmed execution reference require reconciliation with the original execution owner. There is no blind fallback launch or automatic replacement operation.
- HTTP callbacks and real external notification delivery require configured credentials and reachable services; isolated core tests do not establish those deployment conditions.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
