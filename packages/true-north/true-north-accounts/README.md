---
description: "Manage local account identifiers, login links, tags and recovery hints. Hints appear only after an explicit detail action and stay out of summaries, searches and write receipts."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-accounts

English | [中文](README.zh.md)

## Summary

Manage local account identifiers, login links, tags and recovery hints. Hints appear only after an explicit detail action and stay out of summaries, searches and write receipts.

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

The application bundle mounts the account service at its configured absolute `databasePath`. Create and edit metadata through the [built-in account page](../true-north-ui/README.md). An omitted recovery hint is preserved; an explicit empty hint clears it. Inputs reject password, token and other credential fields.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

One Cordis-owned TypeORM connection initializes a fresh SQLite schema and closes on unload. Summary queries exclude the hint column. The native Remote API serves summary streams separately from explicit detail reads.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Types and Cordis API](../../../docs/subsystems/true-north-accounts.md)
- [Application bundle](../true-north-app/README.md)
- [Product presentation](../true-north-ui/README.md)

-----

<a id="model-experience"></a>
## Model Experience

None, as this plugin registers no model input, Agent tools, prompts or Skills.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Recovery hints remain local plaintext. Existing True North databases are not imported.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
