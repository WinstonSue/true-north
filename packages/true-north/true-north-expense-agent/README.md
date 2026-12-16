---
description: "Read income, expenses, budgets and currency-separated totals without modifying the ledger. Propose transactions for user review and confirmation. A review without an explicit currency preselects CNY. Confirm the amount and currency before booking."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-expense-agent

English | [中文](README.zh.md)

## Summary

Read income, expenses, budgets and currency-separated totals without modifying the ledger. Propose transactions for user review and confirmation. A review without an explicit currency preselects CNY. Confirm the amount and currency before booking.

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

Mount this plugin beside the ledger, tools and business confirmation services, as the True North bundle does. `maxResults` defaults to 50 and `maxOutputBytes` to 16384; the complete JSON page, pagination and oversized-record omissions share that byte budget. Read category options before selecting a category. The user can assign a matching account during confirmation. Model queries do not include account balances.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Tools read committed ledger snapshots or append a proposal to the current Session. Proposal creation fixes the default transaction instant once. The confirmation executor requires a currency, forwards reviewed fields and a durable command identity to the ledger, and translates its receipt. Unloading the plugin removes tools and confirmation authority.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Application composition](../true-north-app/README.md)
- [Business confirmation](../true-north-business/README.md)
- [Native ledger page](../true-north-expense-ui/README.md)

-----

<a id="model-experience"></a>
## Model Experience

### Tools and results

#### What the model sees

The generated [expense tool schemas](../../../docs/tool-catalog.md#deepseek-aidsh-true-north-expense-agent) expose `read_expenses` and `suggest_transaction`. Successful suggestions return `suggestionId` and `state: awaiting_confirmation`; this acknowledges a proposal, not a financial write. User decisions use the [business confirmation service](../true-north-business/README.md).

#### Token effect

Two stable schemas join requests. Query results stay within the complete-response byte budget; suggestion results and confirmation notices remain in history until compaction.

#### KV Cache effect

Tool definitions retain a stable prefix; calls, results and user decisions append to history.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- These tools create transaction suggestions only; they do not propose budgets or import bills. Reads omit oversized records with explicit ids, and never combine currencies. Currency evidence must be explicit rather than inferred from language or location.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
