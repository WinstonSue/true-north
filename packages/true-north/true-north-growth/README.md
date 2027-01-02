---
description: "Organize linked goals, tasks, habits, recurring todos and focus history with revision-checked commands."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-growth

English | [中文](README.zh.md)

## Summary

Organize linked goals, tasks, habits, recurring todos and focus history. Reviewed commands preserve hierarchy rules, occurrence history and exact retry receipts across restarts. Recording focus never completes its associated todo.

Snapshots include the calendar time zone used for reminders and settlement. Clients connected to older hosts can use their local zone.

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

A weeklyGoal habit counts distinct local check-in dates from Monday through Sunday. Its repeatConfig.days is 1–7 and its end mode is forever. Completing the habit records one check-in. Restoring that check-in removes it. Switching to a weekly goal retires open occurrences and retains completed history.

Import `parseGrowthRepeatRule` from `@deepseek-ai/dsh-true-north-growth/recurrence`.

The read-only calendar includes ordinary, recurring and habit to-dos. It omits tasks and abandoned items. Completed occurrences keep their planned time with a check mark and no alarms. Future dates follow the schedule without creating records. Chinese holiday adjustments stop at the last supported year. The feed uses local wall time.

Mount the service with an absolute `databasePath` in the independent product data home. It creates schema generation three in an empty database, upgrades generations one and two additively, and refuses unsupported generations or unrelated tables. Generation-one receipts remain retryable without invented reversal history. `catchUpBatchSize` defaults to 200 recurring occurrences; `eventBatchSize` defaults to 100 pending facts.

Read `snapshot` or follow `watch`. Submit an explicitly reviewed `execute(command, commandId)` operation, retaining its exact identity and input until the result settles. The service returns `applied`, an unchanged `noop` retry, or a domain refusal with no partial mutation. A storage error requires the same retry identity. Edits, lifecycle transitions, deletions and decompositions carry the version the user reviewed.

Root goals must be visions. Child goals and tasks stay within parent date, importance and difficulty bounds; result goals contain only result goals. A task has exactly one direct parent. Habits can stand alone or link to active goals. Each owns one current occurrence. Completing or missing an occurrence advances its rule and streak counters atomically. Paused habits refuse occurrence settlement; recurring history cannot be reopened independently. Deleting the current repeating todo advances the template atomically. Deleting the template keeps past occurrences and detaches its pending todo as an ordinary todo with the same identity, status and reminder.

Manual todos may reference an existing goal or task and obey its date and importance bounds. Only the owning cycle creates habit or repeat occurrences. Todo completion accepts an optional ISO `doneAt`; omission uses admission time. Other lifecycle actions reject that field. The completion fact retains the chosen instant, and unchanged retries preserve its receipt.

Focus records can stand alone or attach to one task or unfinished todo. Todo focus requires a planned time range; point-time todos do not accept new focus links. Recorded duration must be positive integer seconds. All supported recurrence modes, month/year rules, ordinal dates, custom intervals and Chinese workday/rest-day calculations use the owned calendar parser.

`maintenanceIntervalMs` defaults to 60000 milliseconds; zero explicitly pauses automatic maintenance. `maintenanceRetryDelayMs` defaults to 1000 milliseconds and `timeZone` to `Asia/Shanghai`. Each admission fixes its instant and timezone, advances overdue cycles in batches and queues due reminders in one receipt transaction. A deleted current occurrence with a matching stored owner is skipped once when maintenance advances its template. Maintenance reports unverified references by template and leaves those templates unchanged. Unknown storage outcomes retain the original command and identity.

Reminder defaults have a separate revision and optional per-entity overrides. A `planStart` slot uses the record’s planned start; empty arrays disable those slots. Multiple unfinished default-reminder items of the same kind sharing one `(slotDate, slotTime)` coalesce into a single digest notification, and late catch-up admits only the latest elapsed slot per item for that day; single-item slots, `beforeEndMinutes` lead reminders and explicit per-entity overrides remain individual. `pendingNotifications` and `acknowledgeNotifications` separate durable due admission from external delivery. Slot identities survive delivery acknowledgement. An optional consumer recovers pending facts when the shared inbox becomes available and retries the same unconfirmed slot before acknowledging durable acceptance, including muted delivery. The shared inbox owns user read and mute state, using a day-scoped mute key for digests so ignoring one day does not silence later days; Growth retains historical slot suppression without a second dismissal command. `notificationRetryDelayMs` defaults to 1000 milliseconds.

Chinese holiday-adjusted workday/rest-day rules support 2024–2027. The dependency supplies 2024–2025; owned supplements follow the official [2026 notice](https://www.beijing.gov.cn/zhengce/zhengcefagui/202511/t20251104_4258873.html) and [2027 notice](https://www.gov.cn/zhengce/content/202611/content_7085101.htm). Missing annual data returns an explicit unsupported-calendar issue and leaves the complete occurrence transaction unchanged. Rules with a last date stop searching at that date and can finish without data for a later year. Monthly ordinal workday/rest-day categories retain their Monday–Friday/weekend definition.

`pendingEvents` reads an ordered bounded delivery batch. A consumer acknowledges the original identities only after durable acceptance. The service retains these facts independently of UI and Session lifetime.

A reviewed reversal restores the complete record set owned by its original receipt, including occurrence successors and habit counters. Every surviving version increases. Changed secondary effects refuse reversal; renewed review of the primary resource may retry with its current version and the original receipt identity. Creating decomposition children does not change their parent fields or version; genuine parent edits invalidate pending suggestions.

-----

Read `receipt(commandId)` to inspect the original committed SQLite result without executing or changing its command. A missing receipt differs from a failed read.

Individual task and todo reminders accept an optional `beforeEndMinutes` lead time. A task uses its absolute deadline and a todo uses its local planned end. The scheduler admits a slot once, before the deadline, and skips completed records.

Growth stores agenda preferences and reminders in separate revisioned settings. Changing visibility leaves occurrence generation, notifications and calendar counts intact.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Each record has its own collection, identity, optimistic version and validated JSON payload. One SQLite transaction commits related records, immutable facts and the successful command receipt. A later refusal rolls back earlier writes in the same decomposition or occurrence settlement. Soft-deleted identities remain reserved. An instance-owned admission chain serializes transactions and drains before database disposal.

The `/recurrence` parser validates stored rules and proposed habit schedules. Calendar calculations operate on validated variants, and each recurrence retains its current date and admitted occurrence count. Catch-up advances schedules in batches and keeps overdue occurrences open. Correcting an earlier occurrence never advances the cursor again. Streaks count distinct actual completion dates in the configured timezone. Each reminder slot groups overdue occurrences by source.

Maintenance stops timer pacing on unload and drains an admitted transaction before releasing the service. Repeated failures produce one report until recovery; uncertain admissions retain their original instant and command identity.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Domain types](src/types.ts)
- [Business confirmation](../true-north-business/README.md)
- [Workflow execution](../true-north-workflow/README.md)

-----

<a id="model-experience"></a>
## Model Experience

### Model-facing effects

#### What the model sees

This service contributes no prompt section or tool schema; `snapshot` and `execute` remain domain APIs. Domain tool plugins select and bound the records they expose to the model; user-confirmed command outcomes remain explicit.

#### Token effect

The service itself adds no model input tokens.

#### KV Cache effect

The service itself does not alter the model request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Shared inbox delivery waits while its optional provider is unavailable; due facts remain durable. Calendar years beyond the owned annual data require an explicit calendar update.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
