---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-01-automation-input

English | [中文](2026-12-01-automation-input.zh.md)

## Summary

Adds producer-owned automation attribution to durable assistant inputs, preserving the operation, rule and input attempt.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-01-automation-input
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-13-workflow-conflict-authority"
    after: "3ae1cb7283bbe74769d665c9a3cace9013f15f825fa6ad83b147d6f7d4e130ad"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-13-workflow-conflict-authority"
    after: "a6cd973201d6a4a59249ef4536337df6a08124c022ebb013b4fe768bb67f63f3"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-13-workflow-conflict-authority"
    after: "dc47b8c6b2fd0109c62edbf494b6f22d249a69ee162079a1080b141a33a0b376"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-13-workflow-conflict-authority"
    after: "04e5d4a4fe1042348b51644082de70dd60ae92938a8cfc8d6b20610f53484ce7"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Session format remains V4. Existing source variants and payloads are unchanged and remain valid for new readers. Older V4 readers preserve unknown producer-owned source kinds and JSON metadata; automation inputs keep the existing user-message fields and cannot be reinterpreted as human confirmation. Without this producer installed, there is no automation executor or result authority. The new projection grants result authority only to the matching automation input and active attempt, so unknown producers cannot inherit it.

<a id="verification"></a>
## Verification

The real internal AgentLoop assistant tests pass (2 tests), including exact input identity and a finished turn without a structured result. Native V4 JSONL source-admission tests pass (32 tests), preserving external producer attribution under read/write and plain/Zstd modes. Real Loader automation composition tests pass for source and built library (2 tests), including confirmation before a ledger write and exact retry.

<a id="dev-note"></a>
## Dev Note

None.
