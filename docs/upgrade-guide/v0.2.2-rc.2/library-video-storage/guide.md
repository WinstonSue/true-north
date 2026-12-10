---
kind: upgrade-guide
description: Library upgrades its SQLite database to generation two, which earlier applications refuse to open.
---

# Library video storage

English | [中文](guide.zh.md)

## Change

Library SQLite V2 adds managed videos and preserves V1 items, command receipts and deletion markers. V1 applications refuse the upgraded database.

## Migration

1. Close the application and back up `$DSH_HOME/true-north/library.sqlite` if you need to return to V1. For a custom profile, use the configured `databasePath`.
2. Open Library in the updated application. Check that existing entries load and the **Videos** filter is available.
