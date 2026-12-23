---
kind: upgrade-guide
description: The tools and schedule plugins now expose pagination and retry identity helpers through subpaths.
---

# Import tool and schedule helpers from subpaths

English | [中文](guide.zh.md)

## Change

Plugin authors importing `boundedPage` or the `ScheduleRequestId` function from a package root must change their imports. Type-only imports remain valid.

## Migration

1. Move `boundedPage` from `@deepseek-ai/dsh-tools` to `@deepseek-ai/dsh-tools/pipeline`.
2. Move the `ScheduleRequestId` function from `@deepseek-ai/dsh-schedule` to `@deepseek-ai/dsh-schedule/client`.
3. Rebuild the consuming plugin and run its pagination and schedule creation tests. Confirm that the plugin loads and retries retain the original request ID.
