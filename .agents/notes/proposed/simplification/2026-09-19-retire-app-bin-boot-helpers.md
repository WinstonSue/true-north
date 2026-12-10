# Agent Note: Retire app-boot helpers used only by fixtures

Status: proposed

English | [中文](2026-09-19-retire-app-bin-boot-helpers.zh.md)

## Problem

[App boot](../../../../packages/boot/app-boot/src/index.ts) exports `resolveConfigPath`, including a basename-specific replay substitution, and `loadEnv`, which reads one optional `.env`. The supported [CLI launcher](../../../../apps/cli/src/bin.ts) uses `loadLayeredEnv`; [profile boot](../../../../apps/cli/src/profile-boot.ts) supplies an absolute path directly. Neither production path calls the older helpers.

An exact-symbol search across packages, apps, and scripts finds six `resolveConfigPath` calls in six fixture drivers, all passing `undefined` for replay mode. `loadEnv` has no non-unit callers after the [SDK and headless removal](../../implemented/simplification/2026-12-01-remove-sdk-headless-entrypoints.md). The [snapshot launcher](../../../../packages/test-support/session-snapshot/src/launcher.ts) separately owns replay patch selection. The old helpers consequently retain two public APIs, unused production replay policy, and dedicated tests for fixture-only needs.

The [shared app-bin glue record](../../archived/simplification/2026-07-04-share-app-bin-boot-glue.md) explains the original shared-bin use. The active [single-launcher decision](../../implemented/architecture/2026-08-22-single-dsh-application-launcher.md) replaces those supported entry paths. This is partial supersession: `boot` and fail-loud handling still have owners, and the archived record remains frozen.

## Proposal

Delete `resolveConfigPath` and `loadEnv` from the production export. Use Node's `path.resolve` in the six fixture drivers; do not introduce replacement environment-loading code or a production package.

Remove helper-specific tests and update app-boot's package description, README pair, and `boot` JSDoc. Keep `boot`, `loadLayeredEnv`, shipped profile composition, and snapshot replay selection. The identified removal is 39 production source/JSDoc lines and about 73 dedicated test lines, less the builtin imports; the estimate is not an implemented diff.

## Alternatives considered

**Keep public conveniences for low-level embedders.** They can be useful, but current fixtures request only path resolution. Maintaining a second production replay selector and obsolete app-bin guidance is disproportionate to those uses.

**Replace every use with `loadLayeredEnv`.** Rejected because layered discovery, filtering, and precedence differ from reading one fixture-local `.env`. Sharing a name does not establish equivalent behavior.

## Acceptance criteria

- Exact-name searches find no live helper imports or calls. All six path replacements remain absolute and select the same files.
- No fixture gains environment discovery; helper-only tests disappear without dropping retained boot coverage.
- Run focused app-boot and affected fixture-entry tests, including built entry checks where required, a shipped profile smoke, and a keyless replay scenario.
- Update README pairs and package/JSDoc descriptions; run build, relevant hygiene, typecheck, doc-sync, and lint. Add no compatibility aliases or second replay selector.

## Risks

Out-of-tree callers importing these pre-stable helpers must use the retained profile APIs or own their low-level path/environment policy. Do not introduce new environment discovery into the remaining path-only fixtures.
