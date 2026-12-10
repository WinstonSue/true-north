# Agent Note: One dsh launcher for application profiles

Status: implemented

English | [中文](2026-08-22-single-dsh-application-launcher.zh.md)

## Problem

DeepSeek Harness application processes need one owner for composition, plugin resolution, environment discovery, shutdown, and user customization. A dedicated app bin with a complete `cordis.yml` creates a second lifecycle beside profile launch: plugins installed into a profile do not reach it, behavior drifts from `dsh-base`, and SDK callers learn arbitrary process argv instead of the product's composition model.

The Python SDK distributes a native executable through four platform wheels. Its packaged process uses the same profile launcher while preserving the closed VFS dependency tree, native sidecars, and installed-wheel evidence.

## Decision

### Launch scope

Every supported Node application starts through the `dsh` CLI and one named profile. The shipped automation profile is `acp`, selected with `dsh --profile acp` or `dsh acp`; Electron invokes the same runner for its reserved `desktop` profile. `plugin` names the management command; a profile with that name requires `--profile plugin`.

Vendor CLIs, build-only and test-only executables, and direct in-process plugin mounting are outside the application-launch inventory. A package app bin or root demo that launches a package entry is not an accepted extension point.

### Profile applications

`@deepseek-ai/dsh-acp-app` composes the automation-only ACP server, application help and stdio lifecycle on `@deepseek-ai/dsh-base`. The profile shares base model, tool, persistence, settings, credential, policy and environment services. Desktop composes its own application bundle on the same base.

HMR is configured by YAML rows. Base enables configuration watching; ACP disables it. Custom profiles may override the row. Module replacement requires an explicit set of watched source roots and a tested lifecycle; replacing a stdio server or its agent, persistence or tool dependencies can invalidate pending protocol requests.

ACP reserves stdout for protocol frames, exposes help without starting transport, and routes stdin EOF and signals through bounded root disposal. Full-profile model-visible tools and persistence defaults come from `dsh-base`, including its [default editor selection](../../../../packages/bundle/base/README.md). Runnable snapshots own assembled application outputs.

### Retired SDK launch integrations

The [SDK and headless removal](../simplification/2026-12-01-remove-sdk-headless-entrypoints.md) retires the public SDK adapters and Python runtime wheel. Their launch design resolved a same-version `dsh` CLI module, normalized relative CLI, patch, home and cwd paths before spawn, and limited initialization while identifying the selected profile in diagnostics. Arbitrary command/argv was reserved for internal fake-runtime tests; profiles and ordered patches owned application composition.

The former nested SDK backend required an explicit absolute home to prevent discovering personal profiles, plugins, credentials or Sessions through the operating-system home. DSH-specific ACP child examples retain isolated homes; the ACP backend remains generic for non-DSH agents. Ordinary direct CLI use follows explicit `DSH_HOME`, then the operating-system home.

The retired Python carrier staged the same profile launcher inside a closed native runtime. Its [historical packaging decision](../../archived/architecture/2026-07-10-single-file-executable-sdk-runtime-distribution.md) preserves the wheel and sidecar rationale. Current native subprocess dispatch remains with the [containment provider](../../../../packages/subprocess/subprocess-local/README.md); it does not create an application-launch alias.

### Enforcement

`verify-application-entrypoints` scans application/package manifests, executable sources, and root demo scripts. The allowlist classifies the `dsh` product bin, vendor-excluded scope, and test support. An unclassified shebang, a new package bin, or a demo wrapper that bypasses `apps/cli/src/bin.ts` fails hygiene and the primary/static CI aggregates.

## Existing decisions and supersession

The [CLI reference](../../../../apps/cli/reference/README.md) documents shorthand for every profile; this note retains authority over application composition and lifecycle ownership.

This decision supersedes the application-launch and package-name facts in [profile plugin bundles](2026-08-05-profile-plugin-bundles.md), [TypeScript SDK client and subagent backend](../../archived/feature/2026-07-27-typescript-sdk-and-sdk-subagent-backend.md), [remove the SDK project toolchain](../../archived/simplification/2026-08-11-remove-sdk-project-toolchain.md), and [single-file Python SDK runtime distribution](../../archived/architecture/2026-07-10-single-file-executable-sdk-runtime-distribution.md). Profile layering remains current; the archived notes preserve historical client/wire and native-packaging rationale.

