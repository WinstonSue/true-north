---
description: "Use True North as a personal-affairs desktop distribution with native conversations, browser research and local business pages. The default personal assistant offers business tools and loads Office tools on demand."
kind: package-bundle
---

# @deepseek-ai/dsh-true-north-app

English | [中文](README.zh.md)

## Summary

Use True North as a personal-affairs desktop distribution with native conversations, browser research and local business pages. The default personal assistant offers business tools and loads Office tools on demand.

Paired devices can review their own desktop captures for 30 minutes. Only confirmation of the reviewed version saves a Library item. Set `TRUE_NORTH_DISABLE_DEVICE_CAPTURE=1` before desktop startup to disable capture while retaining bookmark creation.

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

**Remote access and upgrades.** Upgrading leaves remote access off. No database migration, account, password or background service is required. One Desktop owns the data and executes all agent actions. Closing its window keeps it available. Quitting the app stops all connections and discards unused invitations. Restart restores configured listeners and unexpired authorizations. The separate iPhone calendar and push setup is unchanged.

1. On the host open Settings → Remote access. Choose a trusted private IPv4 address and port (default 8743). For a local certificate, export the public root to Downloads, transfer it securely, compare its SHA-256 fingerprint with the host and trust it on the other computer. Trusting a root affects all sites. Never copy the private key or bypass certificate errors. Alternatively select an existing PEM certificate chain and private key on the host and use a matching DNS name.
2. For Tailscale, either bind the private adapter address or select Tailscale Serve, enter the full machine name ending in `.ts.net` and enable the loopback upstream. Run the displayed Serve command on the host only after checking existing Serve routes. Keep Funnel disabled. Check the tailnet rules, host firewall and HTTPS address from the other computer. An active upstream alone does not verify the external route.
3. Copy a one-time link and open it in the intended desktop browser within five minutes. A new link invalidates the previous invitation. Anyone who redeems it can operate agents and read files accessible to the host, including files outside workspaces. Bookmark the clean HTTPS address. The browser cookie lasts 30 days by default. A different browser profile, changed address, cleared cookie or expired grant needs a fresh link. Use the install command in Chrome or Edge and choose to open the app in a separate window.
4. Refresh the device list to inspect connections, rename a browser or revoke access. Stopping access retains grants. The browser can sign out under Remote access. Offline startup shows a retry page after the first successful worker installation. Only public resources are cached by the worker. Save pending input before accepting an update. Check the host, network address, port and certificate if reconnection fails.
5. To roll back remote access, revoke all browsers, stop access and remove the dedicated Serve route and public root from clients. Existing business data stays on the host. Never run two hosts against the same data directory.

Paired desktop windows can capture articles and videos from the web preview. The client downloads and verifies the video locally. Confirm and save uploads it over the authenticated HTTPS connection. The host checks the size and SHA-256 digest before storing it in its Library. Both desktops must support video capture.

The reserved `desktop` profile layers this bundle after `dsh-base` and `dsh-desktop-app`. Personal remains the default. Standard, Minimal and PTC retain their own execution modes; PTC and Minimal follow the existing Coding Tools preference. Creator, plugin management and its market, plugin authoring and Cordis UI, official account UI, telemetry, log uploads and official branding are disabled. Ledger generation three retains financial receipts during history pruning so delayed retries cannot post twice.

Select All beside Favorites to browse the built-in modules. The [product directory reference](../true-north-ui/README.md) describes navigation and availability. The upstream plugin manager remains disabled.

Open the workbench from the brand row to browse or revisit open tabs while using a business page or conversation. The [right sidebar reference](../../client/ui-sidebar-right/README.md#the-expand-button) describes the shared workbench.

Open Automation at the bottom of the sidebar for Scheduled tasks, Workflows, Event rules, Run history and Connections. The adjacent bell opens Inbox. Personal tasks run in True North; project coding and maintenance requests go through CodeNote, which delegates coding to T3. Keep existing scheduled instructions or bind a task to a published workflow with a time trigger. The selected version stays fixed; Run now, run history and native confirmation share the existing services. Creating or modifying a task requires an explicit user request. Delivery requires the application to remain running. The [Schedule user guide](../../../docs/user/guide/schedule.md) describes rules and destinations.

Feedback and `/feedback` write only to the local Session. Goals, plan review, background jobs, delegation, file and terminal views, changes, diffs and deliverables use the existing services. Start a conversation from Sessions. History shows pinned conversations and recent activity across workspaces, with search and archive filters. Generic API-key onboarding follows the browser or Electron shell rules; the preview marketing notice stays disabled.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Within one Cordis context, `ctx.trueNorthSqliteLock.serialize(databasePath, work)` queues initialization and writes by resolved database path. A failed operation leaves the next one free to run. The serializer releases each empty queue.

Online backups and retention use the same `sqlite3` library as the domain connections. A separate SQLite library in the same process can unlink a live WAL on close and lose later commits on restart.

The patch registers the personal preset and native business plugins while leaving the upstream base and Web bundle definitions intact. Product data uses the independent True North data home. The profile owns feature selection rather than modifying the Agent loop. Personal exposes business tools and activates Office tools through the Office skill. Use Standard or PTC for coding and plan approval. Manage scheduled tasks through Automation. In Personal, historical calls to `schedule_list` and `exit_plan_mode` return `UNKNOWN_TOOL`. Coding presets exclude personal goal and habit suggestion tools. Business proposals still require human confirmation, account recovery hints stay outside conversations, and sandbox permissions remain unchanged. The internal `workflow-conflict` preset keeps its restricted policy and is hidden only from user selection.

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
