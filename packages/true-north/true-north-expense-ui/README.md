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

Open Plugins in the True North sidebar, then choose Expenses. Transaction and budget forms submit only after Save. Import bills previews the selected statement without writing money records; special rows require explicit type and category choices. AI suggestions open in the shared review sidebar, where users can edit details and choose a missing currency before confirmation.

Open a linked transaction or budget in the workbench to edit that record with the ledger's versioned form. The workbench keeps its own draft and updates the summary after saving.

Edit the type and category of ready or review-required bill rows individually, or apply a classification to selected rows across pages. Invalid and duplicate rows stay unavailable. These edits preserve the server-owned amounts and dates. An uncertain import locks both editing paths and retries the exact reviewed submission.

AI suggestion review accepts a custom category and offers existing matching categories as suggestions. Manual transaction and budget forms keep their fixed selectors. A successful expense confirmation opens pending Workflow reviews only while its original view and navigation admission remain active; a newer navigation or closed review prevents a late redirect.

Overview budget cards show the monthly or yearly period and the complete usage percentage. Spending above the budget has an explicit exceeded state; only the progress indicator is capped at its maximum.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The plugin registers native navigation, filtered resources and ledger-owned confirmation fields. The Host supplies totals, options and budget spending. A renderer-owned root store retains form edits, bill previews, reviewed selections and exact pending requests across panel changes; an unconfirmed reply freezes its original input and command identity for retry. Raw upload files remain local to the mounted file chooser. Import selections carry server row identities and classification overrides only. Exact transaction and budget links read the full current snapshot, clear filters and reveal the matching page and row without confirming or replacing an unresolved submission.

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
