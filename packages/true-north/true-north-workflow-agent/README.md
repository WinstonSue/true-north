---
description: "Discover registered business actions and draft one-off workflows over existing suggestions in the current conversation. Draft creation never confirms a source or authorizes queued commands."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-workflow-agent

English | [中文](README.zh.md)

## Summary

Discover registered business actions and draft one-off workflows over existing suggestions in the current conversation. Draft creation never confirms a source or authorizes queued commands.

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

Mount beside the Agent registry, tools, business suggestions and workflow services. Capability pages share `maxResults` (default 50) and a complete-response `maxOutputBytes` budget (default 16384). Read action schemas before selecting commands and binding fields.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Source aliases resolve only to existing, non-dismissed suggestions in the calling root conversation. The Session and tool-call identity select a stable workflow draft; exact retries do not duplicate intent. The workflow owner validates command queues and binding recipes. Nested calls and missing live roots are rejected. Unloading removes both tools.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Application composition](../true-north-app/README.md)
- [Business confirmation](../true-north-business/README.md)
- [Workflow service](../true-north-workflow/README.md)
- [Native workflow review](../true-north-workflow-ui/README.md)

-----

<a id="model-experience"></a>
## Model Experience

### Tools and results

#### What the model sees

The generated [workflow tool schemas](../../../docs/tool-catalog.md#deepseek-aidsh-true-north-workflow-agent) expose capability discovery and one-off suggestions. Success returns `draftId`, `revision` and `state: awaiting_review`. Human activation and source confirmations remain separate operations.

#### Token effect

Two stable schemas join requests. Complete capability pages stay within the configured UTF-8 budget; draft acknowledgements remain in model history until compaction.

#### KV Cache effect

Tool definitions retain a stable prefix; calls and results append to history.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- These tools do not author reusable event definitions, confirm suggestions, activate runs or change existing drafts. Oversized capability records are explicitly omitted. Draft status changes do not independently wake the model.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
