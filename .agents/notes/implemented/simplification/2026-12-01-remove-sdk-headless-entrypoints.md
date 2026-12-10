# Agent Note: Desktop and ACP application entry points

Status: implemented

English | [中文](2026-12-01-remove-sdk-headless-entrypoints.zh.md)

## Problem

The desktop product needs an owned application lifecycle and supported automation through ACP. Maintaining additional SDK protocols, language clients, single-file runtime distributions, and one-shot command projections adds independent release and recovery obligations without a desktop consumer.

## Decision

Desktop and ACP are the maintained application entry points. The shared dsh launcher still owns profiles, plugin management, and desktop startup; SDK and headless applications have no compatibility launch mode. Retired names and bundle selections fail before configuration writes rather than silently producing an incomplete base profile. User patches and persisted data remain on disk.

The Codex provider owns its only remaining JSON-RPC transport consumer internally. SSH retains shared executable staging and packaging; the desktop retains its Python and Office runtime. Provider SDKs belong to their retained integrations and are independent of the retired Harness SDK.

Historical Session inputs remain immutable. Active shared regression cases run through ACP, while native desktop commands run through Electron. Compatibility-only corpus owners cannot name a runnable profile, start an application, or rewrite a generation, and they do not replace active behavior coverage. Migrated carriers write separate current-output oracles.

## Alternatives considered

**Keep a hidden headless application for tests.** This keeps a second runnable application and its shutdown and output obligations after removing the public feature. Tests instead drive supported entry points.

**Keep an SDK protocol package for Codex.** A single surviving consumer needs a local implementation, not a published Harness protocol with unused request types.

**Delete the recordings with their client adapters.** This loses released-format and retained-tool evidence. Storage compatibility and active application execution have separate owners.

## Consequences

External callers lose the Harness SDK and one-shot CLI interfaces. Desktop capabilities and ACP automation remain independently testable. The [upgrade guide](../../../../docs/upgrade-guide/v0.2.2-rc.2/remove-sdk-headless/guide.md) owns migration actions. A future extra entry point needs an actual product consumer and complete lifecycle evidence.
