---
description: "Bind a native assistance conversation to one workflow conflict and produce revision-checked recommendations for human review."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-workflow-assist

English | [中文](README.zh.md)

## Summary

Bind a native assistance conversation to one workflow conflict and produce revision-checked recommendations for human review. The Workflow service retains every resolution and command executor.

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

Mount the service beside native Agents, Session persistence and projections, tools, the Agent preset registry, remote access and business Workflow. Configure `presetId` to a dedicated preset with both `./policy` and `./preset` child entries. The independent execution policy requires an own root binding and denies unrelated and nested calls, including current business reads while assistance is unavailable. The declaration mask retains the assistance tools and available Growth queries and MCP resource tools. The product bundle declares `workflow-conflict` separately from its personal-assistant preset.

Create a fresh Session through the native Session controller using that preset. Call the owner-only `trueNorthWorkflowAssist.begin` with its Agent and the user-selected ticket identity and revision. A successful acknowledgement checkpoints the queued request. Retrying the same binding checkpoints it again without starting another investigation. A different binding, a nonempty conversation, a subagent or a fork is refused. A changed ticket requires renewed review.

When the native Session controller is mounted, owner-only `open(binding)` creates or restores the same conversation for that exact ticket version and delegates to `begin`. Concurrent opens coalesce; controller removal stops new opens and drains admitted requests. The native controller owns Agent creation, restoration and disposal. Without that controller, `open` returns `unavailable`.

`maxOutputBytes` defaults to 16384 UTF-8 bytes and bounds returned JSON plus any persisted presentation metadata. `maxReasonChars` defaults to 2000. Oversized evidence fails visibly; oversized recommendations require a shorter explanation. Neither tool applies a decision. Apply a reviewed recommendation through the existing Workflow conflict-resolution operation with its exact ticket and resource versions.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

A required `workflow/conflict-assistance` Session event binds the ticket and reaches a durability checkpoint before model wake-up. A private, awaited Session projection restores the binding and restrictions. Source metadata only suppresses duplicate requests. Fork-inherited context retains restrictions without ticket authority; incompatible binding records disable assistance. Readers without the event definition refuse these Sessions.

The preset execution guard remains active while assistance is unavailable. Its declaration mask waits for both assistance tools and retains the currently registered read capabilities. Every allowed execution checks the live root, preset and own binding. Evidence comes from the authoritative Workflow snapshot and uses its shared diagnostic redaction. Recommendations validate the current ticket status, revision, allowed action and recorded resource revision. Immutable recommendation metadata travels on ordinary native tool results; Workflow retains command execution and domain event delivery.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Application composition](../true-north-app/README.md)
- [API reference](../../../docs/subsystems/true-north-workflow-assist.md)
- [Workflow service](../true-north-workflow/README.md)
- [Native conflict review](../true-north-workflow-ui/README.md)
- [Session projections](../../session/session-projection/README.md)

-----

<a id="model-experience"></a>
## Model Experience

### Tools and results

#### What the model sees

The dedicated conversation exposes `read_workflow_conflict` and `suggest_workflow_conflict_resolution`, plus the four available Growth query tools and the three native MCP resource tools. Current record reads are confined to the `true-north` resource server; other configured servers remain available to ordinary conversations. Recorded conflict evidence remains unchanged. Its initial request says: “A suggestion does not resolve the conflict.” Evidence includes recorded conflict facts and the owning execution step. A successful recommendation returns `state: awaiting_review` and the exact suggested decision. Closed or changed tickets return tool errors.

#### Token effect

Ordinary conversations receive neither conditional schema. A bound assistance conversation receives two assistance schemas, up to seven existing business-read schemas and its logged initial request. Evidence and recommendation results remain in history until compaction, within the configured response limits.

#### KV Cache effect

The dedicated preset keeps a stable tool prefix after binding while its capability providers remain available. Native inbox and tool-result events append the investigation context and recommendations to history.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Current resource reads and later human resolution are separate operations. A changed resource can require refreshed conflict evidence; recommendations remain constrained to the ticket’s recorded resource version, and the executor checks the actual version when the user applies a decision.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
