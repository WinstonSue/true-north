---
description: "Expose travel resources and reviewed commands through native Workflow, with durable event delivery and revision-checked completion inverses."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-travel-workflow

English | [中文](README.zh.md)

## Summary

Expose travel resources and reviewed commands through native Workflow, with durable event delivery and revision-checked completion inverses.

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

Mount beside Travel and Business Workflow. `retryDelayMs` defaults to 1000 milliseconds between failed delivery attempts. `timeZone` defaults to `Asia/Shanghai` and resolves local purchase times only when producing ledger input; nonexistent local times are refused. Associations can select an itinerary or one of its legs, activities, purchases and actions.

Creation can compensate through reviewed itinerary deletion; external link recording can compensate through link clearing. External completion requires the exact linked task URI and reviewed action version. Its inverse restores captured statuses only when affected target revisions still match.

The native travel page selects a matching published graph, saves its resource association and then requests dispatch or posting. Each request uses an immutable source snapshot and stable per-version key; it does not directly create downstream records. The dispatch and posting templates read that exact request revision, create a Growth todo or Expense transaction, and record only the returned resource receipt. Compensation clears the owned link before reversing the downstream creation; an intervening revision stops compensation visibly.

The dispatch template also installs a pinned completion workflow on the newly created Growth todo. Its native association receipt belongs to this plan and node. Completing that todo runs the Travel completion graph automatically; compensation removes only the association revision owned by the dispatch graph. A user-replaced association stops rollback before links or downstream records are removed.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The Travel atomic outbox is the sole Travel event producer. The relay derives binding metadata from the persisted event resource and retains event identities, source revisions, occurrence times and native command causation across retries. It acknowledges a fact only after Workflow durably accepts the event. An already accepted earlier projection remains immutable when its acknowledgement is retried; differing business fields remain errors. Owners are ordered from the specific travel record to its itinerary.

Removal stops new delivery, drains the admitted acknowledgement and then releases the provider. Failed delivery retains pending facts and reports through the native logger; repeated wake-ups are coalesced.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Travel data](../true-north-travel/README.md)
- [Business Workflow](../true-north-workflow/README.md)
- [Native travel page](../true-north-travel-ui/README.md)

-----

<a id="model-experience"></a>
## Model Experience

None, as this plugin registers no Agent tools, prompts, Skills or Session events.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Dispatch and posting requests are manual start facts with no cancellation inverse after delivery. Their downstream graphs reverse receipt-owned effects while retaining those original facts. Request commands are callable directly; published compensating graphs use their events as the start.
- Completion uses only the exact linked Growth todo and current reviewed Travel revision. Ambiguous links are refused. Existing links or completion effects created by another command do not become owned compensation effects.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The [recovery fixture](tests/fixtures/recovery-process.ts) runs through the source and built Loader. It exits after an association or Travel completion commits while the native command attempt is still running, then checks exact receipt replay and explicit revision review during compensation.

</details>
