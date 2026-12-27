---
kind: upgrade-guide
description: 旧版无法读取每周任选的习惯，目标拆解也需要为习惯明确指定频率。
---

# 每周习惯的频率设置

[English](guide.md) | 中文

## 变更

旧版把目标拆解产生的习惯保存为每日重复。新版要求每条习惯建议带有频率规则。已有每日习惯在编辑前保持原样。新规则 `weeklyGoal` 按周一至周日的不同打卡日期计数，旧客户端无法读取。

## 迁移

1. 使用 SQLite 备份功能备份主设备上的 `TrueNorthDSH/harness/true-north/true-north.sqlite`。先升级主设备和连接的客户端，再保存周目标。
2. 旧习惯建议缺少规则时，先选择频率再确认。调用 `decompose_goal` 时，习惯的 `rule.repeatStartDate` 应与计划开始日一致。每周任选两天时，`repeatMode` 填 `weeklyGoal`，`repeatConfig.days` 填 2，`repeatEndMode` 填 `forever`。
3. 逐条核对原有习惯。选择「每周任选」后，系统撤下该习惯未完成的每日待办，保留已有打卡。对照训练日期核验周进度。若要回退旧版，先处理备份后新增的记录，再恢复兼容的备份。
