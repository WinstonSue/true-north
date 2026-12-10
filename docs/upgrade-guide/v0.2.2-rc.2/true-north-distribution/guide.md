---
kind: upgrade-guide
description: The True North desktop distribution uses its own profile and data home instead of the former desktop host and native Agent adapters.
---

# True North desktop distribution

English | [中文](guide.zh.md)

## Change

Desktop uses the reserved `desktop` profile with the True North product composition. Use DSH model settings; former Codex, Claude Code and Cursor runtime settings are unused.

Packaged desktop data uses `TrueNorthDSH` under system application data; Harness data uses `harness` inside it. Development uses separate launcher directories. Former True North and official DSH data are untouched and not imported. Upstream updates and mandatory policy are disabled. Installers use `true-north-*` names and `app.truenorth.desktop` by default. Return through Dock after sign-in.

Inventory suggestions require confirmation before stock changes. Unknown outcomes retain their durable command identity. Conversations require `business/proposal` Session events; unsupported readers refuse them.

Expenses uses a fresh ledger with separate currencies. Alipay and WeChat imports preview rows; refunds and transfers require classification. AI suggestions require explicit currency. Committed import retries reuse receipts after restart without the original preview.

Ledger generation two atomically upgrades generation one, preserving records and receipts while adding durable transaction-event delivery. Older binaries refuse it. Forms, reviewed imports and Workflow actions share stable event identities across interrupted delivery.

Association providers register searchable resource kinds and validate enabled targets. Use the native picker. Custom clients retain a request identity for atomic `associateReviewed` results and matching `associationReceipt` reads. Changed selections require another identity. Reads never retry writes.

Business Workflow stores data separately from Agent orchestration. Published graphs retain capability metadata; native confirmations retain exact input and retry identity after restart. Compensation requires approval and pauses on resource-version conflicts. One-off queued writes require registered inverse commands before drafting.

Workflow generation six upgrades generations one–five, preserving runs and receipts and adding unique scheduled origins. Back up `workflow.sqlite` with the application closed; older binaries refuse it. `WorkflowPlan.origin` also includes `schedule`. Automation replaces the Workflow plugin card and combines workflows with tasks. Plans pin published time-trigger versions. Schedule domain three reads generations one/two and writes three on mutation; older readers refuse it. Clients must distinguish message and registered-execution entries and history. Executor receipts identify workflow runs without Session targets.

Custom Library clients must consume `document().contentHash` and pass that hash with the record revision to `documentImages()`. Changed Markdown requires reopening the document.

A committing suggestion can record `pendingReview` after an explicit, domain-validated continuation review. Custom clients use `reviewPending`; the original domain command identity remains fixed. Unsupported proposal readers refuse the new field.

Growth requires Session projections. `growth.create-todo` and `growth.decompose-item` confirmations can review Workflow associations. Install optional bundles explicitly. Deleting repeating templates keeps pending todos.

Custom profiles must mount both [conflict policies](../../../../packages/true-north/true-north-workflow-assist/README.md). Sessions require `workflow/conflict-assistance` events; unsupported readers refuse them.

## Migration

1. Keep old records; never reuse the former database directory.
2. Run `pnpm install`, then `pnpm dev` for desktop.
3. Configure the model provider in Settings. Former Agent settings do not populate these fields.
4. Verify True North sidebar branding, an empty account directory and unchanged old data.
