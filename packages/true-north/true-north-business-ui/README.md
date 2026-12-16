---
description: "Review every business suggestion independently beside its conversation. Edit and save a draft before explicitly applying it. Unknown submissions lock their reviewed values for safe retry, and external revisions preserve unsaved edits until the user chooses to reload."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-business-ui

English | [中文](README.zh.md)

## Summary

Review every business suggestion independently beside its conversation. Edit and save a draft before explicitly applying it. Unknown submissions lock their reviewed values for safe retry, and external revisions preserve unsaved edits until the user chooses to reload.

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

The review panel uses the proposal kind’s domain palette. Unrecognized domains use slate.

The True North bundle mounts the shared review panel. Domain UI plugins contribute their fields through the keyed editor slot. A missing editor disables confirmation. Chat cards and the right sidebar read the same native Session projection.

After a suggestion is applied, use **View saved record** to open its exact receipt in the workbench. The suggestion remains in its own tab, including when the saved record has been deleted.

When an applied suggestion opens the Workflow review page, the submitting docked review collapses and remains available in its tab. Reopen it to continue reading or to scroll through its result in a narrow window.

A domain can offer review of a remaining step while keeping already submitted business fields locked. Confirming that review does not run the command. An uncertain review keeps its exact submitted values for checking; the original confirmation stays unavailable until the saved review appears in the Session view.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

A Conversation definition retains one identity per proposal and publishes same-Turn identities for visible cards. Sidebar forms keep only unsaved user edits and the exact unconfirmed submission locally. Durable phases and receipts remain in the Session projection; components receive callbacks and framework data rather than services.

The optional `SuggestionEditorOwner.reviewPending(input)` callback submits against the displayed committing revision. The shared review owns error reporting and exact retries. A successful acknowledgement clears earlier draft and uncertain-confirmation fields; the form waits for that acknowledged revision before enabling continuation. Domain editors observe the new proposal revision instead of treating callback completion as a successful review.

Client domains register optional post-confirmation navigation through `trueNorthBusinessConfirmation.register(kind, continuation)`. The shared confirmation action admits navigation before the native remote call, then checks the returned proposal identity, kind and applied state. Its view lifetime aborts synchronously on detach. Unknown, rejected, stale or superseded results do not navigate, and observing an applied projection never starts a continuation. Duplicate acknowledgements retain only the current review owner's last handled command. Consumers check the supplied signal before each navigation commit. Callback failures are reported separately without altering a known business result; source unregistration and provider shutdown abort admission and drain accepted calls before releasing the service.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Application composition](../true-north-app/README.md)
- [Inventory transactions](../true-north-inventory/README.md)
- [Native inventory page](../true-north-inventory-ui/README.md)

-----

<a id="model-experience"></a>
## Model Experience

None, as native suggestion cards and review forms register no model input.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- A domain must register its own editor before the user can confirm its suggestions. An unknown command outcome cannot be dismissed or have its submitted business fields edited. A domain-supported continuation review may update only the remaining step that its validator permits.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
