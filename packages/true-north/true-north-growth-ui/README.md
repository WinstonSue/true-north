---
description: "Manage goals, tasks, todos, habits, repeats and focus history in native organizer pages. Switch between daily agendas, month calendars, status boards and the goal mind map. Review individual or selected decomposition suggestions and keep a floating timer running across page changes."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-growth-ui

English | [中文](README.zh.md)

## Summary

Manage goals, tasks, todos, habits, repeats and focus history in native organizer pages. Switch between daily agendas, month calendars, status boards and the goal mind map. Review individual or selected decomposition suggestions and keep a floating timer running across page changes.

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

Choose Any days per week to track one weekly agenda row. Once the target is met, check in again from Habits. The earliest configured alert is eligible when the days left including today are no greater than the remaining check-ins.

In All to-dos, restore any abandoned or completed occurrence to its planned date. You can also complete an abandoned item directly or edit a recorded completion time. Open a grouped overdue reminder to see outstanding occurrences from that source, or open a default-slot digest notification to jump to today's schedule, tasks or habits.

The decomposition workbench uses the growth palette for pending suggestions, selection and actions.

Open Growth from Plugins in the sidebar.

Mount with native Client slots, resources, locale, navigation and Business review. Entity links resolve the exact current record before changing the view. The workbench displays that record and opens an independent edit form. Form submission fixes its command identity; an unknown result freezes the same input for retry. Opening a form or suggestion never changes business records.

`focusDurationSeconds` defaults to the original 1500-second countdown. The Host publishes the validated setting through page bootstrap; each new timer fixes its duration and command identity. Opening waits for explicit start, pauses exclude elapsed time, and completion automatically submits the same time-recording operation used by manual finish. An unknown result freezes that request for explicit retry. A successful recording leaves the countdown visible and ready with a new command identity. Reset discards unsaved elapsed time while retaining the timer. Closing minimizes a running timer and hides a paused timer without discarding its progress. Page navigation keeps the shared timer; unloading stops unsaved ticking and drains an already submitted recording.

Tasks provide current-day agenda, month and all-task views. The agenda groups unfinished planned spans, actual completions and abandonments by the selected local day; overdue work appears only on today. The Sunday-first month opens task details with the expandable task hierarchy, status controls and focus timer. It prefills new tasks for the selected date. All-task filters combine planned-start bounds, direct goal, importance, urgency, status and keyword, with explicit reset; list and board remain available. Todo agendas likewise group actual completions and abandonments on the selected local day; their Sunday-first month opens occurrences and prefills new todos. All-todo filters combine planned dates, priorities, status and keyword. These views derive from the existing streamed records using the browser's local timezone.

Goals retain expandable ancestor paths while filtering by keyword, multiple statuses, type, importance, difficulty and overlapping planned dates. A selected goal's overview shows its own direct task and habit counts, description and dates. Detail links and contextual creation retain the selected parent. Choose Create with AI from the goal, task, todo or habit add menu to prepare an unsent conversation draft. Review and edit the proposed goal or habit before confirming. Dismissal creates no record. Switching creation types replaces the intact prompt in the current editor and keeps your notes and attachments.

Use the habit list to complete or mark the current check-in as missed. Both actions review the same exact todo occurrence and version. Missing or settled occurrences remain visible. Completing an individual overdue todo in any todo view offers planned-end, current or custom time, freezing the chosen instant for unknown retries. Batch completion uses the current time.

-----

Select Repeat when creating a standalone todo to use its planned date as the first occurrence. Open Manage repeats under Todos to edit or delete schedules. Todo and repeating-template forms expose optional published workflow choices. Restoring or deleting a todo reviews its affected plan versions and offers rollback, keep results or cancel. Delete the current occurrence in All todos to advance its repeating schedule. Delete the template in Manage repeats to stop future repeats and workflow triggers, keeping the pending todo and past occurrences. The domain receipt remains visible while an incomplete association is retried or re-reviewed. Suggestion review keeps the native Business proposal and command identity; decomposed todos open that same individual review from the group. Only actual pending confirmations open native Workflow review.

Tasks open grouped by goal. Start or resume work directly. Each group counts recorded task and subtask focus once, independently of visibility filters. The schedule groups open todos by overdue, today, tomorrow and later. Check a todo to complete it, reviewing the completion time for overdue items.

Today's agenda shows ordinary todos up to three days ahead. Repeats and habits default to today for daily rules, through Saturday for weekly rules, seven days ahead for monthly rules and thirty days ahead for yearly rules. Settings allow a separate fixed window per category. Open All or choose a date to find later items.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

One streamed domain snapshot supplies every view. The renderer owns the shared root store for navigation, unfinished commands and focus; the plugin never creates a parallel root instance. The goal map projects goal records into the proprietary VerdScrolls Frame/Cell model. Its registry installs the Mind plugin before creating render extensions. FrameCanvas owns its camera, text measurement and selection; only collapsed goal identities stay in the organizer view. Graph cells are not persisted. Session review reads native Business projections, preserving independent draft versions, accepted states and selected-only follow-up.

Task and todo calendars mark today with a white numeral on a solid pine-green rounded rectangle and `aria-current="date"`. Selected and hovered cells share a neutral background. Only the selected date has `aria-pressed="true"`.

The goal map uses readonly `FrameCanvas`, Mind extensions and the published text stylesheet. Stable node/branch identities and measured multi-root layout retain the complete forest when folding. Selection, pan, zoom, folding and double-click edit remain available; native context menus open edit, child/sibling creation, copy or delete review. Copy retains the parent and clears planned dates. The canvas shows the full goal forest independently of retained tree filters; record refresh preserves its camera and valid folds. Drag reparenting and keyboard node mutations remain disabled.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Growth domain](../true-north-growth/README.md)
- [Business confirmation](../true-north-business/README.md)
- [Workflow execution](../true-north-workflow/README.md)

-----

<a id="model-experience"></a>
## Model Experience

### Tools and results

#### What the model sees

The UI adds no model schemas. User-authored follow-up drafts enter model history only after native conversation submission. Human confirmations and their results use the Business-owned `business/proposal` Session event.

#### Token effect

The UI contributes no tool definition tokens; sending a selected follow-up adds the chosen text through the native composer.

#### KV Cache effect

Local navigation and unsent edits do not modify the model request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The focus countdown requires an open Client; it does not run as an operating-system background timer. Reminder settings stay in Growth; the shared inbox owns read and mute actions.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
