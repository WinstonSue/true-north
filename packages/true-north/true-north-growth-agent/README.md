---
description: "Read goals and tasks with their hierarchy and limits. Prepare several editable decomposition items in one conversation call, then let the user adopt them independently. Todo reminders also remain proposals until explicit confirmation."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-growth-agent

English | [中文](README.zh.md)

## Summary

Read goals and tasks with their hierarchy and limits. Prepare several editable decomposition items in one conversation call, then let the user adopt them independently. Todo reminders also remain proposals until explicit confirmation.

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

For habit suggestions, supply a rule with the planned start date. Use weeklyGoal with a day count for flexible weeks and weekly with weekdays for fixed dates. Ask for missing frequency before proposing a habit.

Mount beside Growth, native tools, Session projections and Business confirmation. Reads use `maxResults` (8) and `maxOutputBytes` (16384). Complete pages, pagination and omitted ids share the byte budget. Decomposition uses `maxSuggestions` (8), `maxSuggestionsPerKind` (2) and `timeZone` (`Asia/Shanghai`).

-----

A human todo review, including a decomposed todo, may include optional `workflow` fields. The original Business command owns the todo receipt; a separate Workflow request owns the association. An incomplete association keeps the same committing suggestion and frozen domain fields. Re-review requires the existing domain receipt, a confirmed association refusal and a new association request identity. It never creates the todo again. Older suggestions without workflow fields retain their behavior.

Decomposition favors goal-linked tasks with completion criteria. One-off actions and reminders use todos. A suggested task inherits its parent period and starts without an effort estimate.

Use `suggest_growth_task` for an explicit task under a reviewed goal or task. Under STAR, descriptions give the situation, responsibility and expected result. Child items carry actions. Simple todo titles include the amount or quantity and leave notes empty unless known context adds value. Use `suggest_repeat_todo` for recurring errands and `suggest_habit` for practice. Confirming a repeat creates its first occurrence.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Confirming a directly proposed goal or task starts one logged turn in the original conversation to suggest children. Adopting children leaves further decomposition to the user. One logged call creates separately checkpointed Business items under stable item keys. Each item retains shared analysis and the exact parent revision. User confirmation creates only that item through the domain transaction; sibling creation leaves the parent version unchanged. Actual parent edits require renewed review. `get_growth_goal` and `get_growth_task` keep business hierarchies distinct from the native Session goal tools.

Omitted dates use the current call's logged timestamp. A private Host projection retains only pending Growth calls, releases them on results or step/turn settlement, and restores pending state before tools become available. Reusing a settled model call id uses its new timestamp; existing proposal identities still reject changed input.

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

`suggest_growth_goal` proposes a standalone vision or a goal with an explicit parent. `suggest_habit` proposes a check-in schedule with optional reminders, tags and active goal links. Both use the same editable confirmation flow as todo proposals. Successful proposals report awaiting confirmation; only applied Business receipts establish created records. The [recorded schemas](tests/growth-tools.expected.json) capture the native model-facing definitions.

#### Token effect

Nine stable schemas join requests. Reads obey the complete-response byte budget; bounded group results identify independent suggestions. Confirmation updates remain in native Session history.

#### KV Cache effect

Definitions remain stable for the configured limits. Calls, proposals and reviewed outcomes append to the native history.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Decomposition supports goal/task/todo/habit children under goals and task/todo children under tasks. Oversized records are explicitly omitted with ids for inspection on the Growth page. Reusing an unverifiable earlier request fingerprint is refused; its existing items remain independently editable and confirmable.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
