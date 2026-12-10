---
kind: upgrade-guide
description: "Workflow storage advances to generation 7 for asynchronous automation nodes; older binaries cannot open the upgraded database."
---

# Workflow storage for asynchronous automation

English | [中文](guide.zh.md)

## Change

True North upgrades its independent Workflow SQLite database to generation 7. Existing definitions, published graphs, runs, confirmations and receipts remain readable. Published graphs keep their original JSON and `schemaVersion: 1`. An older binary refuses the upgraded database; restoring an older application alone is insufficient for rollback.

Automation and notification delivery use separate new databases. Project requests go through CodeNote; this application does not connect to T3. A discovered CodeNote endpoint without the published project-operation protocol remains unavailable for submission.

Desktop runtime IPC advances to generation 5 for native notification delivery. Install or rebuild the main process and Host as one application bundle; the updater continues to install complete bundles.

## Migration

1. Close the running True North application. Before upgrading, back up the True North data directory, including the Workflow database and any SQLite sidecar files, as one consistent copy.
2. Start the updated application. Storage upgrades automatically. Open Automation and verify that existing workflows, runs and pending confirmations remain available.
3. Configure connections explicitly. Webhook destinations belong in credential references; business questions and execution permissions remain separate.
4. To return to an older application, close the updated application and restore the complete pre-upgrade data backup. Cancelling an operation does not undo business writes or project changes already committed by their owning service.