The [ACP automation-only protocol](../simplification/2026-07-23-acp-automation-only-protocol.md) remains authoritative for ACP wire and interaction scope. The [adding-a-package cookbook](../../../../docs/cookbook/adding-a-package.md) owns role-based package names. The [standalone sdk-minimal profile](../../archived/architecture/2026-08-24-standalone-sdk-minimal-profile.md) partially supersedes this note's base-first rule and complete-tree alternative while retaining this note's launcher ownership. The removal decision owns current product availability; this note retains launcher ownership.

## Alternatives considered

**Keep direct bins and state that profiles are preferred.** Rejected: documentation cannot make profiles own plugin installation, environment loading, shutdown, and tests while a supported executable bypasses them.

**Keep forwarding compatibility bins.** Rejected: a forwarding executable remains another public launch name and compatibility promise. The pre-release repository can move callers directly to profiles.

**Put caller-supplied complete Cordis trees behind profile wrappers.** Rejected: that centralizes argv without centralizing application composition. Full profiles use `dsh-base` plus thin app bundles so shared policy has one owner. A repository-owned, versioned standalone bundle is allowed only when an explicit roster is the product behavior, as [sdk-minimal](../../archived/architecture/2026-08-24-standalone-sdk-minimal-profile.md) records.

**Accept inline plugins or a complete `cordis.yml` in the TypeScript constructor.** Rejected: the SDK would become another package installer and application composer. Named profiles and patch files already provide persistent and per-launch customization through one resolution model.

**Resolve `dsh` only from `PATH`.** Rejected: ordinary Node processes do not reliably inherit a project-local `.bin` path. A same-version package dependency provides a deterministic runtime.

**Enable module HMR in `dsh-base` and make unsafe profiles disable it.** Rejected: the shared base also underlies custom profiles, so an enabled default makes every new application remember to opt out of source-module replacement. A disabled base makes module HMR an explicit profile capability while leaving `patchReload: live` config watching available.

**Hot-reload protocol profiles.** Rejected: replacing a protocol server or its dependencies can invalidate pending frames and SDK-owned agents. Process restart is the adoption boundary for SDK and ACP configuration changes.

**Move the Python executable through profiles without a separate packaging proof.** Rejected: the native VFS closure, four platform wheels, profile assets, ripgrep and spawn-helper sidecars, and clean-install behavior require their own migration evidence.

## Verification

- Source and built CLI acceptance cover ACP help, transport startup, stdout purity, EOF, signals, root disposal, and explicit refusal of removed profiles.
- Bundle configuration tests pin module HMR disabled in `dsh-base` and absent from shipped mode overrides; the custom live-profile e2e pins config reload through the launcher's watch-only fallback.
- Focused unit suites cover profile launch resolution, initialization bounds, SDK retries, server readiness, and nested isolated homes with 100% coverage on the changed runtime sources.
- Keyless ACP and Desktop scenarios pin current application output and persisted logs; retired SDK fixtures remain read-only compatibility inputs.
- The real-API workflow caps file parallelism at four because one profile e2e file can own several complete `dsh` subprocess trees; workflow tests pin that resource bound.
- The Python suite exercises exe and node carriers; packaged-runtime scenarios, native macOS executable construction, both wheels, and clean-wheel default/MCP smokes pin the `deepseek-harness-sdk-runtime-*` artifacts and profile launch.
- `verify-application-entrypoints` includes invalid fixtures for package bins, executable sources, package-launching demo wrappers, and unclassified demos.

## Consequences

- A user changes an application's plugin composition through a named profile and ordered patches, using the same installation and resolution model as every other dsh application.
- A custom profile receives live config watching without server module HMR and opts into source-module replacement only through an explicit row override.
- ACP and Desktop share the base application's policy and tools; their application bundles own transport and presentation.
- Adding `@deepseek-ai/dsh` increases the TypeScript client's install size in exchange for a deterministic same-version runtime.
- Trusted user patches can add a plugin that writes to stdout and corrupt their own protocol stream; shipped profiles guarantee purity, not arbitrary third-party composition.
- The retired Python packaging evidence remains historical; supported application launchers use Desktop or ACP.
