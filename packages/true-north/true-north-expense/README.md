---
description: "Keep personal transactions and category budgets with separate totals for every currency. Preview Alipay and WeChat CSV or XLSX bills before selecting rows to import. Refunds and transfers require explicit classification. Confirmed commands retain retry receipts across restarts."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-expense

English | [中文](README.zh.md)

## Summary

Keep personal transactions and category budgets with separate totals for every currency. Preview Alipay and WeChat CSV or XLSX bills before selecting rows to import. Refunds and transfers require explicit classification. Confirmed commands retain retry receipts across restarts.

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

The True North bundle mounts the ledger with an absolute `databasePath` in its separate data home. Native forms and confirmation adapters submit one stable command identity with the exact reviewed input. A replay returns the original committed receipt; changing input under that identity is rejected. The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-true-north-expense) owns import limits and preview lifetime settings.

Known categories must match the transaction's income or expense type; budgets use expense categories. Custom category names remain allowed. These rules apply in the ledger executor, including confirmed suggestions.

When the shared inbox is available, startup synchronizes the selected monthly statement. Shanghai's last calendar day selects the current month from 00:00; other days select the previous month. The source checks month changes every `statementIntervalMs` (default 3600000 milliseconds), coalesces committed bookings, imports, deletions and currency changes for `statementDebounceMs` (default 50 milliseconds), and retries unchanged unconfirmed sends after `notificationRetryDelayMs` (default 1000 milliseconds). Each month has one source key; updates preserve read and mute state. Currency totals stay separate, including unknown currency, and an empty month still produces a statement. Its destination opens the existing Expense page without creating a statement business entity or Workflow event.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

One service owns SQLite and serializes reads and mutations. Each transaction commits financial records, its retry receipt and immutable transaction events together. Event storage failure rolls back the financial mutation. Pending booking, update and deletion facts retain their identities and order across restarts; consumers acknowledge them only after durable acceptance. Imported provider identities remain reserved after deletion. The server owns parsed amounts and dates; review can change classification only. Filters select transaction totals, while each budget retains spending over its complete category, currency and calendar window. Unknown currencies stay separate, and no operation converts money.

SQLite schema generation two adds the event outbox to a generation-one ledger atomically, preserving existing records and receipts. It does not reconstruct historical events. Older readers refuse the newer generation. The [Workflow adapter](../true-north-expense-workflow/README.md) owns event delivery and Workflow ancestry.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Types and Cordis API](../../../docs/subsystems/true-north-expense.md)
- [Application composition](../true-north-app/README.md)
- [Business confirmation](../true-north-business/README.md)
- [Expense tools](../true-north-expense-agent/README.md)

-----

<a id="model-experience"></a>
## Model Experience

None, as this package registers no Agent tools, prompts, Skills or Session events.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The ledger opens a fresh database and does not import former True North databases. Bill previews are ephemeral; committed import receipts and duplicate identities are durable. Recurring statement notifications and business Workflow contributions are not registered by this service.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
