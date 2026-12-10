# Agent Note: Product-owned canvas distribution

Status: implemented

English | [中文](2026-11-14-product-owned-canvas-distribution.zh.md)

## Problem

True North embeds its existing canvas engines for Growth mind maps and Workflow authoring. The installed `@sue/board-*` packages have no declared npm license, and their Schema dependencies declare `UNLICENSED`. The repository's MIT license does not establish permission to redistribute those separately owned components.

## Decision

On 2026-11-14, the product owner explicitly authorizes retaining these components as proprietary and distributing them with True North: “按自有专有组件保留，允许随产品分发”. This authorization covers `@sue/board-common`, `@sue/board-core`, `@sue/board-layouts`, `@sue/board-mind`, `@sue/board-workflow`, `@sue/board-react`, `@sue/board-react-text`, `@sue/board-react-mind` and `@sue/board-react-workflow`, each at exactly `2.0.0`.

On 2026-12-01, the owner authorizes adapting True North to the current VerdScrolls versions and publishing them through the VerdScrolls release process. The current proprietary distribution authorization covers `@sue/board-common`, `@sue/board-layouts` and `@sue/board-react-actions` at exactly `0.2.0`; `@sue/board-core`, `@sue/board-mind` and `@sue/board-workflow` at exactly `0.2.1`; and `@sue/board-react`, `@sue/board-react-text`, `@sue/board-react-mind` and `@sue/board-react-workflow` at exactly `0.2.2`.

The owner's 2026-12-01 instruction to include Schema in this delivery extends the proprietary distribution authorization to its complete installed dependency closure: `@sue/schema-core`, `@sue/schema-core-engine`, `@sue/schema-core-path`, `@sue/schema-core-reactive`, `@sue/schema-core-schema`, `@sue/schema-core-shared`, `@sue/schema-core-validator`, `@sue/schema-settings-core`, `@sue/schema-settings-react`, `@sue/schema-view-grid` and `@sue/schema-view-react`, each at exactly `0.0.1`. These packages retain their declared `UNLICENSED` terms; the authorization permits their distribution with True North and grants no general reuse permission.

The [notices generator](../../../../scripts/gen-third-party-notices.ts) records `LicenseRef-True-North-Owned-Proprietary` for the canvas engine identities when their published metadata omits a license. The identifier records the product owner's distribution authorization; it grants no general reuse permission and does not classify the packages as permissively licensed. Distribution retains applicable component notices and terms.

The generator discloses the owned canvas and Schema dependency closure separately in [THIRD_PARTY_NOTICES.md](../../../../THIRD_PARTY_NOTICES.md), preserving Schema's `UNLICENSED` declarations. Schema package links point to their private registry metadata because their published manifests omit repository fields. The generator rejects unknown owned package identities, changed versions, non-exact owned dependency declarations and other non-permissive license declarations. A changed component identity, version or license requires another distribution review.

The general [generated-notices policy](2026-07-30-generated-third-party-notices.md) remains active. This decision adds only the exact proprietary canvas and Schema authorization and does not extend the Claude SDK or LibreOffice exceptions.

## Alternatives considered

**Assume MIT from the host repository or omit the components from notices.** Neither preserves the distinction between the host's license and the component owner's authorization. Missing upstream metadata cannot establish a permissive license.

**Replace the existing engines.** The approved product migration retains both original canvas models and engines. The owner's explicit proprietary distribution authorization allows that requirement to remain intact.

## Consequences

The product can embed its owned canvas components without inventing an upstream license grant. Source wrappers retain their own package declarations; embedded component terms remain separate. Future component upgrades cannot silently inherit this version-specific authorization.

The [generator tests](../../../../scripts/gen-third-party-notices.spec.ts) accept the exact authorized identity/version pairs while rejecting neighboring identities, changed or missing versions, different non-permissive terms and unapproved owned dependency declarations.
