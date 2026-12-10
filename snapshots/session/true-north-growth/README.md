# Growth recorded Session

English | [中文](README.zh.md)

This case owns one current-writer Session and its actual prompt/tool-schema sidecars. The shipped `headless` profile loads ordinary scenario plugins; no additional application entrypoint or authored Session JSONL is used.

The recording provider streams native hierarchy reads, one three-item decomposition and later reads of the saved domain state. `decisions.mjs` performs explicit human edits, confirms two independent items, retries one confirmation and dismisses the third. It checkpoints the real Session writer, reads its persisted log, constructs a fresh native `Session` and verifies the recovered Business projection before queuing the next user turn. `verify.mjs` independently reads SQLite and checks the parent relationship, edited title, omitted duplicate and exact receipt count.

`clock.mjs` owns a fixed Date inside this isolated subprocess and restores it through its Cordis lifetime. Timers remain real. Both compositions use a test credential marker only to keep the optional tool catalog equally visible; the recording model performs no provider or web request. The replay provider derives model chunks from the recorded Session. Its override only obtains random parent ids from actual earlier tool results through the official `fromRequest` substitution; tool results and user text are not rewritten.

Record or replay only this owner:

```sh
DSH_EXAMPLE_MODE=src DSH_SNAPSHOT=record DSH_SNAPSHOT_MAX_WORKERS=1 DSH_SNAPSHOT_MAX_CONCURRENCY=1 node node_modules/vitest/vitest.mjs run --config vitest.snapshot.config.ts snapshots/session/headless.snapshot.ts -t 'records true-north-growth through dsh --profile headless' --maxWorkers=1
DSH_EXAMPLE_MODE=src DSH_SNAPSHOT_MAX_WORKERS=1 DSH_SNAPSHOT_MAX_CONCURRENCY=1 node node_modules/vitest/vitest.mjs run --config vitest.snapshot.config.ts snapshots/session/headless.snapshot.ts -t 'replays true-north-growth through dsh --profile headless' --maxWorkers=1
```

The task is derived from the selected Session log. Recording and replay pass through the source launcher; built artifact and graphical acceptance remain separate checks.

### Dev Note

The first shipped-profile recording rejected the unqualified Growth `get_goal` because the native Session goal tool already owned that name. Growth detail reads use `get_growth_goal` and `get_growth_task`; the native tool and duplicate-registration check remain enabled. The initial replay also exposed optional web-tool catalog visibility differing between recording and replay, so the scenario fixes credential presence in its own manifest.
