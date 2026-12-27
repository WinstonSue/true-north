---
description: "UI-free shared client business logic, resources, stores, dictionaries, pairing, and conversation timeline folds for True North."
kind: package-reference
---

# True North client core

English | [中文](README.zh.md)

## Summary

`@deepseek-ai/dsh-true-north-client-core` holds the platform-independent, UI-free client logic shared by the desktop plugins (`packages/true-north/*-ui`) and the iOS, Android, and web companion application (`apps/mobile`). It exports resource providers, snapshot stores, localized dictionaries, command helpers, pairing parsers, entity URI utilities, and a UI-free conversation timeline fold with zero React component or desktop layout dependencies.

Growth calendar helpers resolve the first and last instants of a host calendar day, including daylight saving transitions and skipped dates.

## Table of Contents

- [Subpath exports](#subpath-exports)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="subpath-exports"></a>
## Subpath exports

- `@deepseek-ai/dsh-true-north-client-core` — pairing and entity URI utilities
- `./pairing` — `truenorth-pair://v1` and `/pair#<token>` parsing, SHA-256 fingerprint formatting, and multi-host directory schemas
- `./navigation` — `tn://` entity URI parsing/formatting and domain accent lookup
- `./accounts`, `./notifications`, `./business`, `./growth`, `./expense`, `./inventory`, `./library`, `./travel`, `./workflow`, `./automation` — domain-specific UI-free resources, stores, dictionaries, and pure helpers
- `./conversation` — UI-free Session event timeline fold over `dsh-api-session-controller/client`

<a id="model-experience"></a>
## Model Experience

### Model-facing effects

#### What the model sees

The `./conversation` module derives display records from session events. It adds no tools or prompt sections.

#### Token effect

Client-side filtering adds no input tokens.

#### KV Cache effect

Display changes leave the request prefix unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- On older hosts without a calendar time zone, the mobile client uses the device time zone. Records near midnight can fall on different days across devices.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
