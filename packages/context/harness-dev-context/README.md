---
description: "Model context naming the Harness checkout and desktop application while preserving recognized earlier Session prompts."
kind: "package-reference"
---

# @deepseek-ai/dsh-harness-dev-context

English | [中文](README.zh.md)

## Summary

This plugin tells an agent where the Harness implementation checkout lives and how references to “this app” relate to the desktop application. Fixed prompt guidance stays separate from the current checkout path and `dsh-app://app` origin in runtime context. A Session with recognized earlier value-bearing paragraphs keeps those paragraphs verbatim.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount `@deepseek-ai/dsh-harness-dev-context` as a development-context row where agents need to inspect or extend the running Harness checkout. It takes no configuration and requires `systemPrompt` and `sessionProjections`. It reads no listener address or Web application service. Omit or disable the row when requests should not carry this development context.

### What the model gets

Two system-prompt sections distinguish the implementation checkout from the working directory and identify the desktop application. Two runtime-context lines name the installation root four directories above this package and the fixed desktop origin. Client-plugin and renderer development guidance points to the desktop launcher; Host changes require a rebuild and restart.

### Sessions from earlier releases

When the latest nonempty system prompt contains a recognized earlier paragraph with an embedded checkout path or Web URL, that section retains the complete admitted paragraph, including its old value. Runtime context still reports the current checkout and desktop origin. Text outside the recognized fixed wording receives the current guidance.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The [`plugin entry`](src/index.ts) registers the Host-only `harnessDevLegacyPrompt` Session projection before contributing sections and runtime contexts. The projection retains recognized paragraphs from committed nonempty `system/message` records. Section providers read the active Session’s projected state through `AssembleContext.agent`; assemblies without an agent use current guidance. Disposing the plugin removes all registrations.

The persisted section name `app:web-surface` remains the key for desktop orientation and earlier Session matching. It does not imply an HTTP page or standalone Web application.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Session projections](../../../docs/subsystems/session-projection.md) — restored per-Session state.
- [System prompt](../../../docs/subsystems/system-prompt.md) — sections and runtime-context snapshots.
- [Desktop application](../../../apps/desktop/README.md) — renderer and Host development.

-----

<a id="model-experience"></a>
## Model Experience

### Harness checkout and desktop application

#### What the model sees

Two fixed system-prompt paragraphs and two runtime-context lines. A Session containing recognized earlier value-bearing paragraphs uses its admitted text in place of the corresponding prompt paragraph below.

##### System-prompt paragraphs

```markdown
The runtime context names the DeepSeek Harness implementation checkout. The checkout location and current working directory are separate values and may differ; never infer the working directory from the checkout path. Use pwd to determine the current working directory. Use this checkout only to inspect or extend DSH itself.

You are interacting with the user through the DeepSeek Harness desktop application. When the user refers to "this page", "this GUI", or "this app" without naming another target, they mean this application. The desktop provides no implicit DOM or screenshot context. Use pnpm run dev:desktop from this checkout to rebuild client plugins and renderer assets during development. Rebuild and restart the desktop application after Host changes.
```

##### Runtime-context lines

```markdown
Current DeepSeek Harness implementation checkout: "<installation root>".

Current DeepSeek Harness desktop GUI origin: "dsh-app://app".
```

#### Token effect

The plugin contributes two prompt paragraphs and two lines per runtime-context snapshot. An unchanged checkout and desktop origin add no new snapshot; a changed checkout appends an updated snapshot.

#### KV Cache effect

Current prompt guidance is independent of the checkout path and listener port. A changed checkout appends runtime context without replacing that prompt prefix. Recognized earlier paragraphs retain their admitted bytes; other guidance changes follow normal system-prompt update behavior.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Recognized paragraphs only** — compatibility matching covers the fixed earlier value-bearing wording, not arbitrary historical prompt text. Other prompt changes can still replace the logged system prompt on routes without in-history updates.
- **Earlier values stay** — an earlier paragraph keeps its admitted checkout path or Web URL; only runtime context identifies the current values.
- **Optional runtime context** — a persona that suppresses optional runtime context may keep sections referring to a checkout value absent from its requests. A complete persona can replace these sections as well.
- **Desktop orientation** — the fixed application origin is `dsh-app://app`; mounting the plugin in another application still contributes desktop-specific guidance.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
