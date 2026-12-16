---
description: "True North work under consideration for desktop features, data recovery, architecture, and release verification."
---

# True North product roadmap

English | [中文](product-roadmap.zh.md)

This roadmap records follow-up items from the product and architecture review. Priorities, scope, and target releases are open for discussion.

## Contents

- [Desktop experience](#roadmap-desktop)
- [Data recovery and reliability](#roadmap-data)
- [Architecture and compatibility](#roadmap-architecture)
- [Engineering and release verification](#roadmap-engineering)

<a id="roadmap-desktop"></a>

## Desktop experience

- **Approval preferences and undo.** Extend quick approval for low-risk proposals with an opt-in “Always allow this type” preference. Define eligible actions and when users can undo a completed action. [Business proposals](subsystems/true-north-business.md)
- **CodeNote integration.** Evaluate a production CodeNote adapter so users can delegate coding tasks to T3 or another supported coding service and follow their progress. [CodeNote protocol](../packages/true-north/true-north-codenote/README.md)
- **Desktop visual verification.** Check Data and backup, proposal cards with quick actions, and refactored business pages in Electron with light and dark themes at narrow and wide window sizes.

<a id="roadmap-data"></a>

## Data recovery and reliability

- **Restore and migration.** Build on managed local backups by adding restore and export to a user-selected folder in Data and backup. Evaluate an encrypted archive for moving to a new machine that also carries session JSONL, provider credentials, and the account key. [Backup settings](../packages/true-north/true-north-ui/src/client/DataBackupSettings.tsx)
- **System-backed credential storage.** Evaluate the OS keychain or Electron `safeStorage` for the account recovery-hint encryption key and provider credentials. Define how existing `.accounts.key` and `.credentials.yaml` files migrate and how users recover data on a new machine. [Account data](subsystems/true-north-accounts.md)
- **Cross-domain references and startup recovery.** Decide when to remove or mark references invalid after deleting a trip, expense, or growth record. Cover workflows, notifications, and mute rules. Evaluate how workflow and automation startup can isolate and report a malformed historical row while continuing to load valid records.
- **SQLite driver consolidation.** Evaluate migrating the remaining TypeORM and `sqlite3` stores to `node:sqlite`. Verify compatibility with existing business and account databases and preserve transaction and migration behavior.

<a id="roadmap-architecture"></a>

## Architecture and compatibility

- **Workflow and automation consolidation.** Evaluate a shared scheduler, a simpler business action executor, and undo for the latest eligible action. Decide the future of published workflows, canvas editing, compensation, revision conflicts, conflict tickets, and assistance sessions before changing either runtime. Define the migration and upgrade guidance for existing data and configurations. [Workflows](subsystems/true-north-workflow.md), [automation](subsystems/true-north-automation.md)
- **Business package consolidation.** Evaluate grouping the current 37 packages into approximately 12–15 domain-oriented packages with Host and Client entry points and agent and workflow subpath exports. Map public import paths, workspace dependencies, and their migration before choosing package boundaries. [Business modules](../packages/true-north/README.md)
- **Plugin-owned session events.** Evaluate moving recognition of `business/proposal` and `workflow/conflict-assistance` from the upstream Session core's known-event list to plugin declarations. Preserve validation and readability of existing session logs. [Session format](session-format-status.md)

<a id="roadmap-engineering"></a>

## Engineering and release verification

- **Structured errors.** Adopt `HarnessError` for expected business failures that need a stable error code. Preserve remote error mapping and actionable messages.
- **Component maintenance.** Review remaining large business components, starting with inventory, and split them where editing, state, or presentation responsibilities can be isolated.
- **Review and CI.** Open a PR for the design-review changes and verify cross-platform CI and the `test:coverage` check before integration. [Testing](testing.md)
