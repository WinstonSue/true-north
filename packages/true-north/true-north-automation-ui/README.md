---
description: "Author automation rules, inspect business operations, answer scoped questions and configure CodeNote or notification connections."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-automation-ui

English | [中文](README.zh.md)

## Summary

Author event rules and inspect their operations under Automation. Review waiting reasons, triggering events and external execution references. Answer the current business question or cancel future progress without reversing completed changes. Configure CodeNote and notification connections using saved credential references.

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

Open Automation at the bottom of the sidebar. Scheduled tasks combines AI instructions and workflow schedules with type, status and name filters. Run history lists rule operations, workflow runs and the latest delivery of each AI instruction in time order. Details opens the corresponding record or conversation. Delivery only confirms receipt by the session. Rule drafts survive navigation and unresolved submissions retain their original retry input.

Choose a published workflow, an authorized assistant preset or a CodeNote project action. Rules define allowed derived event types, child rules and notification destinations. Saving a rule does not grant business confirmation authority.

Connection forms accept credential references. Webhook URLs belong in credentials; CodeNote connections select a local descriptor path. Editing metadata resets availability until Check connection verifies the current configuration. External approvals and delivery decisions remain in their owning application.

Operation details include paged notification history and a count of all unknown outcomes, including older receipts. Filter Needs verification to find those attempts. Record evidence for the displayed attempt before confirming sent or absent; confirming absence does not send another message. Confirmed failures provide a separate retry action. A changed attempt requires an explicit reload before applying evidence.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

One native resource observes committed automation snapshots. The root registration owns retained drafts and one exact pending request. Header contributions share native navigation without importing another feature's implementation. Entity navigation reads the selected operation before changing the view. Automation acquires its sidebar highlight only while both main panels and the schedules launcher are registered. Missing registrations release the highlight; plugin teardown also removes its observers.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Automation service](../true-north-automation/README.md)
- [Workflow authoring](../true-north-workflow-ui/README.md)
- [Shared inbox](../true-north-notifications-ui/README.md)

-----

<a id="model-experience"></a>
## Model Experience

None, as this package contributes native presentation and human controls only.

#### KV Cache effect

Navigation and drafts do not alter model requests.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The operation list contains the service's current snapshot; exact entity links also read the retained operation. Complete Agent conversations remain in their execution application.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
