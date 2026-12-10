---
kind: upgrade-guide
description: "Desktop Browser replaces temporary workspace partitions with one persistent website session shared by all projects."
---

# Desktop Browser shares a persistent website session

English | [中文](guide.zh.md)

## Change

Desktop Browser uses `WebContentsView` and one persistent `persist:embedded-browser` partition. Website cookies and storage are shared across projects and retained across application restarts according to the site's expiry rules. Previously, workspace partitions were separate and temporary. The application document and Platform account pages still use separate sessions.

Saved tab addresses and titles keep their existing format. Page memory, forms and native navigation history are not restored after restarting; saved pages still wait for an explicit Restore or Reload action.

## Migration

1. Restart Desktop after upgrading. Existing temporary website sessions are not copied into the persistent partition.
2. Restore a Browser page and sign in again if required. All projects now use that website account; a website sign-out also applies across projects.
3. Restart Desktop and restore the same page to verify that a still-valid website login remains available. No Session-log or database migration is required.
