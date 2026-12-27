---
kind: upgrade-guide
description: Older Growth readers cannot load flexible weekly habits and goal decomposition now requires explicit habit schedules.
---

# Weekly habit schedules

English | [中文](guide.zh.md)

## Change

Earlier versions saved habits from goal decomposition as daily occurrences. Each habit suggestion now needs a rule. Existing daily habits keep their schedule until edited. The new `weeklyGoal` rule counts distinct days from Monday through Sunday. Older clients cannot read this rule.

## Migration

1. Back up the primary device’s `TrueNorthDSH/harness/true-north/true-north.sqlite` using SQLite backup. Update the primary device and connected clients before saving weekly goals.
2. For pending habit suggestions without a rule, choose the frequency before confirming. In `decompose_goal`, set the habit’s `rule.repeatStartDate` to its planned date. For two flexible days, set `repeatMode` to `weeklyGoal`, `repeatConfig.days` to 2 and `repeatEndMode` to `forever`.
3. Review existing habits individually. Selecting **Any days per week** retires their open daily occurrences and keeps check-ins. Verify the weekly count against the training dates. Before reverting to an older version, restore a compatible backup and account for changes made since the backup.
