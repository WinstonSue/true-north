---
description: "Read saved travel and prepare complete itinerary suggestions for human review. Only explicit confirmation creates planning records."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-travel-agent

English | [中文](README.zh.md)

## Summary

Read saved travel and prepare complete itinerary suggestions for human review. Only explicit confirmation creates planning records.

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

Mount beside Travel, native tools and Business confirmation. `maxResults` defaults to 50 records per read; `maxOutputBytes` defaults to 16384 UTF-8 bytes for the complete response, including pagination and omitted identities.

Review routes, activities, purchases, relative anchors and completion effects in the native proposal editor. Confirmation creates one complete itinerary; purchases start as estimated CNY. External task creation and purchase posting require separate user decisions.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The closed draft decoder validates dates and references before recording a proposal in the owning Session. Stable draft keys preserve nested reference editing. Business confirmation supplies the durable mutation identity; Travel commits aggregate data and retry receipts atomically.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Travel data](../true-north-travel/README.md)
- [Native travel review](../true-north-travel-ui/README.md)
- [Business confirmation](../true-north-business/README.md)

-----

<a id="model-experience"></a>
## Model Experience

### Tools and results

#### What the model sees

`read_travel` selects saved trips, legs, activities, purchases or actions, with an optional trip identity and literal text query. `suggest_trip` accepts structured nested records and explains that confirmation creates planning records. A successful suggestion returns `suggestionId` and `state: awaiting_confirmation`; invalid dates or anchors return tool errors before creating a proposal.

#### Token effect

Two stable schemas are added while this plugin is active. The itinerary schema includes every nested field and reference. Read results stay within the configured complete-response byte budget; oversized records are listed in `omittedIds` rather than truncated. Call arguments and results remain in history until compaction.

#### KV Cache effect

Tool definitions remain stable across reads and proposals. Native tool-call, result and Business proposal events append the new context to Session history.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The tools do not directly edit saved records, create external tasks or book payments. Full oversized records remain available in the travel page.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
