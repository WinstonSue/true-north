---
description: "Read current organizer, ledger, inventory, bookmark and travel resources through native MCP resource tools. Discover records in bounded pages and retain current versions separately from recorded workflow evidence."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-resources

English | [中文](README.zh.md)

## Summary

Read current organizer, ledger, inventory, bookmark and travel resources without changing business records or workflow tickets. Discover resources and URI templates in bounded pages through the native MCP resource tools. Current resource versions remain separate from the evidence recorded by a workflow conflict. Missing records, unavailable domain plugins and oversized complete reads produce distinct failures.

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

Mount this plugin beside the native MCP resource service and any available Growth, Expense, Inventory, Library or Travel service. Use the fixed server name `true-north` with `list_mcp_resources`, `list_mcp_resource_templates` and `read_mcp_resource`. Follow `nextCursor` until absent. Each discovery response names unavailable domains and explicitly identifies records omitted for the output budget. Accounts contributes no resources.

Read a discovered URI to retrieve the current complete JSON record. Deletion reports `RESOURCE_NOT_FOUND`; an absent or unloaded domain reports `RESOURCE_PROVIDER_UNAVAILABLE`. An oversized complete read reports `RESOURCE_OUTPUT_TOO_LARGE`, so the user can inspect that record on its domain page. Resource reads do not confirm suggestions, execute commands, resolve conflicts or create business receipts.

`pageSize` limits the records considered per discovery page, including omissions; its default is 50. `maxOutputBytes` limits the complete returned model text, including native MCP attribution; its default is 16384 UTF-8 bytes. Discovery orders records by URI. Each continuation reads current data, so a changed collection can change later pages; restart discovery when a complete updated list is required.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The business package owns domain adapters and original URI rules. The generic MCP service supplies tool definitions, scoped provider lookup and Session result logging. Adapters use committed domain read APIs and serialize complete JSON values. Editable records carry their actual revisions; immutable inventory movements retain their stable identities and before/after quantities. This package retains no database or Agent runtime.

Each optional domain injection owns one reader generation. Removal stops admission, aborts the generation and drains accepted reads before releasing its domain service. Removing the resource plugin aborts and drains all reads before releasing its MCP registration. Caller cancellation does not release a database operation before that operation settles. Discovery failures also wait for every read that request admitted. Active domain failures remain visible, and unexpected failures retain their causes under `RESOURCE_READ_FAILED`.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Native MCP resources](../../mcp/mcp-resources/README.md)
- [Conflict assistance](../true-north-workflow-assist/README.md)
- [Application composition](../true-north-app/README.md)

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the native MCP resource service that publishes the fixed server name and logs bounded JSON responses, omissions and continuation cursors through its existing resource tools.

#### KV Cache effect

The native MCP resource service publishes the available server name in its existing prompt section. Resource contents enter model history only when the model calls a resource tool.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- This package provides the original resource collections. It does not expose document bodies, arbitrary local files, account entries or a separate Agent run-status interface.
- A resource response is a current domain read, not a transaction spanning the resource and its older workflow ticket. The human decision executor retains responsibility for its final revision checks.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
