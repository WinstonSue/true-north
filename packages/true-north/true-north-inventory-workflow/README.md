---
description: "Use items, locations and immutable stock movements in native business Workflows. Receive, issue and count stock through durable receipts, then append verified inverse movements after reviewed compensation. Independent later changes prevent an old inverse from overwriting stock."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-inventory-workflow

English | [中文](README.zh.md)

## Summary

Use items, locations and immutable stock movements in native business Workflows. Receive, issue and count stock through durable receipts, then append verified inverse movements after reviewed compensation. Independent later changes prevent an old inverse from overwriting stock.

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

Mount this plugin beside inventory and business Workflow. The provider retains item creation, receiving, issuing, stocktaking, events and resource selection, and adds paired compensation and read-only inspection. Review workspaces bind user fields to an exact command; domain transactions change stock.

`eventBatchSize` defaults to 100 and `retryDelayMs` to 1000. The [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-true-north-inventory-workflow) owns complete fields. Native Workflow context supplies plan and node ownership; authored fields accept no owner identity.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The provider maps validated fields to inventory commands and passes the native plan and node through same-process `executeOwned`. Source receipts, ownership and before/after quantities commit together. Compensation selects the original resource and reviewed revision. The domain checks complete receipts and intervening changes, appends an immutable inverse movement, and archives an item when compensating its creation.

Later steps in the same plan allow reverse-order rollback only when their original movements, inverse movements, both receipts and ownership form complete verified pairs. Cross-plan changes, manual changes and metadata revision gaps produce conflicts. Equal quantities cannot replace this evidence. Missing or inconsistent durable receipts stop dependent work with a storage error.

Source facts deliver in durable order with stable identities, occurrence times and native command and plan ancestry. Workflow must accept each fact durably before source acknowledgement. Failures remain visible and retryable. Unload removes observation, interrupts waiting and drains admitted delivery before releasing service dependencies.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Inventory persistence and compensation](../true-north-inventory/README.md)
- [Business Workflow authority](../true-north-workflow/README.md)
- [Native stock page](../true-north-inventory-ui/README.md)

-----

<a id="model-experience"></a>
## Model Experience

None, as this package registers no Agent tools, prompts, Skills or Session events.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Historical movements without real source receipts gain no fabricated ownership or automatic compensation.
- Plan compensation applies only to receipts owned by its original node; ordinary wire calls cannot impersonate a plan. Independent later changes require a new explicit stock decision.
- Inverse movements retain audit data and labels; they delete no original movement, item or location. Compensation does not recreate a deleted location.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
