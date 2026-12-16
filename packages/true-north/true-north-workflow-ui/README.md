---
description: "Author business workflows in step and canvas views. Publish immutable versions, associate resources and review commands before applying them. Inspect execution history, resolve conflicts and explicitly compensate changes."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-workflow-ui

English | [中文](README.zh.md)

## Summary

Author business workflows in step and canvas views. Publish immutable versions, associate resources and review commands before applying them. Inspect execution history, resolve conflicts and explicitly compensate changes.

Scheduled runs, automation history and workflow details use the same localized status label. Waiting for a decision, a conflict and an unknown outcome all call for attention. A failed step is marked separately.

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

Open Automation at the bottom of the sidebar and select Workflows. Publish a workflow starting with Time trigger and choose Create schedule, or choose Workflow under New task in Scheduled tasks. The dialog defaults to the latest eligible version and pins it on save. Closing retains the draft. Run now creates a separate, retryable occurrence. Pausing or deleting stops future triggers and keeps admitted runs available.

The True North bundle mounts this native Client plugin. Use Workflows to create a draft, choose a registered event and add actions or paired confirmations. Opening a review fills missing text fields with their pinned defaults. Save incomplete drafts; publication checks the complete graph. Associations select the latest or a pinned published version for future resource events.

Open an association resource link to reveal its exact current row and focus its Edit action. Disabled associations remain addressable. Navigation retains authored drafts and applies no association change.

Issues lists confirmations awaiting review alongside conflicts and failed deliveries. Opening a confirmation retains the fields and version already reviewed, including an uncertain submission that must be retried unchanged.

Workflow inbox notifications use the active language and open the exact confirmation or conflict through native entity navigation. Opening retains existing reviewed drafts and applies no command or read acknowledgement; source settlement owns automatic notification acknowledgement.

Choose a resource type and search by its business name. Paging, another search or a failed read preserves the explicitly selected target. Existing targets remain fixed while editing their workflow selection. Missing or unavailable resources show their reference and can be disabled. An association changed in another window requires explicit reload before saving.

Association drafts survive panel navigation. Saving freezes the selected target, definition, version and reviewed association revision under one request identity. An uncertain reply locks those fields; Retry exact submission retries that request even when the target or definition is unavailable or the association has changed. Pending requests remain accessible in Associations when their original row is absent. A known conflict requires explicit reload before another save.

Inspect event and output fields, required values and compensation before publishing. Switching an independent action clears its fixed input and related bindings. A paired action retains its confirmation-selected capability; restore its complete reviewed input explicitly. The binding list includes whole-input and missing-step references. Remove unsupported start filters and connection conditions before publication; removing conditions preserves the dependencies.

Run review shows frozen composition titles, reviewed versions, source suggestion names and business action names. Source read problems remain visible. Queue confirmations and compensation use the same native dialogs as event-triggered runs.

Imported template names and descriptions follow the active language until the user edits them. Lists, association choices, run names, editor headings and fields resolve the registered defaults for display; saved default keys and custom text remain unchanged.

Filter Events by keyword, source domain and a local calendar day. The timeline starts with today; clear the day to include all recorded dates. Keywords match event identities, readable event names and payload values. Open a recorded source to locate its current business resource; missing resources and unavailable providers remain visible as failures beside the event.

Search the node catalog by name or identifier, or expand Start events, Human reviews or Actions. Use Add step after a node to append at a terminal node or insert into one of its outgoing connections. A review and its paired action stay together. Expand event fields, outputs, input bindings or connections to inspect them.

External tasks appear in their own catalog group and expose their registered input and output fields. Run review shows the linked operation and external failures; open the operation for its waiting reason or business question. A workflow started by automation links back to that source operation.

Click a catalog capability to add it, or drag an event, action or confirmation to a chosen canvas position. Drop coordinates follow the current pan and zoom. Dropping an event replaces the trigger; dropping a confirmation also adds its paired action. Existing authored positions remain fixed, and unavailable capabilities cannot be dropped.

Conflict review retains the displayed evidence and ticket version while the dialog is open. A refreshed ticket disables the old decision. Reload the current version and select a decision again before continuing.

Review a saved one-off draft in One-off drafts. Inspect source names and current confirmation states, queued command order, inverses, fixed input and bindings. Edit the title, fixed values or existing binding paths, then save and wait for the saved version to load before approving it. An uncertain save or activation freezes the submission across panel navigation; retry it unchanged.

The conflict form can open a ticket-bound native assistant conversation. Immutable recommendations remain visible after their tool process collapses and open the same decision form. A current recommendation prefills its decision and resource version; it still requires an explicit application. A changed ticket blocks the old recommendation; reloading clears that decision before reviewing the current version.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Native resources observe the authoritative workflow service. The entry store retains navigation, unsubmitted field text, reviewed draft revisions and exact pending confirmation submissions. Closing and reopening a confirmation preserves its pending input until a known result settles it. The controlled canvas edits graph positions and connections; it never executes business commands. Confirmations show pinned plan metadata. Schema `title` and `x-enum-labels` contain qualified locale keys; `default` describes the provider's omission behavior without adding a field to the submission.

The canvas retains the original VerdScrolls Frame/Cell model and engine. Its registry installs the Workflow plugin and preserves its scene membership and geometry handlers while restricting business node edits. Native transactions constrain movement, deletion and connection editing; new and reconnected edges require the authoritative read-only connection check before updating the draft. Replies after a draft change or unmount cannot apply their candidate. The [owned-component distribution decision](../../../.agents/notes/implemented/process/2026-11-14-product-owned-canvas-distribution.md) covers the embedded proprietary packages.

Association submission uses `associateReviewed(commandId, input)` and the same renderer-created root store as navigation. Its controller retains only running promises, rejects admission before instance adoption or after deactivation, and drains requests before releasing the provider and main registration. Late replies cannot write a deactivated store or close a newer dialog. The main-store request is retained across panel navigation, not plugin unload or a full restart.

Client plugins can inject `trueNorthWorkflowNavigation` and call `openPending()` to select Issues. Pass `openPending(signal)` to consume an existing native navigation admission after an asynchronous confirmation; the service never replaces that signal with a new request. It uses the registered main store, preserves authoring and confirmation drafts, and returns `false` after its registration is inactive or a newer navigation supersedes it. Import its Context declaration from `@deepseek-ai/dsh-true-north-workflow-ui/client`; this entry performs no remote operation.

The inspector retains the authored step identity across field edits. Replacing a capability clears that step’s field drafts; restoring reviewed input clears the paired action’s fixed values and field drafts. Unrelated raw field drafts remain available.

Named resource queries use the shared native resource cache. Search, page navigation and explicit refresh read a new snapshot; queries do not continuously follow domain edits. Components retain query and selection intent, without a second cache of business records.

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

- Unsaved edits survive panel navigation, not a full restart. Scheduling requires a published time trigger; rerunning workflows that need a particular business event remains deferred. One-off review retains the authored source list, command order and confirmation choice; structural editing remains deferred.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
