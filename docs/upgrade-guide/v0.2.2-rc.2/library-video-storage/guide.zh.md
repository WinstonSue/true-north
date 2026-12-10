---
kind: upgrade-guide
description: Library 将 SQLite 数据库升级到第二代，旧版应用无法打开升级后的数据库。
---

# Library 视频存储

[English](guide.md) | 中文

## 变更

Library SQLite V2 新增受管视频，并保留 V1 条目、命令回执和删除标记。V1 应用会拒绝打开升级后的数据库。

## 迁移

1. 若需要保留回到 V1 的途径，请关闭应用并备份 `$DSH_HOME/true-north/library.sqlite`。自定义 profile 使用配置中的 `databasePath`。
2. 在更新后的应用中打开资料库，确认现有条目可以加载，并可以按**视频**筛选。
