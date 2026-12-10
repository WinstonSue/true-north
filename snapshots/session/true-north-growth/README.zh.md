# Growth 录制 Session

[English](README.md) | 中文

本案例拥有一份当前写入版本的 Session 及真实提示词、工具参数侧车。已发布的 `headless` profile 加载普通场景插件，不使用额外的应用入口或人工编写的 Session JSONL。

录制 provider 依次输出原生层级读取、一次包含三项的拆解，以及保存后领域状态的读取。`decisions.mjs` 执行明确的人工编辑，分别确认两项建议、重试一次确认，并忽略第三项。它将真实 Session 写入器持久化后读取日志，构建新的原生 `Session`，验证恢复后的 Business 投影，再排入下一轮用户消息。`verify.mjs` 独立读取 SQLite，检查父级关联、已编辑标题、未采纳重复项和精确回执数量。

`clock.mjs` 在独立子进程中固定 Date，并通过 Cordis 生命周期恢复；定时器仍使用真实时间。两份组合仅使用测试凭据标记，使可选工具目录保持一致；录制模型不会请求云模型或网页。回放 provider 从录制 Session 提取模型分块。覆盖文件只通过官方 `fromRequest` 替换，从之前真实工具结果中取得随机父级标识，不重写工具结果或用户文本。

只录制或回放此案例：

```sh
DSH_EXAMPLE_MODE=src DSH_SNAPSHOT=record DSH_SNAPSHOT_MAX_WORKERS=1 DSH_SNAPSHOT_MAX_CONCURRENCY=1 node node_modules/vitest/vitest.mjs run --config vitest.snapshot.config.ts snapshots/session/headless.snapshot.ts -t 'records true-north-growth through dsh --profile headless' --maxWorkers=1
DSH_EXAMPLE_MODE=src DSH_SNAPSHOT_MAX_WORKERS=1 DSH_SNAPSHOT_MAX_CONCURRENCY=1 node node_modules/vitest/vitest.mjs run --config vitest.snapshot.config.ts snapshots/session/headless.snapshot.ts -t 'replays true-north-growth through dsh --profile headless' --maxWorkers=1
```

任务从所选 Session 日志派生。录制与回放均经过源码启动器；构建产物和图形界面验收另行执行。

### 开发备注

首次通过已发布 profile 录制时，未加限定的 Growth `get_goal` 因原生 Session 目标工具已占用该名称而被拒绝。Growth 详情读取使用 `get_growth_goal` 和 `get_growth_task`，原生工具和重复注册检查保持启用。初次回放还发现录制与回放期间的可选网页工具目录可见性不同，因此本案例在自己的 manifest 中固定凭据存在状态。
