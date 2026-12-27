---
description: "True North product composition, business services and native DSH presentation."
kind: package-group
---

# True North

English | [中文](README.zh.md)

## Summary

True North provides personal-affairs pages inside the native DSH application. This group separates product composition, business persistence and browser presentation; each package documents its own data and interaction rules.

Plugin pages adapt to the available panel width. Growth lists show selected records alongside the list, and Assets shows accounts beside account activity when space permits. Narrow panels stack these sections. Library keeps its folder navigation and limits the line length of text previews.

Accents highlight actions and selections. Blue signals activity or unread items, green completion, amber decisions or conflicts, and red failures, overdue work or overspending.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

-----

<a id="packages"></a>
## Packages

Choose the composition or domain owner below.

| Package | Role |
|---|---|
| [true-north-automation](true-north-automation/README.md) | Event rules, internal personal tasks, business questions and reviews |
| [true-north-automation-ui](true-north-automation-ui/README.md) | Native rules, operations and connections in Automation |
| [true-north-codenote](true-north-codenote/README.md) | Project requests through a published CodeNote protocol |
| [true-north-notification-delivery](true-north-notification-delivery/README.md) | Durable desktop, Feishu and Webhook notification delivery |
| [true-north-app](true-north-app/README.md) | Personal-affairs application composition |
| [true-north-client-core](true-north-client-core/README.md) | UI-free shared client logic, resources, stores, dictionaries and timeline folds |
| [true-north-ui](true-north-ui/README.md) | Product identity, built-in directory and native account forms |
| [true-north-notifications](true-north-notifications/README.md) | Persistent business inbox and resource-level mute |
| [true-north-notifications-ui](true-north-notifications-ui/README.md) | Native inbox and notification navigation |
| [true-north-resources](true-north-resources/README.md) | Current business records through native MCP resource tools |
| [true-north-accounts](true-north-accounts/README.md) | Local account metadata and explicit recovery hints |
| [true-north-expense](true-north-expense/README.md) | Personal transactions, budgets and reviewed bill imports |
| [true-north-expense-ui](true-north-expense-ui/README.md) | Native ledger, budget overview and import forms |
| [true-north-expense-agent](true-north-expense-agent/README.md) | Bounded ledger reads and proposal-only tools |
| [true-north-inventory](true-north-inventory/README.md) | Stock transactions and durable retry receipts |
| [true-north-inventory-ui](true-north-inventory-ui/README.md) | Native items, locations and movement views |
| [true-north-business](true-north-business/README.md) | Durable suggestions and confirmed domain commands |
| [true-north-workflow](true-north-workflow/README.md) | Published business graphs, exact confirmations and compensation |
| [true-north-workflow-ui](true-north-workflow-ui/README.md) | Native step and canvas authoring, runs and reviewed decisions |
| [true-north-workflow-agent](true-north-workflow-agent/README.md) | Current-conversation one-off drafts for human review |
| [true-north-workflow-assist](true-north-workflow-assist/README.md) | Ticket-bound conflict evidence and proposal-only assistance |
| [true-north-expense-workflow](true-north-expense-workflow/README.md) | Ledger booking and revision-checked workflow inverses |
| [true-north-business-ui](true-north-business-ui/README.md) | Conversation cards and shared review sidebar |
| [true-north-inventory-agent](true-north-inventory-agent/README.md) | Bounded stock reads and proposal-only tools |
| [true-north-inventory-workflow](true-north-inventory-workflow/README.md) | Inventory workflow actions and owned reversal movements |
| [true-north-growth](true-north-growth/README.md) | Goals, tasks, todos, habits and reminders |
| [true-north-growth-ui](true-north-growth-ui/README.md) | Organizers, calendars, timers and the original mind-map canvas |
| [true-north-growth-agent](true-north-growth-agent/README.md) | Growth queries and decomposition suggestions |
| [true-north-growth-workflow](true-north-growth-workflow/README.md) | Growth events, confirmed actions and workflow associations |
| [true-north-library](true-north-library/README.md) | Bookmarks, managed Markdown and offline images |
| [true-north-library-ui](true-north-library-ui/README.md) | Bookmark folders, documents and related records |
| [true-north-library-agent](true-north-library-agent/README.md) | Library queries and organization suggestions |
| [true-north-library-workflow](true-north-library-workflow/README.md) | Library events and confirmed workflow actions |
| [true-north-library-capture-ui](true-north-library-capture-ui/README.md) | Current-tab bookmark capture and registered article readers |
| [true-north-travel](true-north-travel/README.md) | Itineraries, legs, activities, purchases and preparation actions |
| [true-north-travel-ui](true-north-travel-ui/README.md) | Travel planning, related records and reviewed workflow launches |
| [true-north-travel-agent](true-north-travel-agent/README.md) | Travel queries and planning suggestions |
| [true-north-travel-workflow](true-north-travel-workflow/README.md) | Travel events and cross-domain workflow actions |

<a id="related-documentation"></a>
## Related documentation

- [Desktop application](../../apps/desktop/README.md) — native desktop carrier
- [DSH architecture](../../docs/architecture.md) — plugins and profile composition
- [Account directory](../../docs/subsystems/true-north-accounts.md), [business suggestions](../../docs/subsystems/true-north-business.md), [ledger](../../docs/subsystems/true-north-expense.md), [inventory](../../docs/subsystems/true-north-inventory.md) and [business workflows](../../docs/subsystems/true-north-workflow.md) — source-equivalent types and generated Cordis APIs

- [Business automation](../../docs/subsystems/true-north-automation.md) — durable rules, project operations and notification delivery

- [Client navigation types](../../docs/subsystems/true-north-client.md) — built-in directory entries and return controls

<a id="dev-note"></a>
## Dev Note

None.
