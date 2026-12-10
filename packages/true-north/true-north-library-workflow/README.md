---
description: "Use bookmarks, documents and the personal library as business Workflow resources. Save bookmarks through durable commands and review exact revisions before removing an earlier result."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-library-workflow

English | [中文](README.zh.md)

## Summary

Use bookmarks, documents and the personal library as business Workflow resources. Save bookmarks through durable commands and review exact revisions before removing an earlier result.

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

Mount this plugin beside Library and the business Workflow service. The Library namespace contributes bookmark drafting, create, paired delete and read capabilities. Removing a created bookmark requires its resource URI and reviewed positive revision; an independent edit produces a conflict.

`eventBatchSize` defaults to 100 and `retryDelayMs` to 1000. The [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-true-north-library-workflow) owns delivery limits. Source facts remain pending until Workflow durably accepts them.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The provider translates validated Workflow commands to Library mutations. Its source relay recovers pending facts on load, preserves event identities and occurrence times, and carries native command and plan ancestry. Repeating delivery uses the same event identity after acknowledgement failure. Disposal removes the provider, stops observation and waits for admitted delivery before releasing consumers.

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

None, as this package registers no Agent tools, prompts, Skills or Session events.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Commands create, read and remove bookmarks only. Document capture and general folder editing remain Library operations.
- The inverse removes Library metadata while preserving source files; it does not overwrite intervening user edits or restore arbitrary deleted bookmarks.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
