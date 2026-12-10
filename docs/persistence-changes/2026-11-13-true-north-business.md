---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-13-true-north-business

English | [中文](2026-11-13-true-north-business.zh.md)

## Summary

Adds required business/proposal Session snapshots and logged business-status notices for explicitly confirmed domain commands.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-13-true-north-business
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-10-27-retry-control-input"
    after: "2dbec470e50cca5a19f8cbe1a33dd208161b996f84d1dbf37b0fd2a06d63433c"
    decision: same-version
  - root: "event:business/proposal"
    previous: null
    after: "8be69095c56d2634449e82b6bd41e8fa63a7520a5cea8223810e96290b6b1f20"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-10-27-retry-control-input"
    after: "34632114fba3f0c807570ff90bd9958ff653330e53e8e457093ce3948b3b2bf0"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-10-27-retry-control-input"
    after: "f1b9ec2a9321677dc00ded21baec5c2ce3323dfc00583a117914f72a477ddfa1"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-10-27-retry-control-input"
    after: "2af5000c7085fdceb6f1b6fac8bc52ba79143fd6d1f224a15781b88c8f6f395f"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing Session events retain their fields and meanings. A new reader accepts previous logs without business proposals. An older reader refuses the unknown required business/proposal event, preserving confirmation history instead of silently omitting it. The true-north-business message source is produced only after a proposal event in the same Session, so the enclosing required-event discriminator also prevents an older reader from interpreting its notices without their decisions. Versioned proposal validation disables further confirmations if a stored transition is invalid. The writer format version is unchanged because the existing required-event refusal prevents unsafe interpretation.

<a id="verification"></a>
## Verification

node node_modules/vitest/vitest.mjs run packages/true-north/true-north-business/tests packages/true-north/true-north-inventory-agent/tests packages/true-north/true-north-business-ui/tests: 16 tests passed. These tests exercise real AgentLoop and JSONL proposal recovery, durable confirmation before execution, unknown-outcome retry with the same command identity, editable no-write conflicts, read-only denial, unload draining, SQLite inventory confirmation, and one-time logged receipt acknowledgement. The real Web application scenario passed with two independent suggestions, edited confirmation, dismissal and page reload without another stock movement.

<a id="dev-note"></a>
## Dev Note

None.
