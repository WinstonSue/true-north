---
description: "Probe CodeNote locally and submit project work only through a compatible published protocol adapter."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-codenote

English | [中文](README.zh.md)

## Summary

Observe whether CodeNote is running and keep project tasks routed through its persistent operation service. Submissions remain unavailable until an installed adapter confirms protocol version one, durable request identities and durable change cursors. This package never submits a project task directly to T3.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

<a id="use-this-package"></a>
## Use this package

Mount the service in a Cordis profile. An empty descriptor path disables local discovery; a supplied path must be absolute.

```yaml
- name: '@deepseek-ai/dsh-true-north-codenote'
  config:
    descriptorPath: ''
    requestTimeoutMs: 30000
    maxDescriptorBytes: 65536
    maxToolPages: 16
    maxToolNames: 512
```

`probeTools` reads the explicitly selected CodeNote descriptor, checks its process and private file permissions, and lists tools on the loopback `/mcp/desktop` endpoint. It returns no bearer token and invokes no project or Space tool. The descriptor token is shared by the CodeNote desktop process; it is not a distinct application identity.

`registerAdapter` attaches an official protocol adapter under a connection alias. `capabilities`, `submitProjectTask`, `getOperation`, `watchOperations` and `cancelOperation` use that alias; supply the alias explicitly when reading capabilities, while registration and Host task methods default to `default`. A missing or incompatible adapter rejects writes with `codenote/protocol-unavailable`. Adapters own wire validation and authentication, commit acceptance before responding, reject changed input under an existing request identity, and resume observation from a durable cursor.

The automation owner persists the original request and external operation reference. A subscription ending does not cancel a project task; cancellation explicitly selects whether CodeNote should interrupt its current execution.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Each connection alias owns one effect-scoped adapter. Capability checks precede writes and refuse an adapter replaced during the check. The existing local MCP endpoint is only a discovery source. Host disposal aborts active requests and waits for them before releasing dependencies; an adapter must settle when its signal aborts.

</details>

<a id="further-exploration"></a>
## Further Exploration

- [Business workflows](../true-north-workflow/README.md)
- [MCP client](../../mcp/mcp-client/README.md)

<a id="model-experience"></a>
## Model Experience

None, as the client registers no model tools, prompt sections or Session events.

#### KV Cache effect

CodeNote status does not alter the model request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- No built-in project-operation adapter is shipped because the required CodeNote protocol is unpublished. A successful local MCP probe does not enable project submission. Real cross-product task execution requires that official protocol and its authentication configuration.

<a id="dev-note"></a>
### Dev Note

None.
