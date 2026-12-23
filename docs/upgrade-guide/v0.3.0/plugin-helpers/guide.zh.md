---
kind: upgrade-guide
description: 工具与调度插件改用子路径导出分页和重试标识函数。
---

# 从子路径导入工具与调度辅助函数

[English](guide.md) | 中文

## 变更

从包根入口导入 `boundedPage` 或 `ScheduleRequestId` 函数的插件作者需要更新导入路径。仅导入类型的代码仍然有效。

## 迁移

1. 将 `boundedPage` 的导入路径从 `@deepseek-ai/dsh-tools` 改为 `@deepseek-ai/dsh-tools/pipeline`。
2. 将 `ScheduleRequestId` 函数的导入路径从 `@deepseek-ai/dsh-schedule` 改为 `@deepseek-ai/dsh-schedule/client`。
3. 重新构建使用这些函数的插件，运行分页与调度创建测试。确认插件能加载，重试仍沿用原请求标识。
