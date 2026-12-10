# 工作流冲突排查

[English](true-north-workflow-assist.md) | 中文

绑定工单的原生会话与不可变建议。[包参考](../../packages/true-north/true-north-workflow-assist/README.zh.md)说明配置与权限；实际处理由 Workflow 负责。

类型声明与原始 JSDoc 保持一致；[`verify-type-equiv`](../development.zh.md#documenting-types-verbatim-ts-type-equiv)检查源码是否漂移。

- [类型](#types)
- [Cordis API](#cordis-surface)

<a id="types"></a>
## 类型

### `WorkflowConflictBinding`

```ts type-equiv
/** The ticket explicitly selected when a new assistance conversation starts. */
interface WorkflowConflictBinding {
  ticketId: WorkflowTicketId
  revision: number
}
```

### `WorkflowConflictBindingChange`

```ts type-equiv
/** Required authority fact; an older reader must refuse the unknown event. */
interface WorkflowConflictBindingChange {
  kind: 'workflow/conflict-assistance'
  version: 1
  binding: WorkflowConflictBinding
}
```

### `WorkflowConflictSuggestion`

```ts type-equiv
/** Immutable tool result; applying it still requires separate human review. */
interface WorkflowConflictSuggestion {
  ticketId: WorkflowTicketId
  ticketRevision: number
  action: ConflictAction
  expectedRevision: string | null
  reason: string
}
```

### `WorkflowConflictAssistanceView`

```ts type-equiv
/** Restored authority is confined to an own, unambiguous binding. */
interface WorkflowConflictAssistanceView {
  restricted: boolean
  binding: WorkflowConflictBinding | null
  failure: 'invalid-binding' | null
}
```

### `WorkflowConflictBeginResult`

```ts type-equiv
/** Starting a conversation never resolves the ticket or writes domain records. */
type WorkflowConflictBeginResult =
  | { status: 'started' | 'existing' }
  | { status: 'conflict'; actualRevision: number }
  | { status: 'unavailable' }
```

### `WorkflowConflictOpenResult`

```ts type-equiv
/** Stable native conversation identity, returned only after a durable start or unchanged retry. */
type WorkflowConflictOpenResult =
  | { status: 'started' | 'existing'; sessionId: SessionId }
  | { status: 'conflict'; actualRevision: number }
  | { status: 'unavailable' }
```

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.zh.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxtruenorthworkflowassist--truenorthworkflowassist"></a>

### `ctx.trueNorthWorkflowAssist` — `TrueNorthWorkflowAssist`

Bind native conversations without acquiring another Agent or command runtime.

```ts cordis-catalog
/**
 * Read the prepared, fixed-size binding without performing history I/O.
 * @param session - Native Session whose projection preparation has completed.
 * @returns its binding; inherited copies carry restrictions and no ticket authority.
 */
view(session: Session): WorkflowConflictAssistanceView

/**
 * Check live, root-owned binding authority without history I/O or business writes.
 * @param agent - Native caller, absent outside an Agent execution.
 * @returns false during preparation, shutdown or for unbound, inherited and incompatible Sessions.
 */
hasAuthority(agent: Agent | undefined): boolean

/**
 * Create or reopen the native conversation for one user-selected ticket version.
 * @param binding - Exact ticket and revision selected in the conflict panel.
 * @returns its durable Session identity, or a stale or unavailable result.
 */
@Remote open(binding: WorkflowConflictBinding): Promise<WorkflowConflictOpenResult>

/**
 * Queue the owner-selected ticket into a fresh native assistance Session.
 * @param agent - Native lookup of the explicitly created conflict-preset Session.
 * @param binding - Exact ticket version selected by the user.
 * @returns a durable start, unchanged retry, stale ticket or unavailable context.
 */
@Remote begin(agent: Agent, binding: WorkflowConflictBinding): Promise<WorkflowConflictBeginResult>
```

Types: [Agent](core.zh.md) · [Session](session.zh.md)

Source: [`packages/true-north/true-north-workflow-assist/src/index.ts`](../../packages/true-north/true-north-workflow-assist/src/index.ts)
<!-- END GENERATED cordis-surface -->
