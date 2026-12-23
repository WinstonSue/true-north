---
description: "Organize trips, transport legs, activities, purchases and preparation actions with reviewed versions and durable retry receipts."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-travel

English | [中文](README.zh.md)

## Summary

Organize trips, transport legs, activities, purchases and preparation actions. Relative actions follow local itinerary times across day boundaries. Reviewed versions protect edits and inverse completion effects; unchanged command retries retain their original receipts. Cross-domain dispatch and posting requests remain durable until their Workflow consumer acknowledges them.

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

Import `actionDispatchKey` and `purchasePostingKey` from `@deepseek-ai/dsh-true-north-travel/keys`.

Mount the service with an absolute `databasePath` in the independent product data home. `maxTripComponents` limits the combined route, activity, purchase and action count; `eventBatchSize` bounds each delivery batch. The service opens its own fresh SQLite schema and refuses unknown generations.

Call `execute` with an explicit command and stable command identity. Changes and successful retry receipts commit together. Reusing an identity with different input is rejected. Every update, child creation and deletion carries the resource or itinerary version the user reviewed. `deletePreview` reports dependent records and linked external resources before the caller asks the user to confirm removal.

Itinerary dates and times retain the written local calendar value and reject timezone offsets. New trip drafts keep purchase payment status estimated; the user must explicitly mark a purchase paid before requesting CNY posting. Preparation templates add missing actions without duplicating existing template identities. Editing a template action retains the activity or leg belonging to its purchase; unrelated multiple links are refused. Completing an action can update its selected activity, leg or procurement status; restoration checks the captured target revision and refuses intervening edits.

Dispatch and posting requests retain immutable source snapshots and stable per-version identities. Recording an external link requires its reviewed travel revision. External completion must name the exact linked resource. Removing a travel aggregate does not delete external tasks or ledger records.

A command that finds an existing link or completed action records no new effect ownership. Exact retries of an applied receipt retain the original ownership, so downstream compensation cannot erase an unrelated prior effect.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

One service instance serializes short SQLite transactions. Each itinerary is a validated aggregate with independently versioned child resources. The aggregate, receipt and immutable outbox fact commit atomically. Change followers observe only committed snapshots. A consumer acknowledges facts after durable acceptance; recovery retains the original identities. Plugin removal stops admission and observers, drains admitted operations, then closes the database.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Business confirmations](../true-north-business/README.md)
- [Business Workflow](../true-north-workflow/README.md)
- [Application composition](../true-north-app/README.md)

-----

<a id="model-experience"></a>
## Model Experience

None, as this package registers no Agent tools, prompts, Skills or Session events.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- This service opens fresh product data and does not import the former Travel database. Agent tools, native pages and Workflow delivery are separate consumers. Cross-domain requests do not themselves create an external task or money record.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
