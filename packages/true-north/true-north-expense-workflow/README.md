---
description: "Book reviewed transactions through business workflows and compensate them with revision-checked deletion. Retain ledger receipts and default dates across exact retries. Observe committed booking and deletion events."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-expense-workflow

English | [中文](README.zh.md)

## Summary

Book reviewed transactions through business workflows and compensate them with revision-checked deletion. Start an expense review when an associated todo completes, then enter the money fields and confirm. Retain ledger receipts and default dates across exact retries. Observe committed booking and deletion events.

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

Mount this plugin beside the native ledger and business workflow services. A confirmation uses the declared transaction fields; the command executor requires an explicit currency and validates the domain values before writing. An omitted transaction type means expense, declared in the field metadata and shown by the confirmation form. The ledger owns atomic mutations and retry receipts. The workflow supplies its first admission time when the transaction date is omitted, so an interrupted retry does not change the default date.

Ledger forms, reviewed imports and Workflow commands share booking, update and deletion events. A transaction's own association takes precedence over the personal ledger association. The [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-true-north-expense-workflow) owns delivery batch size and retry pacing.

Associations offer the named personal ledger and paged current transactions. Transaction search uses literal description, category, currency or record-identity text and excludes deleted records; selected names are resolved from the current ledger.

The completed-todo expense template is imported as a published definition. Associate it with a Growth todo and complete that todo to open a review containing its completion title and time. A review without an explicit currency preselects CNY. Confirm the amount and currency before booking. Saving fields creates no transaction. Later source edits do not change the captured fields. Rolling back the plan deletes its transaction only while the recorded revision still matches and leaves the completed todo intact.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The provider contributes booking, revision-checked inverse deletion, confirmation metadata and event declarations. The ledger's atomic outbox is the only event producer, so a command receipt does not create a second booking event. The relay recovers pending facts at startup, preserves their ids and occurrence times, and acknowledges each fact after Workflow commits its event and delivery work. An interrupted acknowledgement safely replays the same event. Failures retain pending facts, report through the default logger and retry at the configured interval; repeated wake-ups are coalesced.

The relay supplies owners in transaction-first order, followed by `expense` / `ledger` / `personal`. A native command-origin lookup retains Workflow attempt and plan identities, including their recursion protection. Provider registration and relay execution are Cordis effects; removal stops new deliveries, drains the admitted delivery, then releases capability registration. Published plans retain their original metadata.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Application composition](../true-north-app/README.md)
- [Workflow service](../true-north-workflow/README.md)
- [Native ledger](../true-north-expense/README.md)

-----

<a id="model-experience"></a>
## Model Experience

None, as this plugin registers no Agent tools, prompts, Skills or Session events.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Writes committed before the ledger event-outbox generation are not backfilled. The plugin opens no former application database.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
