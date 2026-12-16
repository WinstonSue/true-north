---
description: "Manage personal transactions, budgets and statements inside the native client. Filter ledger totals, assign currencies without conversion and preview bills before importing reviewed rows. Forms retain an unconfirmed submission for an exact retry."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-expense-ui

English | [中文](README.zh.md)

## Summary

Manage personal transactions, budgets and statements inside the native client. Filter ledger totals, assign currencies without conversion and preview bills before importing reviewed rows. Forms retain an unconfirmed submission for an exact retry.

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

Open Plugins in the True North sidebar, then choose Assets. Transaction and budget forms submit only after Save. Import bills previews the selected statement without writing money records; only ambiguous matches need review. AI suggestions open in the shared review sidebar, where users can edit details and change the CNY default before confirmation. The review page keeps the statement in memory only. Escape leaves the review open. Leaving or replacing the preview requires confirmation. A failed refresh retains the previous preview. Batch edits use a separate selection within the current filter.

In Assets → Rules, edit priorities, duplicate or restore built-in rules, manage account aliases and set preferred currencies. Test a rule against imported transactions or open a matched rule in the preview. Save as rule creates an editable suggestion. After testing, apply it to this batch alone or save it for future imports. Both refresh the preview. Transit and campus top-ups count as spending. Choose a transfer target to track merchant credit separately.

Choose Credit card or Huabei when adding an account. Enter debt as a positive amount or a surplus as a negative amount. Repay moves funds from a same-currency account. Net assets exclude accounts awaiting their first balance. A statement can identify Huabei or a bank credit card by bank and last four digits. Check ambiguous cards or split payments before import.

Edit a rule to specify a tracked withdrawal account, a refund order marker or additional exact success statuses. In the refund rule, separate names of one merchant with `|` and choose whether to skip fully reversed closed orders. The reason filter counts pending reviews. In the preview, keep the original purchase selected alongside its refund if both are new. If the purchase is missing, include it in the statement or import it first.

Open a linked transaction or budget in the workbench to edit that record with the ledger's versioned form. The workbench keeps its own draft and updates the summary after saving. Add an account with its current balance and time. A unique matching payment method preselects the account during import. Review both endpoints together and enter missing balances after import. The journal, transactions and statistics show spending in red and income in green. Statistics groups monthly totals and spending categories by currency. Open More filters for category, tags and date range. Collapsing the filters keeps them applied. Refunds appear in green. Transfers and reconciliations stay neutral. Account and transaction forms offer common currencies and custom three-letter codes. Archive only zero-balance accounts.

Edit the type and category of ready or review-required bill rows individually, or apply a classification to selected rows across pages. Invalid and duplicate rows stay unavailable. These edits preserve the server-owned amounts and dates. An uncertain import locks both editing paths and retries the exact reviewed submission.

AI suggestion review accepts a custom category and offers existing matching categories as suggestions. Manual transaction and budget forms keep their fixed selectors. A successful expense confirmation opens pending Workflow reviews only while its original view and navigation admission remain active; a newer navigation or closed review prevents a late redirect.

Overview budget cards show the monthly or yearly period and the complete usage percentage. Spending above the budget has an explicit exceeded state; only the progress indicator is capped at its maximum.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The plugin registers native navigation, filtered resources and ledger-owned confirmation fields. The Host supplies totals, options and budget spending. A renderer-owned root store retains form edits, bill previews, reviewed selections and exact pending requests across panel changes; an unconfirmed reply freezes its original input and command identity for retry. Raw upload files remain local to the mounted file chooser. Import selections carry server row identities and reviewed classifications and account choices. Exact transaction and budget links read the full current snapshot, clear filters and reveal the matching page and row without confirming or replacing an unresolved submission.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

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

- Pagination limits rendered rows, while each live resource still contains the complete matching ledger snapshot. A bill preview expires at its displayed time and is not restored after a Host restart.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
