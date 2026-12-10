---
description: "Plan complete itineraries and review travel decisions through native controls. Preserve reviewed fields and exact retries across panel remounts."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-travel-ui

English | [中文](README.zh.md)

## Summary

Plan complete itineraries and review travel decisions through native controls. Preserve reviewed fields and exact retries across panel remounts.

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

Open Travel from Plugins in the native sidebar to manage itineraries, ordered routes, activities, purchases and preparation actions. When creating an itinerary or reviewing an Agent suggestion, choose Add action under Preparation actions to add a general action or a purchase. A general action can link to a purchase. Date fields retain the written local calendar time.

The itinerary list shows how many purchases are secured, how many preparation actions are complete, and the amount linked to ledger entries.

Open a Travel link from a conversation to review the exact record in the Workbench. Choose Edit to review and save the selected itinerary, leg, activity, purchase or preparation action. Its draft is independent of the full Travel page and the Workbench refreshes the record after saving.

Paste itinerary text to open the native assistant with the original help text and notes prepared as a conversation draft. Sending that draft asks for a suggestion; saving still requires Business confirmation. After adoption, Open saved itinerary follows the applied receipt's exact resource URI. A missing record produces a visible navigation message.

Overview shows the next planned transport leg, the first five pending preparation actions and synchronization problems. Its ledger total includes purchases whose accounting state is linked, independently of payment status. Record cards show the specific synchronization reason.

Edits and deletion require explicit confirmation with the displayed resource versions. A conflict keeps the reviewed draft until the user reloads current data. Unknown transport outcomes freeze the command identity and fields; retry submits the unchanged request, including after closing and reopening the panel.

Choose **Create a to-do for travel preparation** to add a linked to-do, or **Record a travel expense** to add a paid CNY purchase to the ledger. Completing the linked to-do updates travel preparation. Undo removes the records and links created by those steps; undoing completion restores the trip items it changed and leaves the to-do completed. Each action requires a matching published workflow, which is saved for the travel item before the action starts. An uncertain association result retains the original reviewed selection for receipt lookup or exact retry.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Renderer-owned state retains drafts separately from committed resource streams. Domain-specific form builders capture child and parent revisions explicitly. The page uses native buttons, inputs, modals, locale dictionaries and CSS tokens; Business retains suggestion confirmation authority.

One main registration adopts the renderer-created root instance; its controller retains only the running Promise. The root store owns the fixed association identity, input, attempted state and known receipt, plus the original domain command identity. An uncertain association is read through `associationReceipt` and retried through `associateReviewed` only when no receipt exists. A known association success precedes domain execution; later domain retries keep its original identity and do not repeat the association. Known failures permit a fresh reviewed request. Unloading stops admission and drains either stage before releasing main; late replies cannot mutate the retired root.

Travel resource location resolves the exact itinerary and tab, then focuses the corresponding committed row without replacing an unresolved draft. Missing records return no location.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Travel data](../true-north-travel/README.md)
- [Travel tools](../true-north-travel-agent/README.md)
- [Travel Workflow](../true-north-travel-workflow/README.md)

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through native conversation submission of the localized help and pasted text prepared by the explicit draft action, with the ordinary Session recorder owning model input.

#### KV Cache effect

Pasted input adds to the user message; native tool definitions remain unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- External resource URIs and revisions remain visible. Navigation into other domains is owned by the common product navigation registry. A request does not by itself establish a downstream task or ledger link.
- Reviewed UI requests survive panel navigation, not plugin unload or a full restart.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
