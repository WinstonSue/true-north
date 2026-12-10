---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-13-business-pending-review

English | [中文](2026-11-13-business-pending-review.zh.md)

## Summary

Adds an explicit reviewed continuation marker to committing business proposals while retaining their original domain command identity.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-13-business-pending-review
baseline: false
changes:
  - root: "event:business/proposal"
    previous: "2026-11-13-true-north-business"
    after: "4c69325f8abf99c882b0a11899c75ecfbc346a73a4a2e6814d2f40834efe21fc"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

New readers accept historical proposals and checkpoints without pendingReview under their unchanged transition rules. A marked committing-to-committing transition requires the exact preceding revision and unchanged kind, title, turn and command identity. Only an explicitly installed domain validation hook can authorize the replacement input; replay performs no domain operation. Existing strict proposal codecs reject the new pendingReview field, and their projection disables further confirmation rather than dropping or truncating the record. The optional checkpoint field preserves historical meaning when absent: restoration from a legacy version-one checkpoint plus its suffix equals full replay, while incompatible checkpoints rebuild from the beginning. Required business/proposal events and writer version remain unchanged.

<a id="verification"></a>
## Verification

node node_modules/vitest/vitest.mjs run packages/true-north/true-north-business/tests/business.spec.ts packages/true-north/true-north-business-ui/tests/review.client.spec.tsx: the owning focused run passed 25 tests across two files (16 Host and 9 Client). Native Session tests exercise review CAS, exact retry after failed persistence, lifecycle draining, strict legacy-reader refusal, malformed-transition refusal and legacy-checkpoint suffix equivalence. Client tests retain an unknown review submission and prevent confirmation with the superseded input.

The TypeScript business-proposal projection tests and the Python business cases in test_cot_translation_projection.py each passed two cases. Their new owner-local expectations use the five proposal payloads from the owning recorded Growth recovery Session. TypeScript checks this correspondence and the Python expectation directly. Both SDKs preserve pendingReview, the original command identity and the final receipt in raw events and notifications without changing the assistant response. The owning scenario's source recording and keyless replay also passed their independent SQLite oracle.

<a id="dev-note"></a>
## Dev Note

None.
