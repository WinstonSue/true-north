---
description: "Manage items, location hierarchy and stock history in the native DSH client. Filter by text, category, low stock or archived state. Review a form before receiving, issuing or stocktaking; failed submissions retain the draft and display the next safe action."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-inventory-ui

English | [中文](README.zh.md)

## Summary

Manage items, location hierarchy and stock history in the native DSH client. Filter by text, category, low stock or archived state. Review a form before receiving, issuing or stocktaking; failed submissions retain the draft and display the next safe action.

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

The True North application bundle mounts this browser plugin beside the inventory service. Open Plugins in the sidebar and choose Inventory, then choose Items, Locations or Movements. Initial stock creates an inbound receipt. Archive preserves balances and history; restore an item before changing its stock. Locations with stock or children cannot be deleted.

Stock suggestions allow selecting an existing location or editing a location name, including a new one. The editor retains the reviewed balance version until the user changes the location or explicitly reviews current stock. The shared review form owns confirmation.

Open an inventory resource link in the conversation to view its current record. Item and location actions in the workbench use the inventory forms and retain a separate draft from the full page. Stock movement history is read-only.

```yaml
- id: true-north-inventory-ui
  name: '@deepseek-ai/dsh-true-north-inventory-ui'
```

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The plugin registers a built-in directory entry and native main-panel slot, typed English and Chinese dictionaries, and a client-resource provider. One Remote stream supplies committed inventory to all three views. A renderer-owned root store retains view choices, drafts and exact pending requests across panel changes. A transport failure freezes the submitted command for an identical retry; a business conflict retains the draft for review. Exact `tn://inventory/items/{id}`, `locations` and `movements` links read the current snapshot before selecting and focusing the matching row, including archived items, without submitting or replacing an unresolved form. Compensation rows identify the reversal and link to their immutable original movement.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Application bundle](../true-north-app/README.md) — product composition
- [Inventory service](../true-north-inventory/README.md) — stock transactions and persistence
- [Native inventory page](../true-north-inventory-ui/README.md) — user confirmation and recovery

-----

<a id="model-experience"></a>
## Model Experience

None, as this package registers no Agent tools, prompts, Skills or Session events.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The page has no independent shell and depends on native slots, resources and the generated inventory Remote API. Drafts survive main-entry remounts within the client runtime but are not persisted across client process exits. Shared suggestion confirmation and business Workflow editing run in their respective native panels.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
