---
description: "Read bounded bookmark and document metadata. Propose bookmarks for human editing and confirmation while keeping domain writes under the native confirmation service."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-library-agent

English | [中文](README.zh.md)

## Summary

Read bounded bookmark and document metadata. Propose bookmarks for human editing and confirmation while keeping domain writes under the native confirmation service.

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

Mount this plugin beside Library, tools and business confirmation. `maxResults` defaults to 50 and `maxOutputBytes` to 16384. Read folder identities before selecting a folder. The complete JSON response, omitted-record identities and continuation share the output budget.

The [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-true-north-library-agent) owns the accepted limits. The native confirmation page lets users change title, URL, note, tags and folder before one durable command executes.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Tools read committed metadata or append an immutable proposal to the current Session. A proposal grants no write authority. The registered confirmation executor validates the reviewed fields, forwards a stable command identity to Library and translates its receipt. Unloading removes tools and the proposal-kind executor.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Library storage](../true-north-library/README.md)
- [Business confirmation](../true-north-business/README.md)
- [Business Workflow](../true-north-workflow/README.md)

-----

<a id="model-experience"></a>
## Model Experience

### Tools and results

#### What the model sees

The generated [tool catalog](../../../docs/tool-catalog.md#deepseek-aidsh-true-north-library-agent) defines `read_library` and `suggest_bookmark`. Reads return bounded metadata. Suggestions return `suggestionId` and `state: awaiting_confirmation`; actual bookmarks require human confirmation.

#### Token effect

Two stable definitions join requests; bounded read results, proposals and confirmation statuses remain in history until compaction.

#### KV Cache effect

Tool definitions retain a stable prefix; calls, results and user decisions append to history.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Suggestions create bookmarks only. Tools do not capture browser pages, modify folders or return document bodies and local file paths.
- Oversized metadata records are omitted with explicit identities; callers must follow pagination and inspect omissions.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
