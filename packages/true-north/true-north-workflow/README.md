---
description: "Publish business workflow graphs and retain exact execution identities across restarts. Review confirmation fields before their paired action runs. Resolve version conflicts before continuing or compensating committed changes."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-workflow

English | [中文](README.zh.md)

## Summary

Publish business workflow graphs and retain exact execution identities across restarts. Review confirmation fields before their paired action runs. Resolve version conflicts before continuing or compensating committed changes.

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

Import `OutboxRelay` from `@deepseek-ai/dsh-true-north-workflow/relay`.

Mount this service with an absolute `databasePath` in the product's separate data home. The [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-true-north-workflow) documents recovery and diagnostic limits. Business plugins register command, event, confirmation and template contributions as Cordis effects through `registerProvider`. Write handlers must atomically retain their own retry receipts with the business mutation. A published write step requires a registered inverse command; inverse inputs contain the resource URI and reviewed revision.

`associateReviewed` retains one exact user request identity, selection and known result in the same transaction as its association change. An unchanged retry returns that result after restart or later independent edits; changed values require a new reviewed identity and revision. These receipts grant no native inverse ownership. `associationReceipt` reads a known result only when the original selection matches; it never starts a retry. A completed source detachment accepts earlier reviewed revisions without changing the plan again; a new detachment still checks its current revision.

Business plugins register resource-kind names and bounded search/resolve handlers alongside their capabilities. The association API checks that an enabled target currently exists. A removed target returns `notFound`; an unavailable provider returns a resource failure. Disabling or removing an existing association remains possible without that provider. Search results distinguish no matches from failed reads.

One-off drafts reference existing suggestions through registered readers. Every queued write requires its registered inverse before drafting. `composeDraft` retains a stable creation identity; exact retries replay an untouched draft even when a reader is unavailable. `saveComposition` uses the reviewed revision. `activateComposition(id, revision, true)` freezes one explicitly approved run per revision. Its `origin` records the composition independently of published definitions, associations and events. Both queue endpoints and every referenced suggestion must have committed receipts before the queue starts. Optional first-command confirmations use native workspaces; subsequent commands run sequentially with stable per-step identities and the previous receipt available for bindings. Missing explicit source values stop the action instead of falling back to fixed fields. Native schema generation seven atomically upgrades generations one through six, retaining association receipts, immutable graphs and capability metadata, node state, command receipts and unique scheduled-invocation identities.

Save an editable graph, publish its validated version and associate a business resource with the latest or a pinned version. Domain events supply explicit ordered owner scopes. The first existing association wins; a disabled specific association suppresses parent fallback. Each matching event creates at most one plan for that association. Existing plans retain their published graph and capability metadata when a draft or provider changes.

Time-trigger definitions start with `schedule.due`. The Schedule adapter binds an explicit published version and starts a plan with `origin.kind = "schedule"`; the task owns that binding. Every invocation freezes the published graph and capability metadata in the same transaction as its nodes. An exact retry returns the original plan; changed content under the same invocation identity rejects. Publishing or changing a task cannot change an accepted run. Scheduled plans reuse confirmation, conflict and compensation behavior, without resource associations or synthetic domain events.

Host callers use `startPublished` to admit one authorized automation operation against an exact published version. The stable request retains its operation source and validated start payload, without creating a synthetic domain event or Session. Exact retries recover that same plan; changed input under the same identity rejects. Native confirmations and domain compensation retain their existing authority.

External steps register input and output schemas with durable `submit` and short `observe` handlers. The workflow freezes input and a stable request key before submission, retains the accepted reference and observes that same operation after restart. Waiting uses `waiting_external` and does not hold unrelated steps. Providers call `sourcesChanged` when their operation changes. Completion releases successors only after output validation; bindings can prefill a native confirmation workspace before a business write. Unknown outcomes and unavailable or changed providers remain visible and stop dependent work. Workflow shutdown preserves remote work; compensation never claims to undo it.

`committedEvents` reads business events in admission order without acknowledging domain deliveries. Consumers retain their own exclusive cursor; `nextCursor` names the last returned event and `headCursor` names the current high-water mark. Duplicate events do not advance either position. New subscriptions can start at that high-water mark; historical replay requires an explicit older cursor.

Confirmations freeze the exact reviewed input before invoking their paired command. An uncertain outcome keeps that input locked and retains its identity across restarts; a later unavailable provider or idempotency collision does not establish that the original write failed. Known no-write decisions allow correction. Conflict decisions and initial compensation require a reviewed revision; compensation also requires explicit confirmation. Provider removal stops new calls and drains admitted handlers before returning.

When the shared inbox is available, committed pending confirmations and open conflicts produce source-scoped notifications linking their exact records. Startup and inbox reload reconcile current Workflow history; settled records acknowledge existing notifications without creating completed reminders. Delivery failures retry after `notificationRetryDelayMs`. Disposal stops observations and drains the worker before either dependency unloads. Inbox read and mute choices survive reconciliation.

The `./diagnostic` entry exports `redactWorkflowDiagnostic` for stored diagnostics and model-facing inspection. It removes sensitive field names and bounds text and arrays using the caller's validated limits.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

An instance owns SQLite serialization, capability registration and recovery. Short transactions claim nodes and commit receipts; provider code executes outside the writer. Command contexts retain the first admission time across retries. Command receipts and their emitted events and delivery work commit together. Joins require every predecessor's validated output. Unknown outcomes, missing providers and unresolved conflicts pause new claims. Recovery reconciles already admitted actions even when another branch is paused. Compensation walks committed writes in reverse topological order with separate stable inverse identities; a conflict cannot be reported as a completed rollback. Caller-supplied creation identities replay only unchanged matching drafts. Native snapshots include current capability metadata, while execution plans retain their own pins; editor queries expose compatible predecessor fields and connection issues.

Host-only `associateOwned` and `reverseAssociationOwned` bind association effects to real admitted plan/node attempts. The association and private receipt commit together. Exact retries replay that receipt after restart or reversal; a changed request with the same key is rejected. Same-value external selections return no compensatable resource. Inverses require the original owner and unchanged association revision. Restoration increments the revision; reversing a new association disables its row. Later user edits remain intact on inverse retries. Snapshots and wire APIs exclude private receipts.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Types and Cordis API](../../../docs/subsystems/true-north-workflow.md)
- [Application composition](../true-north-app/README.md)
- [Business suggestions](../true-north-business/README.md)
- [Native agent workflows](../../workflow/workflow/README.md)

-----

<a id="model-experience"></a>
## Model Experience

None, as this service registers no Agent tools, prompts, Skills or Session events.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- One-off drafting and review use the [Agent tools](../true-north-workflow-agent/README.md) and [native UI](../true-north-workflow-ui/README.md). Registered source owners notify `sourcesChanged` after suggestions change; recovery also refreshes pending sources. Already adopted receipts remain frozen. Compensation reverses only this run's queued writes; external confirmations retain their own owner.
- This service opens fresh product storage; it does not import former True North workflow databases. The native editor and domain contribution adapters live in their owning packages.
- Publication permits unconditional command and paired confirmation nodes. Filters, conditional edges and standalone event or interaction steps remain draft-only. Runtime schema changes stop affected execution until the original capability is restored or the user resolves the plan.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
