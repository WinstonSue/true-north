---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-13-workflow-conflict-authority

English | [中文](2026-11-13-workflow-conflict-authority.zh.md)

## Summary

Adds required, immutable workflow-conflict authority and passive investigation-request attribution to native Sessions.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-13-workflow-conflict-authority
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-13-true-north-business"
    after: "132653753111785d97b2e081c4da4701f4b9e6b70275e4cd4c1536683a5b9182"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-13-true-north-business"
    after: "e70b6199e3df0bb6b0b1840628915132f8ed5c266dbc4e734dbfedd112af3d35"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-13-true-north-business"
    after: "bc1ba86b36818c4c117a4900a6eecedbfa4116b203e3d0fdacff53c09fc7473d"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-13-true-north-business"
    after: "4b0270d5944694faf967119e6f7cb9bfc9f6c4fa09d5e5083b62900e9b340e75"
    decision: same-version
  - root: "event:workflow/conflict-assistance"
    previous: null
    after: "182f3408a82dd2df5bdb319769779f2a6d046f5da713952fb07ea02eba005024"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing Sessions retain their event definitions and remain readable. New assistance Sessions record a distinct workflow/conflict-assistance event with payload version 1 before the investigation request. The event is required, not ignorable: older readers without its tag refuse the Session instead of restoring it without tool restrictions. Current readers recognize the tag; the assistance projection validates its payload and grants authority only to an own, unambiguous binding in a live root Session. Seeded and subagent histories retain restrictions without granting authority. The new message-source kind is passive attribution and duplicate-request identification; it cannot confer ticket authority. Unknown optional attribution does not change message content or execution. No existing event discriminator, writer version or frozen historical schema is rewritten.

<a id="verification"></a>
## Verification

The focused native assistance, Workflow runtime and TypeScript SDK projection run passed 34 tests across 3 files. The source Loader test passed seed/read in two fresh processes, restoring the same binding with zero new model requests on retry and an unresolved ticket. The paired Python raw-protocol projection file passed 4 tests. SDK expected bytes include the required binding event and ordinary assistant response; a native model-history test confirms sensitive diagnostic fields are omitted.

<a id="dev-note"></a>
## Dev Note

None.
