---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-22-remote-device

English | [中文](2026-12-22-remote-device.zh.md)

## Summary

Personal browser submissions can carry a remote-device principal with an opaque deviceId in the existing optional message source principal. Shared source types also appear in the inbox, title request, developer message and workflow conflict records.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-22-remote-device
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-12-22-growth-followup"
    after: "ffc5d07d4ca471a3c640b26fa8a225796c104fcf8cbbdc32164f53d025a8488d"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-12-22-growth-followup"
    after: "dad8ec7cc6e987f989ef1a958b69780b2c8f1015fa6cd72f28abdec0485281aa"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-12-22-growth-followup"
    after: "4b11d3b30b2ed7e4a7c568319a6695e29c05cb694ff4cbf03418a72ebd2d5c0b"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-12-22-growth-followup"
    after: "859648e6d382d02ff96b15eb578fc849dda6b90c77cf2d03eae66c26e9ee77d1"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

New readers accept existing sources including omitted owner identity. Earlier readers continue to use the same message kind, content and request ID. The additional tagged principal identifies the submitting browser for audit only. Replay never uses logged principals to authorize a request or restore a device grant. No bearer, invitation or cookie is recorded.

<a id="verification"></a>
## Verification

The built true-north-business.e2e.ts replay checked the remote-device identity on the user message, uploaded a file and completed inventory review and reload. The device-auth.host.spec.ts tests checked independent revocation and grant expiry.

<a id="dev-note"></a>
## Dev Note

None.
