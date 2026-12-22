---
description: "Prepare independent business suggestions, edit them without changing records, and confirm the exact reviewed values. Suggestions and their decisions survive restarts. Unknown command outcomes retain their retry identity until the domain returns a committed receipt."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-business

English | [中文](README.zh.md)

## Summary

Prepare independent business suggestions, edit them without changing records, and confirm the exact reviewed values. Suggestions and their decisions survive restarts. Unknown command outcomes retain their retry identity until the domain returns a committed receipt.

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

The True North application mounts this service with native Agents, Session persistence, projections, remote access and execution policy. Domain plugins register validation and transactional command handlers. Their tools propose; native user actions save, confirm or dismiss.

`proposeItem` creates independent suggestions from one actual tool call by combining its identity with a stable item key. Each item keeps its own editable fields, decision and durability checkpoint. The caller passes the original execution context; it does not create synthetic calls. Ordinary `propose` identities stay unchanged.

A domain may offer explicit review of a remaining step after part of a command has committed. `reviewPending` validates that continuation through the owning kind without executing it. The suggestion remains pending with the same command identity; a later confirmation continues that command. Kinds without this validator reject pending edits.

When Workflow and Session Query are mounted, this service contributes the `business.proposal` workspace reader. Its opaque reference is the JSON tuple `[sessionId, proposalId]`. The reader snapshots the owning projection of a live Session and checkpoints that cut before returning an applied receipt. Cold reads use native prepared Session inspection without attaching or resuming an Agent. There is no second confirmation executor. Returned values are detached; source-change notifications only wake Workflow recovery. Reader removal aborts and drains admitted reads.

-----

Kinds can request a follow-up after the applied receipt is durable. The original session tracks the command until its attributed message enters the inbox or transcript. Existing receipts without this flag require no follow-up.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Complete proposal snapshots live in the Session log. Confirmation checkpoints its stable command identity before invoking a domain handler. The domain commits that identity with its business mutation; an uncertain result can therefore be retried after restart. Domain unregistration stops admission and waits for admitted operations before releasing the handler.

A reviewed continuation appends another `committing` snapshot with `pendingReview.fromRevision` naming its exact prior revision. Its kind, title, turn and command identity remain fixed. The owner-only action requires a writable live root and checkpoints before acknowledging the review. Only the identical replacement paired with that prior revision can replay an uncertain review. Validation failure, stale input and unloading do not start dependent work. The optional marker preserves old-record meaning, so projection checkpoint version 1 remains valid; restoring an old checkpoint and its suffix matches full replay. Earlier strict readers reject records containing the new marker.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Types and Cordis API](../../../docs/subsystems/true-north-business.md)
- [Application composition](../true-north-app/README.md)
- [Inventory transactions](../true-north-inventory/README.md)
- [Native inventory page](../true-north-inventory-ui/README.md)

-----

<a id="model-experience"></a>
## Model Experience

### User-action status

#### What the model sees

The next admitted request receives a logged notice beginning `Business suggestion status after user actions. Only applied receipts confirm a business write. These are status facts; do not repeat the commands.` It includes the changed suggestions and committed receipts. Creating a suggestion returns through its domain tool rather than a second status message.

#### Token effect

No status notice is added to the first request. Later cost scales with changed proposals and receipt fields; one logged notice acknowledges the included revisions.

#### KV Cache effect

Stable tool definitions retain a reusable prefix; new calls, results and status notices append to history.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Suggestions can be created only by direct tools in a live root conversation. Proposal fields are stored in that conversation, so local-only recovery hints must not enter them. Domains must provide durable idempotency; a handler without it cannot safely resolve an unknown outcome.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
