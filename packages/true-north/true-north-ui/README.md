---
description: "Open built-in personal-affairs pages from one plugin directory inside the native DSH client. Search and filter account metadata, edit local records and explicitly display recovery hints."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-ui

English | [中文](README.zh.md)

## Summary

Open built-in personal-affairs pages from one plugin directory inside the native DSH client. Search and filter account metadata, edit local records and explicitly display recovery hints.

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

Only the host shows agent tool settings, data backup and maintenance controls. Enrolled browsers use the same business navigation.

Record tabs use the palette of the selected resource’s domain, including actions contributed by plugins.

The application bundle mounts this browser plugin beside the account service. Select All beside Favorites, then choose Accounts. Select a login URL to open it in a new Workbench Browser tab. Recovery hints are fetched only for a display or edit action, then cleared when the dialog closes.

All lists Growth, Assets, Inventory, Library, Travel and Accounts. Star a module to add it to Favorites. Growth and Assets appear by default. Drag or press Alt with the up or down arrow to reorder favorites. Order and collapse preferences stay on this device. Returning to the directory restores card focus. Sessions provides creation, search and archive filters. Pinned conversations appear first, followed by recent activity. Automation and Inbox remain independent controls at the bottom of the sidebar.

Domain pages register exact `tn://namespace/collection/id` navigation through the type-only `./client/navigation` entry. Each provider first reads the current record, then returns a synchronous view-only commit using its registered root-store actions. Native layout admission supersedes older reads. Provider removal cancels and drains those reads before the page releases its store. Missing records keep the current view; this operation never confirms a business command.

Type `@` in a conversation to find Growth goals and tasks or Travel trips by name. A selected reference retains its exact record address in the draft and becomes a clickable link in the sent message. Click a Growth, Expense, Inventory, Library or Travel resource link to view and act on the current record in the right workbench. Each plugin has one resource tab. **Open full page** locates the same record on its plugin page. The conversation draft stays in place. A missing record shows a notice and keeps the workbench record already displayed.

Settings → Agent tools hosts the existing Shell and Subagent forms, with their original limits, model authorization and save actions. The product declares their configuration slot and renders only these two contributions; the upstream plugin manager and market stay unavailable.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The browser plugin registers the existing compass mark and localized product name in native brand slots. The same name dictionary supplies the layout product-title provider, including live language changes; removing the plugin restores the shell title fallback. Account summaries follow native client resources and the Remote stream supervisor. The Host entry owns no business data.

The composer serializes each selected business reference as its displayed label and exact `tn:` address in the user message. The Agent can use its existing resource reads to resolve that address.

Business UI plugins inject `trueNorthPlugins` and register their directory entry after registering the original `main` panel. `register()` accepts the panel identity, order, locale-owned text and an icon Slot component; its disposer releases the entry, icon and sidebar ownership together. Contributions belong to the registering Cordis effect. Headers render the `trueNorth.plugins.back` factory with a callback to `openDirectory(panelId)`. The directory stores only return focus; each domain keeps its existing state and navigation providers. [Client types](../../../docs/subsystems/true-north-client.md) define these interfaces.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Application bundle](../true-north-app/README.md)
- [Account service](../true-north-accounts/README.md)

-----

<a id="model-experience"></a>
## Model Experience

None, as this plugin registers no Agent tools, prompt sections or Skills.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- This package requires the native shell and account Remote API. Recovery hints are local plaintext, and form drafts stay in the mounted page.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
