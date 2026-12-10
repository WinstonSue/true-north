---
description: "Use True North as a personal-affairs desktop distribution with native conversations, browser research and local business pages. The default personal assistant includes Native coding and Office tools."
kind: package-bundle
---

# @deepseek-ai/dsh-true-north-app

English | [中文](README.zh.md)

## Summary

Use True North as a personal-affairs desktop distribution with native conversations, browser research and local business pages. The default personal assistant includes Native coding and Office tools.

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

The reserved `desktop` profile layers this bundle after `dsh-base` and `dsh-desktop-app`. Personal remains the default. Standard, Minimal and PTC retain their own execution modes; PTC and Minimal follow the existing Coding Tools preference. Creator, plugin management and its market, plugin authoring and Cordis UI, official account UI, telemetry, log uploads and official branding are disabled.

Open Plugins in the sidebar for the built-in business pages. The [product directory reference](../true-north-ui/README.md) describes navigation and availability. The upstream plugin manager remains disabled.

Open the workbench from the brand row to browse or revisit open tabs while using a business page or conversation. The [right sidebar reference](../../client/ui-sidebar-right/README.md#the-expand-button) describes the shared workbench.

Automation provides Scheduled tasks, Workflows, Event rules, Operations and Connections beside Plugins and Inbox. Personal tasks run in True North; project coding and maintenance requests go through CodeNote, which delegates coding to T3. Keep existing scheduled instructions or bind a task to a published workflow with a time trigger. The selected version stays fixed; Run now, run history and native confirmation share the existing services. Creating or modifying a task requires an explicit user request. Delivery requires the application to remain running. The [Schedule user guide](../../../docs/user/guide/schedule.md) describes rules and destinations.

Feedback and `/feedback` write only to the local Session. Goals, plan review, background jobs, delegation, file and terminal views, changes, diffs and deliverables use the existing services. Navigation supports pinning, unpinning and folded views without plugin browsing or creation. Generic API-key onboarding follows the browser or Electron shell rules; the preview marketing notice stays disabled.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The patch registers the personal preset and native business plugins while leaving the upstream base and Web bundle definitions intact. Product data uses the independent True North data home. The profile owns feature selection rather than modifying the Agent loop. Personal declares the Standard Native plugin groups with `apply_patch` enabled and plugin-management tools excluded; PTC keeps its separate executor. Normal prompt assembly contributes tool, Skill, plan and Office guidance around the personal persona, with the Harness identity section disabled. Business proposals still require human confirmation, account recovery hints stay outside conversations, and sandbox permissions remain unchanged. The internal `workflow-conflict` preset keeps its restricted policy and is hidden only from user selection.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Product presentation](../true-north-ui/README.md)
- [Account service](../true-north-accounts/README.md)
- [Personal ledger](../true-north-expense/README.md)
- [Business workflow editor](../true-north-workflow-ui/README.md)

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the selected preset's Native or PTC tools, Skill-gated Office tools, Schedule authorization, business confirmation and ticket-bound conflict investigation.

#### KV Cache effect

The persona and tool roster stay stable for the profile. Compaction can replace retained history.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Former True North records and Sessions are not imported. Business workflows connect the ledger, inventory, Growth, bookmarks, documents and travel through registered native adapters. One-off AI drafts use separate human activation.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
