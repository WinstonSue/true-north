---
description: "Track physical household items, storage locations and stock movements. Stocktakes, receipts and issues update balances atomically. Version checks detect stale edits, and durable command identities prevent duplicate writes after a retry."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-inventory

English | [中文](README.zh.md)

## Summary

Track physical household items, storage locations and stock movements. Stocktakes, receipts and issues update balances atomically. Version checks detect stale edits, and durable command identities prevent duplicate writes after a retry.

When the snapshot advertises `canTransfer`, `transferStock` checks the source and destination balance revisions before recording both movements under a single command ID. A conflict leaves both balances unchanged.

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

The True North application bundle mounts this service with an absolute `databasePath`. The native inventory page submits explicit commands through the generated Remote API. Each submission keeps one command identity until its result is known. Reusing that identity with changed input is rejected; replaying a committed command returns its original receipt without another movement.

```yaml
- id: true-north-inventory
  name: '@deepseek-ai/dsh-true-north-inventory'
  config:
    databasePath: !!js dshHomePath('true-north', 'inventory.sqlite')
```

`databasePath` is required and must be absolute. The service refuses unsupported schema versions.

Native database generations advance monotonically. Generation two retains every generation-one row and retry receipt, returning explicit null ownership fields for historical movements. It infers no compensation authority for old history and opens no former True North database.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

One service instance owns the SQLite connection and serializes reads and transactions. A transaction commits the balance, immutable movement and retry receipt together. Observers receive snapshots only after commit. Plugin disposal stops observers, waits for queued operations and closes the database. Item totals and low-stock suggestions derive from committed balances.

Every stock change also advances the item revision and commits source facts with its movements and receipt. The same-process Workflow adapter supplies actual plan and node ownership through `executeOwned`; wire `execute` accepts no owner. Compensation requires matching source receipts and reviewed revisions, appends inverse movements and retains originals. Independent intervening changes block old inverses; neutralized later steps in the same plan require complete durable evidence.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Types and Cordis API](../../../docs/subsystems/true-north-inventory.md)
- [Application bundle](../true-north-app/README.md) — product composition
- [Inventory Workflow](../true-north-inventory-workflow/README.md) — source events and reviewed inverse commands
- [Native inventory page](../true-north-inventory-ui/README.md) — user confirmation and recovery

-----

<a id="model-experience"></a>
## Model Experience

None, as this package registers no Agent tools, prompts, Skills or Session events.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The service stores physical quantities only; it has no financial accounting or shopping-order integration. It opens a fresh product database and does not import former True North files. The business Workflow adapter and AI suggestion tools are separate consumers and are not registered by this package.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
