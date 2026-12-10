---
description: "Create, edit, complete and delete reviewed todos from native workflows. Reverse a committed operation with its related occurrence and habit effects after explicit review. Associate workflows with Growth resources and recover committed domain facts after restart."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-growth-workflow

English | [中文](README.zh.md)

## Summary

Create, edit, complete and delete reviewed todos from native workflows. Reverse a committed operation with its related occurrence and habit effects after explicit review. Associate workflows with Growth resources and recover committed domain facts after restart.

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

Mount beside Growth and native Workflow. `timeZone` defaults to `Asia/Shanghai` for omitted planned dates; the immutable native admission instant fixes that default. `retryDelayMs` defaults to 1000 milliseconds for continuing event delivery.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The provider delegates writes to Growth with the native command key. A returned receipt id stays in the original node output and identifies the exact operation during compensation conflict retries. Read-current results never invent a reversal receipt. The relay retains fact identities, domain owners, native attempt causation and plan correlation, and acknowledges only after durable Workflow acceptance.

Compensation verifies every touched version using the original node receipt. A changed secondary effect refuses the whole reversal; externally delivered notifications retain their separate acknowledgement owner. Unload stops observation before draining any admitted delivery and acknowledgement.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Growth domain](../true-north-growth/README.md)
- [Business confirmation](../true-north-business/README.md)
- [Workflow execution](../true-north-workflow/README.md)

-----

<a id="model-experience"></a>
## Model Experience

### Tools and results

#### What the model sees

This plugin contributes no model tools or prompt section; `growth.createTodo` is native Workflow capability metadata. Native Workflow owns planning, user review and conflict decisions; Growth owns the actual record mutation.

#### Token effect

The plugin adds no tool definitions or prompt input itself.

#### KV Cache effect

The plugin does not change the model request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- New delivery requires active Growth and Workflow providers. Unacknowledged facts remain durable across provider unload and retry.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
